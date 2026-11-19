import { del, get } from '@vercel/blob';
import { blobOptions } from '@/lib/blob';
import { json, need, tooMany } from '@/lib/http';
import { ALLOWED_TYPES, LIMITS, VIDEO_TYPES, maxBytesFor } from '@/lib/limits';
import { q } from '@/lib/db';
import { deleteMessage, sendToChannel, TgError } from '@/lib/telegram';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60; // seconds (Vercel Hobby allows up to 60)

/**
 * Step 2 of an upload: the file is already in temporary Blob storage.
 * We copy it into the Telegram channel, save the ids in Neon, then delete the temporary copy.
 */
export async function POST(req: Request) {
  const a = need('admin');
  if ('error' in a) return a.error;

  const b = await req.json().catch(() => null);
  if (!b || typeof b.pathname !== 'string' || !b.pathname.startsWith('uploads/')) {
    return json({ error: 'Bad request.' }, 400);
  }
  const mime = String(b.mime || '');
  if (!ALLOWED_TYPES.includes(mime)) return json({ error: 'This file type is not allowed.' }, 400);
  const kind = VIDEO_TYPES.includes(mime) ? 'video' : 'photo';

  const blob = await get(b.pathname, { access: 'private', ...blobOptions() }).catch(() => null);
  if (!blob || blob.statusCode !== 200) return json({ error: 'Temporary file not found. Upload it again.' }, 404);
  const buf = new Uint8Array(await new Response(blob.stream).arrayBuffer());
  if (buf.byteLength > maxBytesFor(mime)) {
    await del(b.pathname, blobOptions()).catch(() => {});
    return json({ error: `File is over the ${kind === 'video' ? LIMITS.maxVideoMB : LIMITS.maxPhotoMB} MB limit.` }, 413);
  }

  let thumb: Uint8Array | null = null;
  if (typeof b.thumb === 'string' && b.thumb.length < 280_000) {
    thumb = new Uint8Array(Buffer.from(b.thumb.replace(/^data:image\/\w+;base64,/, ''), 'base64'));
  }
  const takenAt = new Date(b.takenAt);
  const when = isNaN(takenAt.getTime()) ? new Date() : takenAt;
  const name = String(b.name || 'file').slice(0, 120);
  const caption = b.caption ? String(b.caption).slice(0, LIMITS.captionMaxChars) : null;
  const albumId = Number.isInteger(b.albumId) ? b.albumId : null;

  try {
    const { parsed } = await sendToChannel({
      buf, name, mime, kind, caption, thumb,
      width: b.width || undefined, height: b.height || undefined, duration: b.duration || undefined,
    });
    if (!parsed) return json({ error: 'Telegram did not return the file.' }, 502);

    const rows = await q`
      INSERT INTO media (kind, file_id, thumb_id, file_unique_id, message_id, name, mime, size, width, height,
                         duration, caption, taken_at, status, album_id, source)
      VALUES (${kind}, ${parsed.fileId}, ${parsed.thumbId}, ${parsed.uniqueId}, ${parsed.messageId}, ${name}, ${mime},
              ${buf.byteLength}, ${b.width || parsed.width}, ${b.height || parsed.height}, ${b.duration ? Math.round(b.duration) : parsed.duration},
              ${caption}, ${when.toISOString()}, 'timeline', ${albumId}, 'web')
      ON CONFLICT (file_unique_id) DO NOTHING
      RETURNING id`;
    await del(b.pathname, blobOptions()).catch(() => {});
    if (!rows[0]) {
      await deleteMessage(parsed.messageId); // same file was uploaded before
      return json({ duplicate: true });
    }
    return json({ id: Number(rows[0].id) });
  } catch (e: any) {
    if (e instanceof TgError && e.code === 429) return tooMany(e.retryAfter ?? 20, 'Telegram is busy. Retrying...');
    return json({ error: e?.message || 'Upload failed.' }, 502);
  }
}
