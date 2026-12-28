/* Watches the storage channel for photos / videos that were posted there directly (from the Telegram app).
   Each new one becomes a row in `photos` with no album, so it shows up in the Lobby, and a small preview JPEG is
   made from Telegram's own thumbnails and stored in the channel too (`thumb_msg_id`), exactly like an app upload.

   How it stays cheap: the position ("cursor") is kept in memory, so a quiet channel costs one Telegram request and
   no database query. Neon is only touched when something new arrives. Messages missed while the server slept are
   caught up on the next start. Imported items belong to the admin (only the admin sees them in the lobby until they are shared),
   unless the caption has #ashish: then they go to Ashish's lobby and he owns them. A plain text post "#in" in the channel switches
   on Ashish's lobby: every photo / video after it goes to him, until a text post "#out" switches back to the admin's lobby. Env: TELEGRAM_SYNC=off disables it, TELEGRAM_SYNC_HISTORY=skip ignores what is already in the
   channel the first time it runs. */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NewMessage } from 'telegram/events';
import { dbConfigured, query } from './db';
import { bumpVersion } from './library';
import { SPRITE_MAX_BYTES, wakeSpriteWorkerForNew } from './spriteWorker';
import { THUMB_MAX_BYTES, wakeThumbWorkerForNew } from './thumbWorker';
import { notifyRemoteWorker, wakeSyncWorker } from './syncWorker';
import { USERS } from '../core/users';
import { shouldRunWorkers } from '../core/mediaPolicy.mjs';
import { dateFromFilename, detectTakenAt, localParts, setDateZone } from '../core/photoDate';
import { describeMessage, fetchAfter, getTelegram, isIgnored, isOwnRecent, latestMessageId, previewBuffer, sendText, streamRange, telegramConfigured, uploadFromDisk } from './telegram';

const g = globalThis;
const ST = (g.__nestSync = g.__nestSync || { started: false, cursor: null, running: null, timer: null, last: null });

ST.fails = ST.fails || new Map(); // message id -> failed import attempts, so one bad file can't block everything behind it
ST.groups = ST.groups || new Map(); // Telegram album (media group) id -> when its tag was seen, so every photo of a tagged album follows the caption on the first one

const enabled = () => String(process.env.TELEGRAM_SYNC || '').toLowerCase() !== 'off';
const OWNER = () => Object.values(USERS).find((u) => u.role === 'admin')?.id || 'pratik';
const BATCH = 50;

/* Put #ashish (the other person's id) in the caption of a post and it lands in that person's lobby instead of the admin's.
   The tag is removed from the caption. A Telegram album carries its caption on the first photo only, so the rest of the album follows it. */
const OTHER = () => Object.values(USERS).find((u) => u.role !== 'admin')?.id || 'ashish';
const tagRe = (flags) => new RegExp(`(^|\\s)#${OTHER()}(?![\\p{L}\\p{N}_])`, flags);
function routeFor(m, info) {
  const gid = m.groupedId ? String(m.groupedId) : null;
  let tagged = tagRe('iu').test(info.caption || '');
  if (gid) {
    if (tagged) ST.groups.set(gid, Date.now());
    else if (ST.groups.has(gid)) tagged = true;
    for (const [k, t] of ST.groups) if (Date.now() - t > 6 * 3600 * 1000) ST.groups.delete(k);
  }
  return tagged;
}
/* "#in" / "#out" text posts flip the mode for everything that follows. Messages are handled in id order, so the mode is right even when catching up. */
const modeCommand = (m) => {
  if (m?.media) return null;
  const t = String(m?.message || '').trim();
  if (t.length > 40) return null;
  const x = /^#(in|out|check)(?![\p{L}\p{N}_])/iu.exec(t);
  return x ? x[1].toLowerCase() : null;
};
async function loadMode() {
  const { rows } = await query("select value from tg_sync where key = 'mode'");
  return rows[0]?.value === 'in' ? 'in' : 'out';
}
async function setMode(mode) {
  if (ST.mode === mode) return;
  await query("insert into tg_sync (key, value) values ('mode', $1) on conflict (key) do update set value = excluded.value", [mode]);
  ST.mode = mode;
  console.log(`[sync] #${mode}: new uploads now go to ${mode === 'in' ? OTHER() : OWNER()}'s lobby`);
}
const cleanCaption = (c) => String(c || '').replace(tagRe('giu'), '$1').replace(/[ \t]{2,}/g, ' ').trim().slice(0, 2000);

async function loadCursor() {
  const { rows } = await query("select value from tg_sync where key = 'cursor'");
  if (rows[0]) return Number(rows[0].value) || 0;
  // first run ever
  if (String(process.env.TELEGRAM_SYNC_HISTORY || '').toLowerCase() === 'skip') {
    const latest = await latestMessageId();
    await saveCursor(latest);
    return latest;
  }
  return 0; // import everything that is already in the channel and not in the library
}

async function saveCursor(n) {
  await query("insert into tg_sync (key, value) values ('cursor', $1) on conflict (key) do update set value = excluded.value", [String(n)]);
}

