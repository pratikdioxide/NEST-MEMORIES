/* Telegram storage over MTProto (no bot). Every photo / video lives as a document in one private channel;
   the database only keeps the message id. One persistent connection per server process.

   Env: TELEGRAM_API_ID, TELEGRAM_API_HASH, TELEGRAM_SESSION, TELEGRAM_CHAT_ID (the channel, e.g. -1001234567890) */
import { TelegramClient, Api } from 'telegram';
import { StringSession } from 'telegram/sessions/StringSession';
import { CustomFile } from 'telegram/client/uploads';
import bigInt from 'big-integer'; // GramJS wants this type for offsets, not native BigInt

const g = globalThis;
const S = (g.__nestTg = g.__nestTg || { client: null, channel: null, connecting: null, booted: false, docs: new Map() });

const API_ID = () => parseInt(process.env.TELEGRAM_API_ID || '', 10);
const API_HASH = () => process.env.TELEGRAM_API_HASH || '';
const SESSION = () => process.env.TELEGRAM_SESSION || '';
const CHAT = () => (process.env.TELEGRAM_CHAT_ID || '').replace(/^-100/, '');

export const telegramConfigured = () => Boolean(API_ID() && API_HASH() && SESSION() && CHAT());

function makeClient() {
  const c = new TelegramClient(new StringSession(SESSION()), API_ID(), API_HASH(), {
    connectionRetries: Infinity,
    retryDelay: 2000,
    autoReconnect: true,
    useWSS: false,
    floodSleepThreshold: 60,
  });
  c.setLogLevel('warn');
  return c;
}

async function resolveChannel() {
  if (S.channel) return S.channel;
  await S.client.getDialogs({ limit: 50 });
  S.channel = await S.client.getEntity(BigInt(CHAT()));
  console.log('[telegram] channel ready:', S.channel.title ?? CHAT());
  return S.channel;
}

async function connect() {
  if (!telegramConfigured()) throw new Error('Telegram is not configured (TELEGRAM_API_ID / API_HASH / SESSION / CHAT_ID).');
  if (!S.client) S.client = makeClient();
  if (!S.client.connected) {
    S.channel = null;
    try { await S.client.disconnect(); } catch (_) {}
    await S.client.connect();
  }
  await resolveChannel();
}

/* Only one connect / reconnect at a time. */
export async function getTelegram() {
  if (S.connecting) await S.connecting;
  if (!S.client || !S.client.connected || !S.channel) {
    S.connecting = connect().finally(() => { S.connecting = null; });
    await S.connecting;
  }
  return { client: S.client, peer: S.channel };
}

export function telegramStatus() {
  return { configured: telegramConfigured(), connected: Boolean(S.client && S.client.connected) };
}

/* Called once at server start: connect, keep the socket warm, and ping our own public URL so Render does not idle the service. */
export function boot() {
  if (S.booted) return;
  S.booted = true;
  if (telegramConfigured()) {
    getTelegram().then(() => console.log('[telegram] connected')).catch((e) => console.error('[telegram] first connect failed:', e.message));
    setInterval(async () => {
      try { await getTelegram(); await S.client.getMe(); }
      catch (e) {
        console.log('[telegram] health check failed:', e.message);
        S.channel = null;
        getTelegram().catch((err) => console.error('[telegram] reconnect failed:', err.message));
      }
    }, 60 * 1000).unref?.();
  } else {
    console.warn('[telegram] not configured yet: uploads and media will fail until the env vars are set.');
  }
  const self = (process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
  if (self) {
    setInterval(() => { fetch(`${self}/api/ping`).catch(() => {}); }, 10 * 60 * 1000).unref?.();
  }
}

/* ---------- upload progress (read by /api/media/progress/[id]) ---------- */
const prog = (g.__nestProg = g.__nestProg || new Map());
export const setProgress = (id, pct) => { if (id) prog.set(id, { pct, ts: Date.now() }); };
export const getProgress = (id) => prog.get(id)?.pct ?? 0;
export const clearProgress = (id) => { if (id) setTimeout(() => prog.delete(id), 30000).unref?.(); };

/* ---------- upload one file (from disk) into the channel; returns the message id ---------- */
export async function uploadFromDisk({ path, name, size, uploadId }) {
  const { client, peer } = await getTelegram();
  const file = await client.uploadFile({
    file: new CustomFile(name, size, path),
    workers: 8,
    onProgress: (p) => setProgress(uploadId, Math.round(p * 100)),
  });
  const message = await client.sendFile(peer, { file, forceDocument: true, caption: name });
  setProgress(uploadId, 100);
  return message.id;
}

export async function deleteMessages(ids) {
  const list = ids.filter(Boolean).map(Number);
  if (!list.length || !telegramConfigured()) return;
  try {
    const { client, peer } = await getTelegram();
    await client.deleteMessages(peer, list, { revoke: true });
  } catch (e) {
    console.error('[telegram] delete failed:', e.message);
  }
}

/* ---------- download ---------- */
const DOC_TTL = 20 * 60 * 1000;
const DOC_MAX = 500;

async function loadDoc(msgId, force = false) {
  if (!force) {
    const hit = S.docs.get(msgId);
    if (hit && Date.now() - hit.ts < DOC_TTL) return hit.doc;
  }
  const { client, peer } = await getTelegram();
  const messages = await client.getMessages(peer, { ids: [msgId] });
  const doc = messages?.[0]?.media?.document;
  if (!doc) return null;
  if (S.docs.size >= DOC_MAX) S.docs.delete(S.docs.keys().next().value);
  S.docs.set(msgId, { doc, ts: Date.now() });
  return doc;
}

export async function getDocInfo(msgId) {
  const doc = await loadDoc(msgId);
  return doc ? { size: Number(doc.size), mime: doc.mimeType } : null;
}

const CHUNK = 512 * 1024; // Telegram wants offsets aligned to the request size, so we align and skip

async function* iterate(doc, start, end) {
  const length = end - start + 1;
  const alignedStart = Math.floor(start / CHUNK) * CHUNK;
  const skipBytes = start - alignedStart;
  const chunks = Math.ceil((skipBytes + length) / CHUNK);
  const { client } = await getTelegram();
  const loc = new Api.InputDocumentFileLocation({ id: doc.id, accessHash: doc.accessHash, fileReference: doc.fileReference, thumbSize: '' });

  let sent = 0;
  let skipped = 0;
  for await (const chunk of client.iterDownload({ file: loc, requestSize: CHUNK, offset: bigInt(alignedStart), limit: chunks, dcId: doc.dcId })) {
    if (sent >= length) break;
    let buf = Buffer.from(chunk);
    if (skipped < skipBytes) {
      const n = Math.min(skipBytes - skipped, buf.length);
      skipped += n;
      buf = buf.subarray(n);
    }
    if (!buf.length) continue;
    const take = Math.min(buf.length, length - sent);
    sent += take;
    yield buf.subarray(0, take);
  }
}

/* Async generator of Buffers for bytes [start, end]. Refreshes an expired file reference once, if nothing was sent yet. */
export async function* streamRange(msgId, start, end) {
  let doc = await loadDoc(msgId);
  if (!doc) throw new Error('not-found');
  let yielded = false;
  try {
    for await (const b of iterate(doc, start, end)) { yielded = true; yield b; }
  } catch (e) {
    if (!yielded && String(e).includes('FILE_REFERENCE')) {
      S.docs.delete(msgId);
      doc = await loadDoc(msgId, true);
      if (!doc) throw new Error('not-found');
      for await (const b of iterate(doc, start, end)) yield b;
    } else throw e;
  }
}