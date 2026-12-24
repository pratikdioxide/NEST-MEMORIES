/* Streams a single photo, video, or thumbnail from Telegram with chunked Range support,
   ETag revalidation, HEAD metadata support, and bounded server chunk caching.
   Strictly enforces session auth and Private Vault isolation (owner + active vault cookie). */
import { COOKIE } from '../../../../core/auth';
import { shouldRunWorkers } from '../../../../core/mediaPolicy.mjs';
import { parseMediaRange, videoWindowBytes } from '../../../../core/videoRange.mjs';
import { dbConfigured } from '../../../../server/db';
import { b2Configured, mediaReadUrl } from '../../../../server/b2';
import { photoAccess } from '../../../../server/library';
import { cleanName } from '../../../../server/zip';
import { unauthorizedResponse, verifyServerSession } from '../../../../server/sessions';
import { VAULT_COOKIE, verifyVaultToken } from '../../../../server/vault';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

async function resolveMedia(req, params) {
  const auth = await verifyServerSession(req.cookies.get(COOKIE)?.value);
  if (!auth) return { error: unauthorizedResponse(req) };
  if (!dbConfigured()) return { error: new Response('Database not configured', { status: 503 }) };

  const id = String(params?.id || '').slice(0, 80);
  if (!id) return { error: new Response('Not found', { status: 404 }) };

  const vaultUnlocked = Boolean(verifyVaultToken(req.cookies.get(VAULT_COOKIE)?.value, auth.userId, auth.sid));
  let row;
  try {
    row = await photoAccess(auth.userId, id, { vaultUnlocked });
  } catch (e) {
    console.error('[media] lookup failed:', e?.message || e);
    return { error: new Response('Lookup failed', { status: 502 }) };
  }

  if (!row) return { error: new Response('Not found', { status: 404 }) };
  if (row === 'denied') return { error: new Response('Forbidden', { status: 403, headers: { 'Cache-Control': 'no-store' } }) };

  const url = new URL(req.url);
  const wantThumb = url.searchParams.get('thumb') === '1';
  const wantDownload = url.searchParams.get('download') === '1';
  const useThumb = wantThumb && (Boolean(row.b2_thumb_key) || Number(row.thumb_msg_id) > 0);
  const isVaulted = Boolean(row.vault_owner);

  // Zero-bandwidth fast path: redirect directly to Cloudflare CDN (non-vaulted) or short-lived signed Backblaze B2 URL.
  // Also serves media seamlessly when Render is offline/suspended!
  const b2Key = useThumb
    ? (row.b2_thumb_key || (row.kind === 'image' ? row.b2_key : null))
    : row.b2_key;
  const forceProxy = url.searchParams.get('proxy') === '1';
  if (!forceProxy && b2Key && b2Configured()) {
    const safe = wantDownload ? cleanName(row.name, `${row.kind === 'video' ? 'video' : 'photo'}-${row.id}`) : '';
    const { url: targetUrl, viaCdn } = mediaReadUrl({
      key: b2Key,
      accountId: row.b2_account || 'b2_1',
      isVaulted,
      wantDownload,
      filename: safe,
      contentType: useThumb && row.b2_thumb_key ? 'image/jpeg' : (row.mime || ''),
    });
    const reqV = url.searchParams.get('v') || '';
    const rowV = row.edited_v ? String(row.edited_v) : '';
    const cc = isVaulted
      ? 'no-store, private'
      : viaCdn && ((reqV && rowV && reqV === rowV) || (!reqV && !rowV))
        ? 'private, max-age=3600'
        : 'private, max-age=300';
    return {
      redirect: new Response(null, {
        status: 302,
        headers: {
          Location: targetUrl,
          'Cache-Control': cc,
          'X-Content-Type-Options': 'nosniff',
          ...(isVaulted ? { 'X-Nest-Vault': '1' } : {}),
        },
      }),
    };
  }

  // On Vercel (APP_ROLE=web), keep Telegram streaming OFF so serverless functions never load GramJS or stream media.
  if (!shouldRunWorkers(process.env.APP_ROLE)) {
    return {
      error: new Response('Archived in Telegram — waiting for Render Worker sync to Backblaze B2.', {
        status: 503,
        headers: {
          'Cache-Control': 'no-store',
          'X-Nest-Media-State': 'tg-archived',
          ...(isVaulted ? { 'X-Nest-Vault': '1' } : {}),
        },
      }),
    };
  }

  const msgId = useThumb ? Number(row.thumb_msg_id) : Number(row.tg_msg_id);
  if (!msgId) return { error: new Response('Not found', { status: 404 }) };

  const { getDocInfo, streamRange, telegramConfigured } = await import('../../../../server/telegram');
  if (!telegramConfigured()) {
    return {
      error: new Response('Media storage is not configured yet.', {
        status: 503,
        headers: {
          'Cache-Control': 'no-store',
          ...(isVaulted ? { 'X-Nest-Vault': '1' } : {}),
        },
      }),
    };
  }

  let info;
  try {
    info = await getDocInfo(msgId);
  } catch (e) {
    console.error('[media] telegram doc lookup failed:', e?.message || e);
    return { error: new Response('Media unavailable', { status: 502, headers: { 'Cache-Control': 'no-store' } }) };
  }
  if (!info || !info.size) return { error: new Response('Not found', { status: 404 }) };

  const total = Number(info.size);
  const contentType = useThumb ? 'image/jpeg' : (row.mime || info.mime || 'application/octet-stream');
  const etag = `"nest-${row.id}-${msgId}-${total}"`;
  const reqV = url.searchParams.get('v') || '';
  const rowV = row.edited_v ? String(row.edited_v) : '';
  const cacheControl = isVaulted
    ? 'no-store, private'
    : (reqV && rowV && reqV === rowV) || (!reqV && !rowV)
      ? 'private, max-age=31536000, immutable'
      : 'private, no-cache';
  return { row, msgId, total, contentType, etag, useThumb, wantDownload, isVaulted, cacheControl, streamRange };
}

