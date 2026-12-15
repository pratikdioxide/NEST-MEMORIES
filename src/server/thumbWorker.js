/* "Make all video thumbnails": makes a new, sharp poster frame (960 px) for every video on the SERVER, one video at a time, so the PC can stay off.
   Same pattern as the video-preview worker (spriteWorker.js): state in Neon (tg_sync key 'thumb_job' = run | pause | stop), restart-safe,
   attempts are counted BEFORE the work so a video that crashes the server is tried at most 3 times. Vault videos are never touched.
   Telegram messages are never deleted: the old thumbnail message stays, the video just points to the new one.

   Speed: a thumbnail needs only the first seconds of a video, so we first download just the first 12 MB and try that (works for most
   phone videos). Only if the file keeps its index at the end do we download the whole video (up to the size limit). */
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { query } from './db';
import { clearAccessCache } from './library';
import { getDocInfo, streamRange, telegramConfigured, uploadFromDisk } from './telegram';
import { probe } from './spriteBuild.mjs';
import { makeThumb, THUMB_VERSION } from './thumbBuild.mjs';

const g = globalThis;
const ST = (g.__nestThumbs = g.__nestThumbs || { started: false, timer: null, busy: false, current: null, lastError: null });

const MAX_TRIES = 3;
export const THUMB_MAX_BYTES = Number(process.env.THUMB_MAX_MB || process.env.SPRITE_MAX_MB || 500) * 1024 * 1024; // videos over this are made in PC browser
const MAX_BYTES = THUMB_MAX_BYTES;
const HEAD_BYTES = 12 * 1024 * 1024;
const GAP_MS = 1500;
const IDLE_MS = 60000;
const WATCH_MS = 20000;
const ELIGIBLE = "kind = 'video' and deleted_at is null and vault_owner is null";
/* New uploads are done automatically, with no button: any video added in the last few days that has no sharp thumbnail yet.
   (The "Make all video thumbnails" job in Settings still covers older videos.) */
const AUTO_WINDOW = "created_at > now() - interval '3 days'";

/* ---------- state ---------- */
export async function getThumbJobState() {
  const { rows } = await query("select value from tg_sync where key = 'thumb_job'");
  const v = rows[0]?.value;
  return v === 'run' || v === 'pause' ? v : 'stop';
}
export async function setThumbJobState(v) {
  await query("insert into tg_sync (key, value) values ('thumb_job', $1) on conflict (key) do update set value = excluded.value", [v]);
  if (v === 'run') { startThumbWorker(); wake(); }
}

export async function thumbStatus() {
  const [state, c] = await Promise.all([
    getThumbJobState(),
    query(`select
      count(*)::int as total,
      count(*) filter (where coalesce(thumb_ver, 0) >= ${THUMB_VERSION})::int as done,
      count(*) filter (where coalesce(thumb_ver, 0) < ${THUMB_VERSION} and size <= $1 and coalesce(thumb_tries, 0) >= ${MAX_TRIES})::int as failed,
      count(*) filter (where coalesce(thumb_ver, 0) < ${THUMB_VERSION} and size > $1)::int as big
      from photos where ${ELIGIBLE}`, [MAX_BYTES]),
  ]);
  const r = c.rows[0];
  const pending = Math.max(0, r.total - r.done - r.failed - r.big);
  const [fl, sk, vt] = await Promise.all([
    query(`select id, name, size, thumb_error from photos where ${ELIGIBLE} and coalesce(thumb_ver, 0) < ${THUMB_VERSION} and size <= $1 and coalesce(thumb_tries, 0) >= ${MAX_TRIES} order by size desc limit 200`, [MAX_BYTES]),
    query(`select id, name, size from photos where ${ELIGIBLE} and coalesce(thumb_ver, 0) < ${THUMB_VERSION} and size > $1 order by size desc limit 200`, [MAX_BYTES]),
    query("select count(*)::int as n, coalesce(sum(size), 0)::bigint as bytes from photos where kind = 'video' and deleted_at is null and vault_owner is not null"),
  ]);
  const maxMb = Math.round(MAX_BYTES / 1048576);
  return {
    failedList: fl.rows.map((x) => ({ id: x.id, name: x.name || 'Video', size: Number(x.size) || 0, reason: x.thumb_error || 'Failed 3 times. Press “Try again” on this video and the exact reason will show here.' })),
    skippedList: sk.rows.map((x) => ({ id: x.id, name: x.name || 'Video', size: Number(x.size) || 0, reason: `Bigger than the ${maxMb} MB limit, so the server skips it. Open Settings on your PC browser and tap Make in this PC browser (keep the tab open).` })),
    vault: { count: vt.rows[0].n, bytes: Number(vt.rows[0].bytes) || 0, reason: 'Private Vault videos are never processed by the server.' },
    state, total: r.total, done: r.done, failed: r.failed, tooBig: r.big, pending,
    maxMb,
    working: ST.busy ? ST.current : null,
    lastError: ST.lastError,
  };
}

