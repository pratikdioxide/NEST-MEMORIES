import { LIMITS } from './limits';

export class TgError extends Error {
  constructor(message: string, public code?: number, public retryAfter?: number) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const token = () => {
  const t = process.env.TELEGRAM_BOT_TOKEN;
  if (!t) throw new Error('TELEGRAM_BOT_TOKEN is not set');
  return t;
};
export const channelId = () => {
  const c = process.env.TELEGRAM_CHANNEL_ID;
  if (!c) throw new Error('TELEGRAM_CHANNEL_ID is not set');
  return c;
};

/** Calls the Bot API. If Telegram says "slow down" (429) it waits and retries by itself. */
async function call(method: string, body?: FormData | Record<string, unknown>) {
  for (let attempt = 0; ; attempt++) {
    const init: RequestInit =
      body instanceof FormData
        ? { method: 'POST', body }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) };
    const res = await fetch(`https://api.telegram.org/bot${token()}/${method}`, init);
    const data = await res.json().catch(() => null);
    if (data?.ok) return data.result;
    const wait = data?.parameters?.retry_after as number | undefined;
    if (res.status === 429 && wait) {
      if (attempt < LIMITS.telegramMaxRetries && wait <= LIMITS.telegramMaxWaitSec) {
        await sleep(wait * 1000 + 250);
        continue;
      }
      throw new TgError('Telegram asked us to slow down.', 429, wait);
    }
    throw new TgError(data?.description || `Telegram error ${res.status}`, res.status);
  }
}

export type Parsed = {
  messageId: number;
  kind: 'photo' | 'video';
  fileId: string;
  thumbId: string | null;
  uniqueId: string;
  size: number | null;
  mime: string;
  name: string | null;
  width: number | null;
  height: number | null;
  duration: number | null;
  caption: string | null;
  mediaGroupId: string | null;
  date: Date;
};

/** Turns a Telegram message into what we store. Returns null for anything that is not a photo or video. */
export function parseMessage(m: any): Parsed | null {
  const base = {
    messageId: m.message_id as number,
    caption: (m.caption as string) || null,
    mediaGroupId: (m.media_group_id as string) || null,
    date: new Date((m.date as number) * 1000),
  };
  if (Array.isArray(m.photo) && m.photo.length) {
    const sizes = [...m.photo].sort((a: any, b: any) => a.width * a.height - b.width * b.height);
    const full = sizes[sizes.length - 1];
    const thumb = sizes[Math.min(1, sizes.length - 1)];
    return {
      ...base, kind: 'photo', fileId: full.file_id, thumbId: thumb.file_id, uniqueId: full.file_unique_id,
      size: full.file_size ?? null, mime: 'image/jpeg', name: null, width: full.width, height: full.height, duration: null,
    };
  }
  if (m.video) {
    const v = m.video;
    return {
      ...base, kind: 'video', fileId: v.file_id, thumbId: v.thumbnail?.file_id ?? null, uniqueId: v.file_unique_id,
      size: v.file_size ?? null, mime: v.mime_type || 'video/mp4', name: v.file_name ?? null,
      width: v.width ?? null, height: v.height ?? null, duration: v.duration ?? null,
    };
  }
  if (m.document) {
    const d = m.document;
    const mime: string = d.mime_type || '';
    const kind = mime.startsWith('image/') ? 'photo' : mime.startsWith('video/') ? 'video' : null;
    if (!kind) return null;
    return {
      ...base, kind, fileId: d.file_id, thumbId: d.thumbnail?.file_id ?? null, uniqueId: d.file_unique_id,
      size: d.file_size ?? null, mime, name: d.file_name ?? null, width: null, height: null, duration: null,
    };
  }
  return null;
}

export async function sendToChannel(o: {
  buf: Uint8Array; name: string; mime: string; kind: 'photo' | 'video';
  caption?: string | null; thumb?: Uint8Array | null; width?: number; height?: number; duration?: number;
}) {
  const fd = new FormData();
  fd.set('chat_id', channelId());
  fd.set('disable_notification', 'true');
  if (o.caption) fd.set('caption', o.caption.slice(0, LIMITS.captionMaxChars));
  const isVideo = o.kind === 'video';
  fd.set(isVideo ? 'video' : 'document', new Blob([o.buf as BlobPart], { type: o.mime }), o.name);
  if (o.thumb) fd.set('thumbnail', new Blob([o.thumb as BlobPart], { type: 'image/jpeg' }), 'thumb.jpg');
  if (isVideo) {
    fd.set('supports_streaming', 'true');
    if (o.width) fd.set('width', String(o.width));
    if (o.height) fd.set('height', String(o.height));
    if (o.duration) fd.set('duration', String(Math.round(o.duration)));
  } else {
    // keep the exact original bytes (documents are not recompressed)
    fd.set('disable_content_type_detection', 'true');
  }
  const msg = await call(isVideo ? 'sendVideo' : 'sendDocument', fd);
  return { msg, parsed: parseMessage(msg) };
}

export async function deleteMessage(messageId: number) {
  try {
    await call('deleteMessage', { chat_id: channelId(), message_id: messageId });
    return true;
  } catch {
    return false; // too old or no permission: not a problem
  }
}

const pathCache = new Map<string, { url: string; at: number }>();
/** Temporary download link for a stored file_id (cached for 30 minutes). */
export async function fileUrl(fileId: string) {
  const hit = pathCache.get(fileId);
  if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit.url;
  const r = await call('getFile', { file_id: fileId });
  if (!r?.file_path) throw new TgError('File is not available from Telegram (maybe over 20 MB).');
  const url = `https://api.telegram.org/file/bot${token()}/${r.file_path}`;
  if (pathCache.size > 500) pathCache.clear();
  pathCache.set(fileId, { url, at: Date.now() });
  return url;
}
