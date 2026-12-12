/* "Generate all video previews": builds hover-preview sprite sheets for every video on the SERVER, one video at a time, so the
   PC can stay off. Same sprite_meta JSON as the browser generator (player needs no change). Sheets are stored in Telegram like before.

   State lives in Neon (tg_sync key 'sprite_job' = run | pause | stop), so a restart / deploy simply continues.
   Per video: download to temp disk -> ffmpeg (1 thread) -> upload sheets -> save sprite_meta -> delete temp files.
   Safety: sprite_tries is raised BEFORE work, so a video that crashes the server can only be tried 3 times.
   Vault videos are never touched (their sprites stay in the browser's memory only). Telegram messages are never deleted. */
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { query } from './db';
import { getDocInfo, streamRange, telegramConfigured, uploadFromDisk } from './telegram';
import { buildSheets, probe } from './spriteBuild.mjs';

const g = globalThis;
const ST = (g.__nestSprites = g.__nestSprites || { started: false, timer: null, busy: false, current: null, lastError: null });

export const MAX_TRIES = 3;
export const SPRITE_MAX_BYTES = Number(process.env.SPRITE_MAX_MB || 500) * 1024 * 1024; // skip videos bigger than this
const MAX_BYTES = SPRITE_MAX_BYTES;
const GAP_MS = 4000;      // pause between videos so the site stays smooth
const IDLE_MS = 60000;    // nothing to do / paused: look again after this
const WATCH_MS = 20000;   // somebody is watching a video: wait
const ELIGIBLE = "kind = 'video' and deleted_at is null and vault_owner is null";

/* ---------- state ---------- */
export async function getJobState() {
  const { rows } = await query("select value from tg_sync where key = 'sprite_job'");
  const v = rows[0]?.value;
  return v === 'run' || v === 'pause' ? v : 'stop';
}
export async function setJobState(v) {
  await query("insert into tg_sync (key, value) values ('sprite_job', $1) on conflict (key) do update set value = excluded.value", [v]);
  if (v === 'run') { startSpriteWorker(); wake(); }
}

export async function spriteStatus() {
  const [state, c] = await Promise.all([
    getJobState(),
    query(`select
      count(*)::int as total,
      count(*) filter (where sprite_meta is not null)::int as done,
      count(*) filter (where sprite_meta is null and size <= $1 and coalesce(sprite_tries, 0) >= ${MAX_TRIES})::int as failed,
      count(*) filter (where sprite_meta is null and size > $1)::int as big,
      count(*) filter (where sprite_auto = true and sprite_meta is null and coalesce(sprite_tries, 0) < ${MAX_TRIES} and size <= $1)::int as auto_pending
      from photos where ${ELIGIBLE}`, [MAX_BYTES]),
  ]);
  const r = c.rows[0];
  const pending = Math.max(0, r.total - r.done - r.failed - r.big);
  const [fl, sk, vt] = await Promise.all([
    query(`select id, name, size, sprite_error from photos where ${ELIGIBLE} and sprite_meta is null and size <= $1 and coalesce(sprite_tries, 0) >= ${MAX_TRIES} order by size desc limit 200`, [MAX_BYTES]),
    query(`select id, name, size from photos where ${ELIGIBLE} and sprite_meta is null and size > $1 order by size desc limit 200`, [MAX_BYTES]),
    query("select count(*)::int as n, coalesce(sum(size), 0)::bigint as bytes from photos where kind = 'video' and deleted_at is null and vault_owner is not null"),
  ]);
  const maxMb = Math.round(MAX_BYTES / 1048576);
  return {
    failedList: fl.rows.map((x) => ({ id: x.id, name: x.name || 'Video', size: Number(x.size) || 0, reason: x.sprite_error || 'Failed 3 times, but the reason was not saved back then. Press “Try again” on this video and the exact reason will show here.' })),
    skippedList: sk.rows.map((x) => ({ id: x.id, name: x.name || 'Video', size: Number(x.size) || 0, reason: `Bigger than the ${maxMb} MB limit, so the server skips it (it would fill the temporary disk). Open Settings on your PC browser and tap Make in this PC browser (keep the tab open).` })),
    vault: { count: vt.rows[0].n, bytes: Number(vt.rows[0].bytes) || 0, reason: 'Private Vault videos are never processed by the server.' },
    state, total: r.total, done: r.done, failed: r.failed, tooBig: r.big, pending,
    autoPending: r.auto_pending || 0,
    maxMb,
    working: ST.busy ? ST.current : null,
    lastError: ST.lastError,
  };
}

