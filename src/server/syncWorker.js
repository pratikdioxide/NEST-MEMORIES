/* Render two-way sync worker: Telegram <-> Backblaze B2 (+ Dual Neon mirror tick).
   Keeps original media, preview images (thumb), and video sprite sheets in sync on BOTH sides
   with minimal bandwidth: only missing/pending items are processed, one item at a time.

   Direction 1 (B2 -> Telegram):
     For photos/videos uploaded directly to Backblaze B2 from the browser (e.g. while Render slept/was offline):
     download once from B2 -> generate preview on Render if <= 500 MB & missing -> upload original + preview to Telegram
     -> save preview to B2 -> mark tg_sync_status='synced', sprite_auto=true (for videos <= 500 MB).

   Direction 2 (Telegram -> B2):
     For photos/videos posted directly in the Telegram channel (or legacy items missing B2 backup):
     stream once from Telegram -> upload original to B2 -> mirror preview thumb & existing sprite sheets to B2
     -> mark b2_sync_status='synced', b2_synced_at=now(). */
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { query } from './db';
import { b2Configured, b2PublicStatus, getB2Accounts, getObjectToFile, putObjectFromFile, selectB2Account } from './b2';
import { backupDbStatus, syncBackupDb } from './dbBackup';
import { getDocInfo, streamRange, telegramConfigured, uploadFromDisk } from './telegram';
import { buildSafeB2Key, safeUploadMime, SERVER_MEDIA_MAX_BYTES, shouldGenerateInBrowser } from '../core/mediaPolicy.mjs';
import { makeImageThumb, makeThumb, THUMB_VERSION } from './thumbBuild.mjs';
import { probe } from './spriteBuild.mjs';
import { wakeSpriteWorkerForNew } from './spriteWorker';
import { wakeThumbWorkerForNew } from './thumbWorker';

const g = globalThis;
const ST = (g.__nestB2Sync = g.__nestB2Sync || {
  started: false,
  timer: null,
  busy: false,
  current: null,
  lastError: null,
  lastMirrorAt: 0,
});

const MAX_TRIES = 3;
const GAP_MS = 2500;
const IDLE_MS = 45000;
const MIRROR_INTERVAL_MS = 5 * 60 * 1000; // backup DB sweep every 5 min on Render

function safeExt(mime, name, fallback = 'bin') {
  const fromName = /\.([a-zA-Z0-9]{2,5})$/.exec(String(name || ''));
  if (fromName) return fromName[1].toLowerCase();
  const m = String(mime || '').toLowerCase();
  if (m.includes('jpeg')) return 'jpg';
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  if (m.includes('heic')) return 'heic';
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('quicktime') || m.includes('mov')) return 'mov';
  if (m.includes('webm')) return 'webm';
  return fallback;
}

async function downloadTelegramToFile(msgId, destPath, expectedSize = 0) {
  const info = await getDocInfo(Number(msgId));
  if (!info?.size) throw new Error('video-not-found-in-telegram');
  const total = expectedSize > 0 ? Math.min(expectedSize, Number(info.size)) : Number(info.size);
  const out = fs.createWriteStream(destPath);
  let written = 0;
  try {
    for await (const buf of streamRange(Number(msgId), 0, total - 1, { cacheable: false })) {
      if (!out.write(buf)) await new Promise((r) => out.once('drain', r));
      written += buf.length;
      if (ST.current && total > 0) ST.current.pct = Math.round((written / total) * 100);
    }
  } finally {
    await new Promise((r) => out.end(r));
  }
  if (written < total) throw new Error('download-incomplete');
  return { size: written, mime: info.mime || '' };
}

async function generatePreviewOnServer({ filePath, dir, kind, duration = 0, sizeBytes = 0 }) {
  if (shouldGenerateInBrowser(sizeBytes)) return null; // > 500 MB stays browser-side by rule
  const bin = (await import('ffmpeg-static')).default;
  if (!bin) return null;
  if (kind === 'video') {
    const dur = duration || (await probe(bin, filePath).catch(() => ({ duration: 0 }))).duration || 0;
    return makeThumb({ bin, file: filePath, dir, duration: dur, partial: false });
  }
  return makeImageThumb({ bin, file: filePath, dir });
}