function reasonOf(e) {
  const m = String(e?.message || e || '');
  if (m.includes('video-not-found-in-telegram')) return 'The video file could not be found in Telegram (it may have been removed).';
  if (m.includes('download-incomplete')) return 'The download from Telegram stopped early, so the video was incomplete.';
  if (m.includes('too-big')) return 'The video is bigger than the size limit and should be generated in your PC browser.';
  if (m.includes('no-frame')) return 'No picture could be read from this video (damaged file or an unusual format).';
  if (m.includes('ffmpeg-static')) return 'The server has no video tool (ffmpeg) for this system.';
  if (/ENOSPC/.test(m)) return 'The server ran out of temporary disk space.';
  if (/timeout|ETIMEDOUT|ECONNRESET|FLOOD|network/i.test(m)) return `Telegram or the network was not reachable (${m.slice(0, 80)}).`;
  return m.slice(0, 200) || 'Unknown error.';
}

export async function retryThumbOne(id) {
  await query(`update photos set thumb_tries = 0, thumb_error = null where id = $1 and ${ELIGIBLE} and coalesce(thumb_ver, 0) < ${THUMB_VERSION}`, [String(id).slice(0, 80)]);
}
export async function retryThumbsFailed() {
  await query(`update photos set thumb_tries = 0, thumb_error = null where ${ELIGIBLE} and coalesce(thumb_ver, 0) < ${THUMB_VERSION} and coalesce(thumb_tries, 0) >= ${MAX_TRIES}`);
}

/* ---------- one video ---------- */
async function nextVideo(newOnly = false) {
  const { rows } = await query(
    `select id, name, size, duration, tg_msg_id from photos
     where ${ELIGIBLE} and coalesce(thumb_ver, 0) < ${THUMB_VERSION} and coalesce(thumb_tries, 0) < ${MAX_TRIES} and size <= $1
     ${newOnly ? `and ${AUTO_WINDOW}` : ''}
     order by created_at desc limit 1`, [MAX_BYTES]);
  return rows[0] || null;
}

async function download(msgId, dest, bytes, total) {
  const out = fs.createWriteStream(dest);
  let written = 0;
  try {
    for await (const buf of streamRange(msgId, 0, bytes - 1, { cacheable: false })) {
      if (!out.write(buf)) await new Promise((r) => out.once('drain', r));
      written += buf.length;
      if (ST.current) ST.current.pct = Math.round((written / total) * 100);
    }
  } finally {
    await new Promise((r) => out.end(r));
  }
  if (written < bytes) throw new Error('download-incomplete');
}