async function knownIds(ids) {
  if (!ids.length) return new Set();
  const { rows } = await query('select tg_msg_id, thumb_msg_id from photos where tg_msg_id = any($1) or thumb_msg_id = any($1)', [ids]);
  const set = new Set();
  for (const r of rows) { set.add(Number(r.tg_msg_id)); if (r.thumb_msg_id) set.add(Number(r.thumb_msg_id)); }
  // messages of items that were wiped from the bin: they stay in the channel for good, so they must not be imported again
  const gone = await query('select msg_id from tg_ignored where msg_id = any($1)', [ids]);
  for (const r of gone.rows) set.add(Number(r.msg_id));
  return set;
}

/* Preview JPEG -> channel (as a document, like every other preview). Failure is fine: the tile just uses the original. */
async function storePreview(m, info) {
  try {
    const buf = await withTimeout(previewBuffer(m), 45000);
    if (!buf) return null;
    const tmp = path.join(os.tmpdir(), `nest_pv_${info.id}.jpg`);
    await fs.promises.writeFile(tmp, buf);
    try {
      return Number(await uploadFromDisk({ path: tmp, name: `nest-preview-${info.id}.jpg`, size: buf.length }));
    } finally {
      fs.promises.unlink(tmp).catch(() => {});
    }
  } catch (e) {
    console.error('[sync] preview failed for message', info.id, '-', e.message);
    return null;
  }
}

/* Clock used for dates shown in the app (video times are UTC, channel post times too). Set TELEGRAM_TZ to change it. */
setDateZone(process.env.TELEGRAM_TZ || 'Asia/Kolkata');