/* Plain-words reason for a failed video (shown in Settings -> Video previews) */
function reasonOf(e) {
  const m = String(e?.message || e || '');
  if (m.includes('video-not-found-in-telegram')) return 'The video file could not be found in Telegram (it may have been removed).';
  if (m.includes('download-incomplete')) return 'The download from Telegram stopped early, so the video was incomplete.';
  if (m.includes('no-duration')) return 'The video has no readable length (the file looks damaged or is not a normal video), so no preview frames can be cut.';
  if (/sheet \d+ (missing|encode failed|too large)/.test(m)) return `The preview image could not be built from this video (${m.slice(0, 60)}).`;
  if (m.includes('too-big')) return 'The video is bigger than the size limit.';
  if (m.includes('ffmpeg-static')) return 'The server has no video tool (ffmpeg) for this system.';
  if (/ENOSPC/.test(m)) return 'The server ran out of temporary disk space.';
  if (/timeout|ETIMEDOUT|ECONNRESET|FLOOD|network/i.test(m)) return `Telegram or the network was not reachable (${m.slice(0, 80)}).`;
  if (/ffmpeg|ffprobe|probe|frame|sheet/i.test(m)) return `The video could not be read or converted: ${m.slice(0, 240)}`;
  return m.slice(0, 160) || 'Unknown error.';
}

/* "Try again" on one video of the list */
export async function retryOne(id) {
  await query(`update photos set sprite_tries = 0, sprite_error = null, sprite_auto = false where id = $1 and ${ELIGIBLE} and sprite_meta is null`, [String(id).slice(0, 80)]);
}

/* "Try the failed ones again" */
export async function retryFailed() {
  await query(`update photos set sprite_tries = 0, sprite_error = null, sprite_auto = false where ${ELIGIBLE} and sprite_meta is null and coalesce(sprite_tries, 0) >= ${MAX_TRIES}`);
}

/* "Use image preview" on one failed video so it resolves cleanly without a sprite sheet */
export async function usePosterOne(id) {
  const meta = JSON.stringify({ version: 1, mode: 'poster', reason: 'user-choice' });
  await query(
    `update photos set sprite_meta = $2::jsonb, sprite_error = null, sprite_tries = 0, sprite_auto = false
     where id = $1 and ${ELIGIBLE} and sprite_meta is null`,
    [String(id).slice(0, 80), meta]
  );
}

/* "Use image preview" on all currently failed videos */
export async function usePosterFailed() {
  const meta = JSON.stringify({ version: 1, mode: 'poster', reason: 'user-choice' });
  await query(
    `update photos set sprite_meta = $1::jsonb, sprite_error = null, sprite_tries = 0, sprite_auto = false
     where ${ELIGIBLE} and sprite_meta is null and coalesce(sprite_tries, 0) >= ${MAX_TRIES}`,
    [meta]
  );
}

/* ---------- one video ---------- */
async function nextVideo({ autoOnly = false } = {}) {
  const autoFilter = autoOnly ? 'and sprite_auto = true' : '';
  const { rows } = await query(
    `select id, name, size, duration, w, h, tg_msg_id from photos
     where ${ELIGIBLE} ${autoFilter} and sprite_meta is null and coalesce(sprite_tries, 0) < ${MAX_TRIES} and size <= $1
     order by sprite_auto desc, created_at desc limit 1`,
    [MAX_BYTES]
  );
  return rows[0] || null;
}

async function download(msgId, dest, total) {
  const out = fs.createWriteStream(dest);
  let written = 0;
  try {
    for await (const buf of streamRange(msgId, 0, total - 1, { cacheable: false })) {
      if (!out.write(buf)) await new Promise((r) => out.once('drain', r));
      written += buf.length;
      if (ST.current) ST.current.pct = Math.round((written / total) * 100);
    }
  } finally {
    await new Promise((r) => out.end(r));
  }
  if (written < total) throw new Error('download-incomplete');
}

