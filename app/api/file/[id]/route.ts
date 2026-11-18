import { q } from '@/lib/db';
import { json, need } from '@/lib/http';
import { TELEGRAM_DOWNLOAD_CAP_MB } from '@/lib/limits';
import { fileUrl } from '@/lib/telegram';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 30;

/**
 * Streams a photo/video/thumbnail from Telegram. The bot token and file ids never reach the browser.
 *   /api/file/12?kind=thumb      small preview
 *   /api/file/12?kind=full       original (add &download=1 to force a download)
 */
export async function GET(req: Request, { params }: { params: { id: string } }) {
  const a = need('any');
  if ('error' in a) return a.error;
  const id = Number(params.id);
  if (!Number.isInteger(id)) return json({ error: 'Bad id.' }, 400);

  const rows = await q`SELECT kind, file_id, thumb_id, mime, size, name FROM media WHERE id = ${id}`;
  const r = rows[0];
  if (!r) return json({ error: 'Not found.' }, 404);

  const url = new URL(req.url);
  const wantThumb = url.searchParams.get('kind') === 'thumb';
  const asThumb = wantThumb && !!r.thumb_id;
  if (!asThumb && r.size && Number(r.size) > TELEGRAM_DOWNLOAD_CAP_MB * 1024 * 1024) {
    return json({ error: `Over ${TELEGRAM_DOWNLOAD_CAP_MB} MB: Telegram bots cannot send this file back. Open it in Telegram.` }, 413);
  }

  let src: string;
  try {
    src = await fileUrl(asThumb ? r.thumb_id : r.file_id);
  } catch (e: any) {
    return json({ error: e?.message || 'Telegram could not find this file.' }, 502);
  }
  const range = req.headers.get('range');
  const up = await fetch(src, range ? { headers: { range } } : undefined);
  if (!up.ok && up.status !== 206) return json({ error: 'Telegram did not return the file.' }, 502);

  const h = new Headers();
  h.set('content-type', asThumb ? 'image/jpeg' : r.mime || up.headers.get('content-type') || 'application/octet-stream');
  for (const k of ['content-length', 'content-range', 'accept-ranges']) {
    const v = up.headers.get(k);
    if (v) h.set(k, v);
  }
  if (!h.has('accept-ranges')) h.set('accept-ranges', 'bytes');
  // private = only the visitor's own browser keeps a copy (the site is behind a login)
  h.set('cache-control', 'private, max-age=31536000, immutable');
  if (url.searchParams.get('download')) {
    const fallback = `nest-${id}.${r.kind === 'video' ? 'mp4' : 'jpg'}`;
    h.set('content-disposition', `attachment; filename="${String(r.name || fallback).replace(/[^\w.\- ]/g, '_')}"`);
  }
  return new Response(up.body, { status: up.status, headers: h });
}
