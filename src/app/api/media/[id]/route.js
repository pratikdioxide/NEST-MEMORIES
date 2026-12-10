/* Streams a single photo, video, or thumbnail from Telegram with Range support.
   Strictly enforces session auth and Private Vault isolation (owner + active vault cookie). */
import { COOKIE } from '../../../../core/auth';
import { dbConfigured } from '../../../../server/db';
import { photoAccess } from '../../../../server/library';
import { getDocInfo, streamRange, telegramConfigured } from '../../../../server/telegram';
import { cleanName } from '../../../../server/zip';
import { unauthorizedResponse, verifyServerSession } from '../../../../server/sessions';
import { VAULT_COOKIE, verifyVaultToken } from '../../../../server/vault';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 3600;

function parseRange(header, total) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!m) return { invalid: true };
  let start = m[1] === '' ? null : parseInt(m[1], 10);
  let end = m[2] === '' ? null : parseInt(m[2], 10);
  if (start === null && end === null) return { invalid: true };
  if (start === null) {
    const suffix = Math.min(total, end);
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    if (end === null || end >= total) end = total - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || end >= total) {
    return { invalid: true };
  }
  return { start, end };
}

export async function GET(req, { params }) {
  const auth = await verifyServerSession(req.cookies.get(COOKIE)?.value);
  if (!auth) return unauthorizedResponse(req);
  if (!dbConfigured()) return new Response('Database not configured', { status: 503 });

  const id = String(params?.id || '').slice(0, 80);
  if (!id) return new Response('Not found', { status: 404 });

  const vaultUnlocked = Boolean(verifyVaultToken(req.cookies.get(VAULT_COOKIE)?.value, auth.userId, auth.sid));
  let row;
  try {
    row = await photoAccess(auth.userId, id, { vaultUnlocked });
  } catch (e) {
    console.error('[media] lookup failed:', e?.message || e);
    return new Response('Lookup failed', { status: 502 });
  }

  if (!row) return new Response('Not found', { status: 404 });
  if (row === 'denied') return new Response('Forbidden', { status: 403, headers: { 'Cache-Control': 'no-store' } });

  const url = new URL(req.url);
  const wantThumb = url.searchParams.get('thumb') === '1';
  const wantDownload = url.searchParams.get('download') === '1';
  const isVaulted = Boolean(row.vault_owner);

  const useThumb = wantThumb && Number(row.thumb_msg_id) > 0;
  const msgId = useThumb ? Number(row.thumb_msg_id) : Number(row.tg_msg_id);
  if (!msgId) return new Response('Not found', { status: 404 });

  if (!telegramConfigured()) {
    return new Response('Media storage is not configured yet.', {
      status: 503,
      headers: {
        'Cache-Control': 'no-store',
        ...(isVaulted ? { 'X-Nest-Vault': '1' } : {}),
      },
    });
  }

  let info;
  try {
    info = await getDocInfo(msgId);
  } catch (e) {
    console.error('[media] telegram doc lookup failed:', e?.message || e);
    return new Response('Media unavailable', { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!info || !info.size) return new Response('Not found', { status: 404 });

  const total = Number(info.size);
  const rangeHeader = req.headers.get('range');
  const range = parseRange(rangeHeader, total);
  if (range?.invalid) {
    return new Response('Range Not Satisfiable', {
      status: 416,
      headers: { 'Content-Range': `bytes */${total}` },
    });
  }

  const start = range ? range.start : 0;
  const end = range ? range.end : total - 1;
  const length = end - start + 1;

  const contentType = useThumb ? 'image/jpeg' : (row.mime || info.mime || 'application/octet-stream');
  const it = streamRange(msgId, start, end)[Symbol.asyncIterator]();
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await it.next();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (e) {
        console.error('[media] stream error:', e?.message || e);
        controller.error(e);
      }
    },
    cancel() {
      it.return?.();
    },
  });

  const headers = {
    'Content-Type': contentType,
    'Content-Length': String(length),
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': isVaulted ? 'no-store, private' : 'private, max-age=31536000, immutable',
  };
  if (isVaulted) headers['X-Nest-Vault'] = '1';
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
  if (wantDownload) {
    const safe = cleanName(row.name, `${row.kind === 'video' ? 'video' : 'photo'}-${row.id}`);
    headers['Content-Disposition'] = `attachment; filename="nest-media"; filename*=UTF-8''${encodeURIComponent(safe)}`;
  }

  return new Response(body, { status: range ? 206 : 200, headers });
}