export async function HEAD(req, { params }) {
  const ctx = await resolveMedia(req, params);
  if (ctx.redirect) return ctx.redirect;
  if (ctx.error) return ctx.error;

  const { total, contentType, etag, isVaulted, cacheControl } = ctx;
  const headers = {
    'Content-Type': contentType,
    'Content-Length': String(total),
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': cacheControl,
    ...(isVaulted ? { 'X-Nest-Vault': '1' } : { ETag: etag }),
  };
  return new Response(null, { status: 200, headers });
}

export async function GET(req, { params }) {
  const ctx = await resolveMedia(req, params);
  if (ctx.redirect) return ctx.redirect;
  if (ctx.error) return ctx.error;

  const { row, msgId, total, contentType, etag, useThumb, wantDownload, isVaulted, cacheControl, streamRange } = ctx;
  const rangeHeader = req.headers.get('range');

  if (!isVaulted && !rangeHeader && !wantDownload) {
    const inm = req.headers.get('if-none-match');
    if (inm && inm.trim() === etag) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control': cacheControl,
          'Accept-Ranges': 'bytes',
        },
      });
    }
  }

  const isVideo = row.kind === 'video' && !useThumb;
  const range = parseMediaRange(rangeHeader, total, { isVideo, download: wantDownload, maxBytes: isVideo ? videoWindowBytes(total, row.duration) : undefined });
  if (range?.invalid) {
    return new Response('Range Not Satisfiable', {
      status: 416,
      headers: { 'Content-Range': `bytes */${total}` },
    });
  }

  const start = range ? range.start : 0;
  const end = range ? range.end : total - 1;
  const length = end - start + 1;

  globalThis.__nestLastStream = Date.now(); // tells the sprite worker somebody is watching
  let cancelled = false;
  const it = streamRange(msgId, start, end, { cacheable: !isVaulted })[Symbol.asyncIterator]();
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await it.next();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (e) {
        // the browser cancelled (seek / scrub / next video) while we were still sending: normal, nothing to log
        if (cancelled || /controller is already closed|invalid state/i.test(String(e?.message || e))) return;
        console.error('[media] stream error:', e?.message || e);
        try { controller.error(e); } catch (_) {}
      }
    },
    cancel() {
      cancelled = true;
      it.return?.();
    },
  });

  const headers = {
    'Content-Type': contentType,
    'Content-Length': String(length),
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': cacheControl,
  };
  if (isVaulted) headers['X-Nest-Vault'] = '1';
  else headers.ETag = etag;
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
  if (wantDownload) {
    const safe = cleanName(row.name, `${row.kind === 'video' ? 'video' : 'photo'}-${row.id}`);
    headers['Content-Disposition'] = `attachment; filename="nest-media"; filename*=UTF-8''${encodeURIComponent(safe)}`;
  }

  return new Response(body, { status: range ? 206 : 200, headers });
}
