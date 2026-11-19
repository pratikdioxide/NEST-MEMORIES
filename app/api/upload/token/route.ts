import { handleUpload, handleUploadPresigned, type HandleUploadBody, type HandleUploadPresignedBody } from '@vercel/blob/client';
import { issueSignedToken } from '@vercel/blob';
import { getSession } from '@/lib/auth';
import { blobMode, blobOptions, blobWebhookKey, NO_BLOB } from '@/lib/blob';
import { json, need, tooMany } from '@/lib/http';
import { ALLOWED_TYPES, LIMITS } from '@/lib/limits';
import { rateLimit } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

const MAX_BYTES = Math.max(LIMITS.maxPhotoMB, LIMITS.maxVideoMB) * 1024 * 1024;

/** Open /api/upload/token in the browser (logged in as admin) to see if uploads are ready. */
export async function GET() {
  const a = need('admin');
  if ('error' in a) return a.error;
  const mode = blobMode();
  if (!mode) return json({ ok: false, error: NO_BLOB }, 500);
  return json({ ok: true, mode, message: 'Uploads are ready.' });
}

async function allowUpload() {
  if (getSession() !== 'admin') throw new Error('Only the admin can upload. Log in with the admin password.');
  const rl = await rateLimit('uploads', LIMITS.uploadsPerHour, 3600);
  if (!rl.ok) throw new Error(`UPLOAD_LIMIT:${rl.retryAfter}`);
}

/**
 * Step 1 of an upload: the browser asks for permission to put ONE file into the temporary
 * Vercel Blob store (this skips Vercel's 4.5 MB request limit). Only the admin gets permission.
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as (HandleUploadBody | HandleUploadPresignedBody) | null;
  if (!body) return json({ error: 'Bad request.' }, 400);
  const mode = blobMode();
  if (!mode) return json({ error: NO_BLOB }, 500);

  try {
    if (mode === 'token') {
      const result = await handleUpload({
        body: body as HandleUploadBody,
        request: req,
        onBeforeGenerateToken: async () => {
          await allowUpload();
          return { allowedContentTypes: ALLOWED_TYPES, maximumSizeInBytes: MAX_BYTES, addRandomSuffix: true };
        },
      });
      return json(result);
    }

    const result = await handleUploadPresigned({
      body: body as HandleUploadPresignedBody,
      request: req,
      webhookPublicKey: blobWebhookKey() || 'unused',
      getSignedToken: async (pathname) => {
        await allowUpload();
        const token = await issueSignedToken({
          ...blobOptions(),
          pathname,
          operations: ['put'],
          allowedContentTypes: ALLOWED_TYPES,
          maximumSizeInBytes: MAX_BYTES,
        });
        return { token, urlOptions: { allowedContentTypes: ALLOWED_TYPES, maximumSizeInBytes: MAX_BYTES } };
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