/* A file-like view of a channel document that only downloads the bytes the date reader asks for (the start of a photo, the "moov" box of a video). */
function remoteFile(info) {
  const cap = info.kind === 'video' ? 16 * 1024 * 1024 : 512 * 1024;
  const read = async (a, b) => {
    const start = Math.max(0, a);
    const end = Math.min(b, info.size, start + cap) - 1;
    if (end < start) return new ArrayBuffer(0);
    const parts = [];
    for await (const c of streamRange(info.id, start, end)) parts.push(c);
    const buf = Buffer.concat(parts);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  };
  return { name: info.name, type: info.mime, size: info.size, lastModified: 0, slice: (a, b) => ({ arrayBuffer: () => read(a, b) }) };
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

/* When was it really taken? In order: the date inside the file (photo EXIF / video creation time, only for items sent as a file, since Telegram strips
   it from compressed photos), a date in the file name (IMG_20230415_...), the original date of a forwarded post, and only then the time it was posted. */
async function takenFor(m, info) {
  const wall = (p) => `${p.date}T${p.time || '12:00'}:00.000Z`;
  if (m.media?.className === 'MessageMediaDocument' && info.size > 0) {
    try {
      const hit = await withTimeout(detectTakenAt(remoteFile(info)), 30000);
      if (hit && (hit.source === 'exif' || hit.source === 'video')) return wall(hit);
    } catch (e) {
      console.error('[sync] could not read the date of message', info.id, '-', e.message);
    }
  }
  const n = dateFromFilename(info.name);
  if (n) return wall(n);
  const fwd = Number(m.fwdFrom?.date) || 0;
  return wall(localParts((fwd || info.date) * 1000));
}

async function ingest(m, info) {
  const thumbMsgId = await storePreview(m, info);
  const toOther = routeFor(m, info) || ST.mode === 'in'; // tagged posts go straight to the other person, who owns them (the admin can still take them back)
  const autoSprite = info.kind === 'video' && Number(info.size) <= SPRITE_MAX_BYTES;
  const r = await query(
    `insert into photos (id, album_id, kind, mime, name, size, w, h, duration, tg_msg_id, thumb_msg_id, taken_at, caption, owner, shared_from, sprite_auto, tg_sync_status, b2_sync_status)
     values ($1, null, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 'synced', 'pending') on conflict (id) do nothing`,
    [`tg${info.id}`, info.kind, info.mime, info.name.slice(0, 300), info.size, Math.max(1, info.w), Math.max(1, info.h), info.duration, info.id, thumbMsgId,
      await takenFor(m, info), toOther ? cleanCaption(info.caption) : info.caption, toOther ? OTHER() : OWNER(), toOther ? OWNER() : null, autoSprite]
  );
  if ((r.rowCount || 0) > 0) {
    bumpVersion().catch(() => {});
    if (shouldRunWorkers(process.env.APP_ROLE)) {
      if (autoSprite) wakeSpriteWorkerForNew();
      if (info.kind === 'video' && Number(info.size) <= THUMB_MAX_BYTES) wakeThumbWorkerForNew();
      wakeSyncWorker();
    } else {
      notifyRemoteWorker('tg-channel');
    }
  }
  return r.rowCount || 0;
}

function attachLiveHandler() {
  if (ST.handlerAttached || ST.handlerAttaching) return;
  ST.handlerAttaching = true;
  const chatId = String(process.env.TELEGRAM_CHAT_ID || '').trim().replace(/^-100/, '');
  getTelegram().then(({ client }) => {
    if (ST.handlerAttached) return;
    ST.handlerAttached = true;
    client.addEventHandler((ev) => {
      const peer = ev?.message?.peerId;
      const incoming = peer?.channelId != null ? String(peer.channelId).replace(/^-100/, '') : '';
      if (incoming && chatId && incoming === chatId) setTimeout(syncNow, 1500);
    }, new NewMessage({}));
  }).catch((e) => console.error('[sync] live updates not available:', e.message)).finally(() => {
    ST.handlerAttaching = false;
  });
}

async function run() {
  if (!enabled()) return { added: 0, skipped: true, warning: 'Telegram channel sync is turned off (TELEGRAM_SYNC=off).' };
  if (!telegramConfigured()) return { added: 0, skipped: true, warning: 'Telegram is not configured on this server yet.' };
  if (!dbConfigured()) return { added: 0, skipped: true, warning: 'Database is not configured yet.' };
  if (ST.cursor === null) ST.cursor = await loadCursor();
  if (!ST.mode) ST.mode = await loadMode();
  if (!ST.handlerAttached) attachLiveHandler();
  if (!ST.logged) { ST.logged = true; console.log(`[sync] watching the channel: cursor=${ST.cursor}, mode=${ST.mode}`); }
  let added = 0;
  ST.warning = null;

  for (let round = 0; round < 20; round++) {
    const msgs = await fetchAfter(ST.cursor, BATCH);
    if (!msgs.length) break;
    console.log(`[sync] ${msgs.length} message(s) after #${ST.cursor}`);

    const items = msgs.map((m) => ({ m, info: describeMessage(m) }));
    const known = await knownIds(items.filter((x) => x.info).map((x) => x.info.id));
    let done = ST.cursor;
    let stop = false;

    for (const { m, info } of items) {
      const id = Number(m.id);
      if (!info) {
        const cmd = modeCommand(m);
        if (cmd) {
          try { if (cmd !== 'check') await setMode(cmd); } catch (e) { console.error('[sync] could not save mode:', e.message); stop = true; break; }
          // Answer in the channel, but only for fresh commands (not old ones replayed while catching up after a restart).
          if (Date.now() / 1000 - (Number(m.date) || 0) < 600) {
            const who = ST.mode === 'in' ? OTHER() : OWNER();
            const where = `${who.charAt(0).toUpperCase()}${who.slice(1)}'s lobby`;
            const text = cmd === 'check' ? `Mode: ${ST.mode.toUpperCase()}. Uploads go to ${where}.` : `Switched to ${cmd.toUpperCase()}. Uploads now go to ${where}.`;
            sendText(text, where).catch((e) => console.error('[sync] could not send reply:', e.message));
          }
        }
      }
      if (info && !known.has(id) && !isIgnored(id)) {
        if (isOwnRecent(id, 2 * 60 * 1000)) { stop = true; break; } // our own just-uploaded item; give its DB write 2 min before checking again
        try { added += await ingest(m, info); ST.fails.delete(id); } catch (e) {
          const n = (ST.fails.get(id) || 0) + 1;
          ST.fails.set(id, n);
          ST.warning = `Telegram message ${id} could not be imported: ${e.message}`;
          console.error('[sync] import failed for message', id, `(try ${n}) -`, e.message);
          if (n < 3) { stop = true; break; } // try again on the next run
          console.error('[sync] skipping message', id, 'after 3 failed tries'); // then move on so the files after it still arrive
        }
      }
      done = id;
      if (info && done > ST.cursor) { ST.cursor = done; await saveCursor(done).catch(() => {}); }
    }
    if (done > ST.cursor) { ST.cursor = done; await saveCursor(done); }
    if (stop || msgs.length < BATCH) break;
  }
  if (added) { console.log(`[sync] ${added} new item(s) from the channel are in the lobby`); bumpVersion().catch(() => {}); }
  ST.last = Date.now();
  return { added, warning: ST.warning || null };
}

/* One run at a time; callers that arrive meanwhile share the same run. */
export function syncNow() {
  if (!ST.running) {
    // A run that hangs (dead Telegram connection, stuck download) must never block every later check, so it gets a time limit.
    ST.running = withTimeout(run(), 120000).catch((e) => { console.error('[sync] failed:', e.message); return { added: 0, error: true, message: e.message === 'timeout' ? 'Telegram did not answer in time' : e.message }; }).finally(() => { ST.running = null; });
  }
  return ST.running;
}

export function startChannelSync() {
  if (ST.started) return;
  if (!shouldRunWorkers(process.env.APP_ROLE)) return;
  if (!enabled() || !telegramConfigured() || !dbConfigured()) {
    console.log(`[sync] NOT running: sync=${enabled() ? 'on' : 'OFF (TELEGRAM_SYNC=off)'}, telegram=${telegramConfigured() ? 'ok' : 'not configured'}, database=${dbConfigured() ? 'ok' : 'not configured'}`);
    return;
  }
  ST.started = true;

  syncNow(); // catch up on everything posted while the server was asleep or restarting
  ST.timer = setInterval(syncNow, 60 * 1000);
  ST.timer.unref?.();

  // Instant path: Telegram pushes new channel messages to this connection. The poll above is the safety net.
  attachLiveHandler();
}