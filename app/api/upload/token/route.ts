import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import { getSession } from '@/lib/auth';
import { json, tooMany } from '@/lib/http';
import { ALLOWED_TYPES, LIMITS } from '@/lib/limits';
import { rateLimit } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

/**
 * Step 1 of an upload: the browser asks for permission to put ONE file into the temporary
 * Vercel Blob store (this skips Vercel's 4.5 MB request limit). Only the admin gets a token.
 */
export async function POST(req: Request) {
  const body = (await req.json()) as HandleUploadBody;
  try {
    const result = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async () => {
        if (getSession() !== 'admin') throw new Error('Only the admin can upload.');
        const rl = await rateLimit('uploads', LIMITS.uploadsPerHour, 3600);
        if (!rl.ok) throw new Error(`UPLOAD_LIMIT:${rl.retryAfter}`);
        return {
          allowedContentTypes: ALLOWED_TYPES,
          maximumSizeInBytes: Math.max(LIMITS.maxPhotoMB, LIMITS.maxVideoMB) * 1024 * 1024,
          addRandomSuffix: true,
        };
      },
      onUploadCompleted: async () => {},
    });
    return json(result);
  } catch (e: any) {
    const m = /^UPLOAD_LIMIT:(\d+)/.exec(e?.message || '');
    if (m) return tooMany(Number(m[1]), 'Hourly upload limit reached.');
    return json({ error: e?.message || 'Upload not allowed.' }, 400);
  }
}
