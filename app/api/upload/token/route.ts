import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { getSession } from '@/lib/auth';
import { json, need, tooMany } from '@/lib/http';
import { ALLOWED_TYPES, LIMITS } from '@/lib/limits';
import { rateLimit } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

const NO_BLOB =
  'Vercel Blob is not connected: BLOB_READ_WRITE_TOKEN is missing. In Vercel open Storage, create a Blob store (Private), connect it to this project, then redeploy.';

/** Open /api/upload/token in the browser (logged in as admin) to see why uploads are failing. */
export async function GET() {
  const a = need('admin');
  if ('error' in a) return a.error;
  if (!process.env.BLOB_READ_WRITE_TOKEN) return json({ ok: false, error: NO_BLOB }, 500);
  return json({ ok: true, message: 'Uploads are ready.' });
}

/**
 * Step 1 of an upload: the browser asks for permission to put ONE file into the temporary
 * Vercel Blob store (this skips Vercel's 4.5 MB request limit). Only the admin gets a token.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as HandleUploadBody | null;
  if (!body) return json({ error: 'Bad request.' }, 400);
  if (!process.env.BLOB_READ_WRITE_TOKEN) return json({ error: NO_BLOB }, 500);
  try {
    const result = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async () => {
        if (getSession() !== 'admin') throw new Error('Only the admin can upload. Log in with the admin password.');
        const rl = await rateLimit('uploads', LIMITS.uploadsPerHour, 3600);
        if (!rl.ok) throw new Error(`UPLOAD_LIMIT:${rl.retryAfter}`);
        return {
          allowedContentTypes: ALLOWED_TYPES,
          maximumSizeInBytes: Math.max(LIMITS.maxPhotoMB, LIMITS.maxVideoMB) * 1024 * 1024,
          addRandomSuffix: true,
        };
      },
    });
    return json(result);
  } catch (e: any) {
    const m = /^UPLOAD_LIMIT:(\d+)/.exec(e?.message || '');
    if (m) return tooMany(Number(m[1]), 'Hourly upload limit reached.');
    console.error('upload token error:', e?.message || e);
    return json({ error: e?.message || 'Upload not allowed.' }, 400);
  }
}