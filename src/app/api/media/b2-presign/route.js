/* Issues a short-lived Backblaze B2 presigned PUT URL so the browser uploads directly to Backblaze B2.
   Automatically selects the first Backblaze B2 account with free space (B2_*, B2_2_*, ...).
   Returns allFull=true + nextSlotPrefix when every connected account is full so the UI can prompt connecting another account. */
import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { requireApiUser } from '../../../../server/sessions';
import { b2Configured, getB2Account, getB2Accounts, presignPutUrl, selectB2Account } from '../../../../server/b2';
import { getB2UsageByAccount } from '../../../../server/cloudStatus';
import { USERS } from '../../../../core/users';
import { isAllowedUploadMime, MAX_UPLOAD_BYTES, buildSafeB2Key, safeUploadMime } from '../../../../core/mediaPolicy.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const GUEST_RATE = (g => (g.__nestB2Guest = g.__nestB2Guest || new Map()))(globalThis);
function guestOk(req, as) {
  if (process.env.GUEST_UPLOAD === 'off' || !Object.hasOwn(USERS, as)) return false;
  const ip = (req.headers.get('x-forwarded-for') || 'x').split(',')[0].trim();
  const now = Date.now();
  const rec = GUEST_RATE.get(ip);
  const cur = !rec || now - rec.t > 10 * 60 * 1000 ? { t: now, n: 0 } : rec;
  cur.n += 1;
  GUEST_RATE.set(ip, cur);
  if (GUEST_RATE.size > 2000) GUEST_RATE.delete(GUEST_RATE.keys().next().value);
  return cur.n <= 120;
}

export async function POST(req) {
  if (!b2Configured()) {
    return NextResponse.json({ enabled: false, reason: 'b2-not-configured' }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Bad request.' }, { status: 400 });
  }

  const sessionUser = await requireApiUser(req);
  const reqAs = String(body?.as || '').trim();
  const isGuest = !sessionUser;
  const isThumb = body?.scope === 'thumbs';
  const isSprite = body?.scope === 'sprites';
  const isVault = Boolean(body?.vault) && !isGuest && !reqAs && !isSprite;

  let me = sessionUser;
  if (isGuest) {
    if (!guestOk(req, reqAs)) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
    me = reqAs;
  } else if (reqAs && !isVault && !isSprite) {
    if (!Object.hasOwn(USERS, reqAs) || (reqAs !== sessionUser && !guestOk(req, reqAs))) {
      return NextResponse.json({ error: 'Not available.' }, { status: 403 });
    }
    me = reqAs;
  }

  if (isSprite && (isGuest || reqAs || !Object.hasOwn(USERS, sessionUser) || USERS[sessionUser].role !== 'admin')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const size = Number(body?.size);
  if (!Number.isFinite(size) || size <= 0 || size > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: 'File must be between 1 byte and 2 GB.' }, { status: 400 });
  }

  const kind = body?.kind === 'video' ? 'video' : 'image';
  const rawMime = String(body?.mime || '').trim().toLowerCase();
  if (rawMime && !isAllowedUploadMime(rawMime)) {
    return NextResponse.json({ error: 'Only photo and video uploads are allowed.' }, { status: 400 });
  }
  const contentType = safeUploadMime(rawMime, kind);
  const scope = isSprite ? 'sprites' : isThumb ? (isVault ? 'vault' : 'thumbs') : (isVault ? 'vault' : 'media');

  let targetAccount;
  if ((isThumb || isSprite) && body?.accountId) {
    targetAccount = getB2Account(String(body.accountId));
  } else {
    const usage = await getB2UsageByAccount().catch(() => ({}));
    const picked = selectB2Account(getB2Accounts(), usage, size);
    if (!picked.account) {
      return NextResponse.json(
        {
          enabled: false,
          allFull: true,
          nextSlotPrefix: picked.nextSlotPrefix,
          error: `All Backblaze B2 accounts are full. Connect another account using ${picked.nextSlotPrefix}* in Vercel & Render env.`,
        },
        { status: 507, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    targetAccount = picked.account;
  }

  const safePhotoId = String(body?.photoId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  const sheetIdx = Number.isInteger(Number(body?.sheetIndex)) ? Math.max(0, Math.min(11, Number(body.sheetIndex))) : 0;
  const id = (isThumb || isSprite) && safePhotoId
    ? safePhotoId
    : `u_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
  const key = buildSafeB2Key({
    scope,
    owner: me,
    id: isSprite ? `${id}_s${sheetIdx}` : isThumb ? `${id}_thumb` : id,
    name: isSprite ? `sheet_${sheetIdx}.jpg` : isThumb ? 'thumb.jpg' : String(body?.name || (kind === 'video' ? 'video.mp4' : 'photo.jpg')),
  });

  try {
    const uploadUrl = presignPutUrl({ key, contentType, expiresSec: 900, config: targetAccount });
    return NextResponse.json(
      { enabled: true, uploadUrl, key, accountId: targetAccount.id, contentType, expiresIn: 900 },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e) {
    console.error('[b2-presign] failed:', e?.message || e);
    return NextResponse.json({ error: 'Could not prepare direct upload.' }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ enabled: b2Configured(), accountsCount: getB2Accounts().length }, { headers: { 'Cache-Control': 'no-store' } });
}