async function processVideo(v) {
  const dir = path.join(os.tmpdir(), `nest_spr_job_${crypto.randomBytes(6).toString('hex')}`);
  await fs.promises.mkdir(dir, { recursive: true });
  try {
    const bin = (await import('ffmpeg-static')).default;
    if (!bin) throw new Error('ffmpeg-static has no binary for this system');

    const info = await getDocInfo(Number(v.tg_msg_id));
    if (!info?.size) throw new Error('video-not-found-in-telegram');
    const total = Number(info.size);
    if (total > MAX_BYTES) {
      // Actual file is over the server limit: record true size and leave it in the Skipped (>500 MB) list for PC browser
      await query('update photos set size = $2, sprite_tries = 0, sprite_error = null, sprite_auto = false where id = $1', [v.id, total]);
      return { skippedTooBig: true };
    }

    // Fast path: if known duration is already too short for a sprite sheet, avoid downloading the whole file
    const knownDur = Number(v.duration) || 0;
    if (knownDur > 0 && knownDur < 2.2) {
      const posterMeta = { version: 1, mode: 'poster', reason: 'short', duration: knownDur };
      await query(
        'update photos set sprite_meta = $2::jsonb, sprite_auto = false, sprite_error = null where id = $1 and sprite_meta is null',
        [v.id, JSON.stringify(posterMeta)]
      );
      return { posterFallback: true };
    }

    const file = path.join(dir, 'video.bin');
    ST.current.stage = 'download';
    await download(Number(v.tg_msg_id), file, total);

    ST.current.stage = 'ffmpeg';
    const pr = await probe(bin, file);
    const duration = pr.duration || knownDur || 0;
    // the library's own w/h are what the player shows (they handle phone rotation); the probe is only the fallback
    const w = Number(v.w) > 1 ? Number(v.w) : pr.w;
    const h = Number(v.h) > 1 ? Number(v.h) : pr.h;
    const built = await buildSheets({ bin, file, dir, duration, w, h });
    fs.unlink(file, () => {}); // free the big file before uploading

    if (built.mode === 'poster') {
      const posterMeta = { version: 1, mode: 'poster', reason: built.reason || 'short', duration: built.duration || duration };
      await query(
        'update photos set sprite_meta = $2::jsonb, sprite_auto = false, sprite_error = null where id = $1 and sprite_meta is null',
        [v.id, JSON.stringify(posterMeta)]
      );
      return { posterFallback: true };
    }

    const { index, files } = built;
    ST.current.stage = 'upload';
    const safeId = String(v.id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
    const sheets = [];
    for (let i = 0; i < files.length; i += 1) {
      const size = (await fs.promises.stat(files[i])).size;
      const msgId = await uploadFromDisk({ path: files[i], name: `nest-sprite-${safeId}-${i}.jpg`, size, uploadId: null, video: null });
      const s = index.sheets[i];
      sheets.push({ index: i, cols: s.cols, rows: s.rows, width: s.width, height: s.height, count: s.count, startIdx: s.startIdx, endIdx: s.endIdx, msgId: Number(msgId) });
    }
    const meta = {
      version: 1, interval: index.interval, cols: index.cols, rows: index.rows, perSheet: index.perSheet,
      tileW: index.tileW, tileH: index.tileH, duration: index.duration, frameCount: index.frameCount, sheets,
      cues: index.cues.map((c, i) => ({ index: i, start: c.start, end: c.end, sheet: c.sheet, col: c.col, row: c.row, x: c.x, y: c.y })),
    };
    // `sprite_meta is null`: if someone's browser saved sprites while we worked, keep theirs
    await query('update photos set sprite_meta = $2::jsonb, sprite_auto = false, sprite_error = null where id = $1 and sprite_meta is null', [v.id, JSON.stringify(meta)]);
    return { ok: true };
  } finally {
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/* ---------- loop ---------- */
function wake(ms = 1000) { if (ST.timer) { clearTimeout(ST.timer); ST.timer = null; } schedule(ms); }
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
    const jobState = await getJobState();
    const bulkRun = jobState === 'run';

    // Be gentle: while someone is streaming a video, wait (set by api/media/[id]/route.js)
    if (Date.now() - (globalThis.__nestLastStream || 0) < WATCH_MS) return schedule(WATCH_MS);

    // When bulk job is running, process any eligible video <= 500 MB.
    // When bulk job is stopped/paused, ONLY process newly uploaded videos (sprite_auto = true, <= 500 MB).
    const v = await nextVideo({ autoOnly: !bulkRun });
    if (!v) {
      if (bulkRun) {
        await setJobState('stop'); // all done
        console.log('[sprites] all videos done');
      }
      return schedule(IDLE_MS);
    }
    ST.busy = true;
    ST.current = { id: v.id, name: v.name, stage: 'start', pct: 0, startedAt: Date.now(), auto: !bulkRun };
    await query('update photos set sprite_tries = coalesce(sprite_tries, 0) + 1 where id = $1', [v.id]);
    try {
      const res = await processVideo(v);
      ST.lastError = null;
      if (!res?.skippedTooBig) {
        await query('update photos set sprite_error = null, sprite_auto = false where id = $1', [v.id]).catch(() => {});
      }
      console.log(`[sprites] done ${v.id} (${v.name})${res?.posterFallback ? ' [poster]' : ''} in ${Math.round((Date.now() - ST.current.startedAt) / 1000)}s`);
    } catch (e) {
      ST.lastError = `${v.name || v.id}: ${String(e?.message || e).slice(0, 200)}`;
      await query(
        `update photos set sprite_error = $2, sprite_auto = case when coalesce(sprite_tries, 0) >= ${MAX_TRIES} then false else sprite_auto end where id = $1`,
        [v.id, reasonOf(e)]
      ).catch(() => {});
      console.error('[sprites] failed:', ST.lastError);
    }
    delay = GAP_MS;
  } catch (e) {
    console.error('[sprites] worker error:', e?.message || e);
    delay = IDLE_MS;
  } finally {
    ST.busy = false;
    ST.current = null;
  }
  schedule(delay);
}

/* Wakes the server worker immediately when a new video (<= 500 MB) is uploaded, without starting bulk generation on old videos. */
export function wakeSpriteWorkerForNew() {
  if (!ST.started) ST.started = true;
  if (!ST.busy) wake(1500);
}

/* Called once from instrumentation.js. If the job was left on 'run' (or a new upload is queued), it continues cleanly. */
export function startSpriteWorker() {
  if (ST.started) return;
  ST.started = true;
  schedule(15000);
}