export async function getB2UsageByAccount() {
  const { rows } = await query(
    `select coalesce(nullif(b2_account, ''), 'b2_1') as acc, coalesce(sum(size), 0)::bigint as bytes
     from photos
     where b2_key is not null and deleted_at is null
     group by 1`
  );
  const out = {};
  for (const r of rows) out[r.acc] = Number(r.bytes) || 0;
  return out;
}

/* ---------- Direction 1: Backblaze B2 -> Telegram ---------- */
async function nextPendingToTelegram() {
  const { rows } = await query(
    `select id, owner, kind, mime, name, size, w, h, duration, b2_key, b2_account, b2_thumb_key, thumb_msg_id, vault_owner
     from photos
     where deleted_at is null
       and b2_key is not null
       and (tg_msg_id <= 0 or tg_sync_status = 'pending')
       and coalesce(sync_tries, 0) < $1
     order by created_at asc
     limit 1`,
    [MAX_TRIES]
  );
  return rows[0] || null;
}

async function syncOneB2ToTelegram(row) {
  const dir = path.join(os.tmpdir(), `nest_b2tg_${crypto.randomBytes(6).toString('hex')}`);
  await fs.promises.mkdir(dir, { recursive: true });
  try {
    const filePath = path.join(dir, `orig.${safeExt(row.mime, row.name)}`);
    ST.current.stage = 'b2-download';
    const accId = row.b2_account || 'b2_1';
    const { size } = await getObjectToFile({
      key: row.b2_key,
      accountId: accId,
      destPath: filePath,
      onProgress: (pct) => { if (ST.current) ST.current.pct = pct; },
    });

    const isVid = row.kind === 'video';
    const realSize = size || Number(row.size) || 0;
    const isVaulted = Boolean(row.vault_owner);

    // 1. Upload original media to Telegram
    ST.current.stage = 'tg-upload';
    const tgMsgId = Number(await uploadFromDisk({
      path: filePath,
      name: row.name || `nest-${row.id}.${safeExt(row.mime, row.name)}`,
      size: realSize,
      video: isVid ? { w: Number(row.w) || 0, h: Number(row.h) || 0, duration: Number(row.duration) || 0 } : null,
    }));

    let thumbMsgId = Number(row.thumb_msg_id) > 0 ? Number(row.thumb_msg_id) : null;
    let b2ThumbKey = row.b2_thumb_key || null;
    let thumbVer = 0;

    // 2. Make sharp preview on Render (<= 500 MB only; Vault previews stay encrypted/private inside B2+TG too)
    if (!b2ThumbKey && realSize <= SERVER_MEDIA_MAX_BYTES) {
      ST.current.stage = 'preview';
      try {
        const jpg = await generatePreviewOnServer({ filePath, dir, kind: row.kind, duration: Number(row.duration) || 0, sizeBytes: realSize });
        if (jpg) {
          const jpgStat = await fs.promises.stat(jpg);
          if (!thumbMsgId) {
            thumbMsgId = Number(await uploadFromDisk({
              path: jpg,
              name: `nest-thumb-${row.id}.jpg`,
              size: jpgStat.size,
            }));
          }
          if (b2Configured()) {
            const key = buildSafeB2Key({
              scope: isVaulted ? 'vault' : 'thumbs',
              owner: row.owner || 'u',
              id: `${row.id}_thumb`,
              name: 'thumb.jpg',
            });
            await putObjectFromFile({ key, accountId: accId, filePath: jpg, contentType: 'image/jpeg', cacheControl: isVaulted ? 'private, no-store' : 'public, max-age=31536000, immutable' });
            b2ThumbKey = key;
          }
          thumbVer = THUMB_VERSION;
        }
      } catch (e) {
        console.warn('[syncWorker] preview generation skipped for', row.id, e?.message || e);
      }
    } else if (b2ThumbKey && !thumbMsgId) {
      // Mirror existing B2 thumb to Telegram
      const tPath = path.join(dir, 'thumb.jpg');
      try {
        const t = await getObjectToFile({ key: b2ThumbKey, accountId: accId, destPath: tPath });
        thumbMsgId = Number(await uploadFromDisk({ path: tPath, name: `nest-thumb-${row.id}.jpg`, size: t.size }));
      } catch (_) {}
    }

    const autoSprite = !isVaulted && isVid && realSize <= SERVER_MEDIA_MAX_BYTES;
    await query(
      `update photos
       set tg_msg_id = $2,
           thumb_msg_id = coalesce($3, thumb_msg_id),
           b2_thumb_key = coalesce($4, b2_thumb_key),
           thumb_ver = case when $5 > 0 then greatest(coalesce(thumb_ver, 0), $5) else coalesce(thumb_ver, 0) end,
           size = case when $6 > 0 then $6 else size end,
           tg_sync_status = 'synced',
           b2_sync_status = 'synced',
           b2_synced_at = coalesce(b2_synced_at, now()),
           sprite_auto = case when $7::boolean then true else sprite_auto end,
           sync_error = null,
           sync_tries = 0
       where id = $1`,
      [row.id, tgMsgId, thumbMsgId, b2ThumbKey, thumbVer, realSize, autoSprite]
    );
    if (autoSprite) wakeSpriteWorkerForNew();
    if (!isVaulted && isVid && realSize <= SERVER_MEDIA_MAX_BYTES && !b2ThumbKey) wakeThumbWorkerForNew();
    return { ok: true, dir: 'b2->tg', tgMsgId };
  } finally {
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/* ---------- Direction 2: Telegram -> Backblaze B2 ---------- */
async function nextPendingToB2() {
  const { rows } = await query(
    `select id, owner, kind, mime, name, size, w, h, duration, tg_msg_id, thumb_msg_id,
            b2_key, b2_account, b2_thumb_key, b2_sprite_keys, sprite_meta, vault_owner
     from photos
     where deleted_at is null
       and tg_msg_id > 0
       and (b2_key is null or b2_sync_status = 'pending' or (thumb_msg_id is not null and b2_thumb_key is null))
       and coalesce(sync_tries, 0) < $1
     order by created_at desc
     limit 1`,
    [MAX_TRIES]
  );
  return rows[0] || null;
}

async function syncOneTelegramToB2(row) {
  const dir = path.join(os.tmpdir(), `nest_tgb2_${crypto.randomBytes(6).toString('hex')}`);
  await fs.promises.mkdir(dir, { recursive: true });
  const isVaulted = Boolean(row.vault_owner);
  const cacheControl = isVaulted ? 'private, no-store' : 'public, max-age=31536000, immutable';
  try {
    let b2Key = row.b2_key || null;
    let b2Account = row.b2_key ? (row.b2_account || 'b2_1') : null;
    let b2ThumbKey = row.b2_thumb_key || null;
    let realSize = Number(row.size) || 0;

    // Pick first Backblaze B2 account with room for this file
    if (!b2Account) {
      const usage = await getB2UsageByAccount();
      const picked = selectB2Account(getB2Accounts(), usage, realSize);
      if (!picked.account) throw new Error(`all-b2-full: Connect ${picked.nextSlotPrefix}* in Vercel & Render env`);
      b2Account = picked.account.id;
    }

    // 1. Original media -> Backblaze B2
    if (!b2Key) {
      const filePath = path.join(dir, `orig.${safeExt(row.mime, row.name)}`);
      ST.current.stage = 'tg-download';
      const dl = await downloadTelegramToFile(row.tg_msg_id, filePath);
      realSize = dl.size || realSize;
      const mime = safeUploadMime(row.mime || dl.mime, row.kind);
      b2Key = buildSafeB2Key({
        scope: isVaulted ? 'vault' : 'media',
        owner: row.owner || 'u',
        id: row.id,
        name: row.name || `${row.id}.${safeExt(mime, row.name)}`,
      });
      ST.current.stage = 'b2-upload';
      await putObjectFromFile({ key: b2Key, accountId: b2Account, filePath, contentType: mime, cacheControl });

      // Generate preview while we already have the original locally (<= 500 MB) if missing
      if (!b2ThumbKey && !row.thumb_msg_id && realSize <= SERVER_MEDIA_MAX_BYTES) {
        try {
          const jpg = await generatePreviewOnServer({ filePath, dir, kind: row.kind, duration: Number(row.duration) || 0, sizeBytes: realSize });
          if (jpg) {
            b2ThumbKey = buildSafeB2Key({
              scope: isVaulted ? 'vault' : 'thumbs',
              owner: row.owner || 'u',
              id: `${row.id}_thumb`,
              name: 'thumb.jpg',
            });
            await putObjectFromFile({ key: b2ThumbKey, accountId: b2Account, filePath: jpg, contentType: 'image/jpeg', cacheControl });
          }
        } catch (_) {}
      }
      fs.promises.unlink(filePath).catch(() => {});
    }

    // 2. Existing Telegram thumbnail -> Backblaze B2
    if (!b2ThumbKey && Number(row.thumb_msg_id) > 0) {
      ST.current.stage = 'b2-thumb';
      const thumbPath = path.join(dir, 'thumb.jpg');
      await downloadTelegramToFile(row.thumb_msg_id, thumbPath);
      b2ThumbKey = buildSafeB2Key({
        scope: isVaulted ? 'vault' : 'thumbs',
        owner: row.owner || 'u',
        id: `${row.id}_thumb`,
        name: 'thumb.jpg',
      });
      await putObjectFromFile({ key: b2ThumbKey, accountId: b2Account, filePath: thumbPath, contentType: 'image/jpeg', cacheControl });
      fs.promises.unlink(thumbPath).catch(() => {});
    }

    // 3. Existing Telegram sprite sheets -> Backblaze B2 (non-vaulted videos only)
    let nextSpriteMeta = row.sprite_meta || null;
    let spriteKeys = Array.isArray(row.b2_sprite_keys) ? [...row.b2_sprite_keys] : [];
    if (!isVaulted && nextSpriteMeta && Array.isArray(nextSpriteMeta.sheets) && nextSpriteMeta.sheets.length) {
      let updated = false;
      const sheets = [];
      for (let i = 0; i < nextSpriteMeta.sheets.length; i += 1) {
        const s = nextSpriteMeta.sheets[i];
        if (!s.b2Key && Number(s.msgId) > 0) {
          ST.current.stage = 'b2-sprite';
          const spPath = path.join(dir, `sprite_${i}.jpg`);
          await downloadTelegramToFile(s.msgId, spPath);
          const sKey = buildSafeB2Key({
            scope: 'sprites',
            owner: row.owner || 'u',
            id: `${row.id}_s${i}`,
            name: `sheet_${i}.jpg`,
          });
          await putObjectFromFile({ key: sKey, accountId: b2Account, filePath: spPath, contentType: 'image/jpeg', cacheControl: 'public, max-age=31536000, immutable' });
          fs.promises.unlink(spPath).catch(() => {});
          sheets.push({ ...s, b2Key: sKey, b2Account });
          if (!spriteKeys.includes(sKey)) spriteKeys.push(sKey);
          updated = true;
        } else {
          if (s.b2Key && !spriteKeys.includes(s.b2Key)) spriteKeys.push(s.b2Key);
          sheets.push(s);
        }
      }
      if (updated) nextSpriteMeta = { ...nextSpriteMeta, sheets };
    }

    await query(
      `update photos
       set b2_key = $2,
           b2_account = $3,
           b2_thumb_key = coalesce($4, b2_thumb_key),
           b2_sprite_keys = $5::jsonb,
           sprite_meta = case when $6::jsonb is not null then $6::jsonb else sprite_meta end,
           size = case when $7 > 0 then $7 else size end,
           b2_sync_status = 'synced',
           b2_synced_at = now(),
           sync_error = null,
           sync_tries = 0
       where id = $1`,
      [row.id, b2Key, b2Account, b2ThumbKey, JSON.stringify(spriteKeys), nextSpriteMeta ? JSON.stringify(nextSpriteMeta) : null, realSize]
    );
    return { ok: true, dir: 'tg->b2', b2Key, b2Account };
  } finally {
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/* ---------- Status & Queue ---------- */
export async function syncWorkerStatus() {
  const [{ rows }, usageByAccount] = await Promise.all([
    query(
      `select
         count(*)::int as total,
         count(*) filter (where b2_key is not null)::int as in_b2,
         count(*) filter (where tg_msg_id > 0)::int as in_tg,
         count(*) filter (where b2_key is not null and (tg_msg_id <= 0 or tg_sync_status = 'pending'))::int as pending_to_tg,
         count(*) filter (where tg_msg_id > 0 and (b2_key is null or b2_sync_status = 'pending'))::int as pending_to_b2,
         count(*) filter (where coalesce(sync_tries, 0) >= $1)::int as failed
       from photos
       where deleted_at is null`,
      [MAX_TRIES]
    ),
    getB2UsageByAccount(),
  ]);
  const s = rows[0] || {};
  return {
    b2: b2PublicStatus(usageByAccount),
    b2Configured: b2Configured(),
    telegramConfigured: telegramConfigured(),
    busy: ST.busy,
    current: ST.current,
    lastError: ST.lastError,
    maxServerMb: Math.round(SERVER_MEDIA_MAX_BYTES / 1048576),
    counts: {
      total: s.total || 0,
      inB2: s.in_b2 || 0,
      inTelegram: s.in_tg || 0,
      pendingToTelegram: s.pending_to_tg || 0,
      pendingToB2: s.pending_to_b2 || 0,
      failed: s.failed || 0,
    },
    backupDb: backupDbStatus(),
  };
}

function wake(ms = 1200) {
  if (ST.timer) { clearTimeout(ST.timer); ST.timer = null; }
  schedule(ms);
}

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
    // Periodic Dual Neon DB backup mirror even when media is already synced
    if (Date.now() - ST.lastMirrorAt > MIRROR_INTERVAL_MS) {
      ST.lastMirrorAt = Date.now();
      await syncBackupDb();
    }

    if (!b2Configured() || !telegramConfigured()) return schedule(IDLE_MS);
    if (Date.now() - (globalThis.__nestLastStream || 0) < 15000) return schedule(15000);
    if (globalThis.__nestSprites?.busy || globalThis.__nestThumbs?.busy) return schedule(5000);

    // Priority 1: B2 -> Telegram (so new browser uploads arrive in Telegram quickly)
    let row = await nextPendingToTelegram();
    let dir = 'b2->tg';
    if (!row) {
      row = await nextPendingToB2();
      dir = 'tg->b2';
    }
    if (!row) return schedule(IDLE_MS);

    ST.busy = true;
    ST.current = { id: row.id, name: row.name, dir, stage: 'start', pct: 0, startedAt: Date.now() };
    await query('update photos set sync_tries = coalesce(sync_tries, 0) + 1 where id = $1', [row.id]);
    try {
      await (dir === 'b2->tg' ? syncOneB2ToTelegram(row) : syncOneTelegramToB2(row));
      ST.lastError = null;
      console.log(`[syncWorker] ${dir} done for ${row.id} (${row.name})`);
      delay = GAP_MS;
    } catch (e) {
      ST.lastError = `${dir} ${row.id}: ${String(e?.message || e).slice(0, 180)}`;
      await query('update photos set sync_error = $2 where id = $1', [row.id, ST.lastError]).catch(() => {});
      console.error('[syncWorker] failed:', ST.lastError);
      delay = GAP_MS * 2;
    }
  } catch (e) {
    console.error('[syncWorker] error:', e?.message || e);
    delay = IDLE_MS;
  } finally {
    ST.busy = false;
    ST.current = null;
  }
  schedule(delay);
}

export function wakeSyncWorker() {
  if (!ST.started) return;
  if (!ST.busy) wake(1200);
}

export { probeRenderWorker } from './renderProbe';

/* Safe non-blocking wake call from Vercel -> Render worker (uses env-configured server URL + shared secret only). */
export function notifyRemoteWorker(reason = 'change') {
  const base = String(process.env.RENDER_WORKER_URL || '').trim().replace(/\/+$/, '');
  const secret = String(process.env.WORKER_SECRET || '').trim();
  if (!base || !secret) return;
  let target;
  try {
    const u = new URL(`${base}/api/worker/wake`);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return;
    target = u.toString();
  } catch {
    return;
  }
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 3000);
  t.unref?.();
  fetch(target, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-worker-secret': secret },
    body: JSON.stringify({ reason: String(reason).slice(0, 40) }),
    signal: ac.signal,
  }).catch(() => {}).finally(() => clearTimeout(t));
}

export function startSyncWorker() {
  if (ST.started) return;
  ST.started = true;
  schedule(12000);
}
