import { NextResponse } from 'next/server';
import { USERS } from '../../../core/users';
import { uid } from '../../../core/utils';
import { dbConfigured } from '../../../server/db';
import { applyOps } from '../../../server/library';
import { isOwnRecent } from '../../../server/telegram';
import { isSafeB2Key, shouldRunWorkers } from '../../../core/mediaPolicy.mjs';
import { isValidB2AccountId } from '../../../server/b2';
import { getAutoFaceEnabled } from '../../../server/faceSetting';
import { notifyRemoteWorker } from '../../../server/renderProbe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error, status) => NextResponse.json({ error }, { status });

/* The secret login-page upload (tap E three times = Pratik, S three times = Ashish).
   The files are already in Backblaze B2 (/api/media/b2-presign) or Telegram (/api/media/upload?as=...);
   this records them as that person's photos with no event, so they wait in that person's Lobby. */
export async function POST(req) {
  if (process.env.GUEST_UPLOAD === 'off') return fail('Not available.', 403);
  if (!dbConfigured()) return fail('The database is not set up yet (DATABASE_URL).', 503);
  let body;
  try { body = await req.json(); } catch (e) { return fail('Something went wrong. Try again.', 400); }
  const as = String(body?.as || '').trim();
  if (!Object.hasOwn(USERS, as)) return fail('Not available.', 400);

  const photos = [];
  for (const f of (Array.isArray(body.items) ? body.items : []).slice(0, 60)) {
    const tg = Number(f?.tgMsgId) || 0;
    const rawB2Key = isSafeB2Key(f?.b2Key) ? f.b2Key : null;
    const b2Key = rawB2Key && rawB2Key.startsWith(`media/${as}/`) ? rawB2Key : null;
    const rawB2ThumbKey = isSafeB2Key(f?.b2ThumbKey) ? f.b2ThumbKey : null;
    const b2ThumbKey = rawB2ThumbKey && rawB2ThumbKey.startsWith(`thumbs/${as}/`) ? rawB2ThumbKey : null;
    const validTg = Number.isFinite(tg) && tg > 0 && isOwnRecent(tg);
    if (!validTg && !b2Key) continue;
    const th = Number(f.thumbMsgId);
    const b2Account = isValidB2AccountId(f?.b2Account) ? f.b2Account : 'b2_1';
    photos.push({
      id: uid('p'), albumId: null, kind: f.kind === 'video' ? 'video' : 'image', mime: String(f.mime || '').slice(0, 100), name: String(f.name || 'file').slice(0, 300),
      size: Number(f.size) || 0, w: Number(f.w) || 1, h: Number(f.h) || 1, duration: Number.isFinite(Number(f.duration)) ? Number(f.duration) : null,
      tgMsgId: validTg ? tg : 0, thumbMsgId: Number.isFinite(th) && th > 0 && isOwnRecent(th) ? th : null,
      b2Key, b2Account, b2ThumbKey,
      takenAt: f.takenAt, caption: String(f.caption || '').slice(0, 2000), circleIds: [],
    });
  }
  if (!photos.length) return fail('Those files were not recognised. Try uploading again.', 400);
  try {
    await applyOps(as, [{ type: 'addPhotos', photos }]);
    getAutoFaceEnabled(as).then(async (on) => {
      if (!on) return;
      if (shouldRunWorkers(process.env.APP_ROLE)) {
        const { wakeFaceWorkerForNew } = await import('../../../server/faceWorker.js');
        wakeFaceWorkerForNew();
      } else {
        notifyRemoteWorker('new-media');
      }
    }).catch(() => {});
  } catch (e) {
    console.error('guest upload failed:', e.message);
    return fail('Could not save them. Try again.', 502);
  }
  return NextResponse.json({ ok: true, count: photos.length, to: as });
}