async function processVideo(v) {
  const dir = path.join(os.tmpdir(), `nest_thb_job_${crypto.randomBytes(6).toString('hex')}`);
  await fs.promises.mkdir(dir, { recursive: true });
  try {
    const bin = (await import('ffmpeg-static')).default;
    if (!bin) throw new Error('ffmpeg-static has no binary for this system');

    const info = await getDocInfo(Number(v.tg_msg_id));
    if (!info?.size) throw new Error('video-not-found-in-telegram');
    const total = Number(info.size);
    if (total > MAX_BYTES) {
      await query('update photos set size = $2, thumb_tries = 0, thumb_error = null where id = $1', [v.id, total]);
      return { skippedTooBig: true };
    }
    const file = path.join(dir, 'video.bin');
    const duration = Number(v.duration) || 0;

    // 1) just the start of the video (fast)
    ST.current.stage = 'download';
    const headBytes = Math.min(total, HEAD_BYTES);
    await download(Number(v.tg_msg_id), file, headBytes, total);
    ST.current.stage = 'ffmpeg';
    let jpg = await makeThumb({ bin, file, dir, duration, partial: headBytes < total });

    // 2) the index sits at the end of the file: download all of it (it fits under MAX_BYTES)
    if (!jpg && headBytes < total) {
      ST.current.stage = 'download';
      ST.current.pct = 0;
      await fs.promises.rm(file, { force: true });
      await download(Number(v.tg_msg_id), file, total, total);
      ST.current.stage = 'ffmpeg';
      const d = duration || (await probe(bin, file)).duration || 0;
      jpg = await makeThumb({ bin, file, dir, duration: d, partial: false });
    }
    if (!jpg) throw new Error('no-frame');
    fs.unlink(file, () => {});

    ST.current.stage = 'upload';
    const safeId = String(v.id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
    const size = (await fs.promises.stat(jpg)).size;
    const msgId = await uploadFromDisk({ path: jpg, name: `nest-thumb-${safeId}.jpg`, size, uploadId: null, video: null });
    // edited_v changes the picture's URL (?v=), so browsers that cached the old low-quality thumbnail fetch the new one
    await query(
      `update photos set thumb_msg_id = $2, edited_v = $3, thumb_ver = ${THUMB_VERSION}, thumb_error = null where id = $1 and ${ELIGIBLE}`,
      [v.id, Number(msgId), Date.now()]);
    clearAccessCache();
    return { ok: true };
  } finally {
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/* ---------- loop ---------- */
function wake() { if (ST.timer) { clearTimeout(ST.timer); ST.timer = null; } schedule(1000); }
function schedule(ms) {
  if (ST.timer) clearTimeout(ST.timer);
  ST.timer = setTimeout(tick, ms);
  ST.timer.unref?.();
}

async function tick() {
  ST.timer = null;
  if (ST.busy) return schedule(IDLE_MS);
  let delay = IDLE_MS;
  try {
    if (!telegramConfigured()) return schedule(IDLE_MS);
    const state = await getThumbJobState();
    if (state === 'pause') return schedule(IDLE_MS);
    if (Date.now() - (globalThis.__nestLastStream || 0) < WATCH_MS) return schedule(WATCH_MS); // somebody is watching a video
    if (globalThis.__nestSprites?.busy) return schedule(5000); // one heavy job at a time (the video-preview job is working)

    const v = await nextVideo(state !== 'run'); // job off: only new uploads; job on: every video
    if (!v) {
      if (state !== 'run') return schedule(IDLE_MS); // nothing new; the next upload wakes the worker
      await setThumbJobState('stop');
      console.log('[thumbs] all videos done');
      return schedule(IDLE_MS);
    }
    ST.busy = true;
    ST.current = { id: v.id, name: v.name, stage: 'start', pct: 0, startedAt: Date.now() };
    await query('update photos set thumb_tries = coalesce(thumb_tries, 0) + 1 where id = $1', [v.id]);
    try {
      const res = await processVideo(v);
      ST.lastError = null;
      if (!res?.skippedTooBig) {
        console.log(`[thumbs] done ${v.id} (${v.name}) in ${Math.round((Date.now() - ST.current.startedAt) / 1000)}s`);
      }
    } catch (e) {
      ST.lastError = `${v.name || v.id}: ${String(e?.message || e).slice(0, 200)}`;
      await query('update photos set thumb_error = $2 where id = $1', [v.id, reasonOf(e)]).catch(() => {});
      console.error('[thumbs] failed:', ST.lastError);
    }
    delay = GAP_MS;
  } catch (e) {
    console.error('[thumbs] worker error:', e?.message || e);
    delay = IDLE_MS;
  } finally {
    ST.busy = false;
    ST.current = null;
  }
  schedule(delay);
}

/* Wakes the worker when a new video (<= 500 MB) is uploaded or arrives from Telegram, so its sharp thumbnail is made right away. */
export function wakeThumbWorkerForNew() {
  if (!ST.started) ST.started = true;
  if (!ST.busy) schedule(4000);
}

/* Called once from instrumentation.js. If the job was left on 'run' (restart / deploy), it just continues. */
export function startThumbWorker() {
  if (ST.started) return;
  ST.started = true;
  schedule(20000); // also picks up any new video that was waiting when the server restarted
}