/* Internal Render worker endpoint for server-side face detection.
   Protected by WORKER_SECRET verified in constant time (timingSafeEqual). */
import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { dbConfigured } from '../../../../server/db';
import { USERS } from '../../../../core/users';
import { shouldRunWorkers } from '../../../../core/mediaPolicy.mjs';
import { scanOnePhotoByIdOnServer } from '../../../../server/faceEngineServer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function validSecret(req) {
  const expected = String(process.env.WORKER_SECRET || '').trim();
  const given = String(req.headers.get('x-worker-secret') || '').trim();
  if (!expected || !given) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(given, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function POST(req) {
  if (!validSecret(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!shouldRunWorkers(process.env.APP_ROLE)) {
    return NextResponse.json(
      { ok: false, serverAvailable: false, fallbackToBrowser: true, error: 'Worker disabled on web role' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  if (!dbConfigured()) {
    return NextResponse.json(
      { ok: false, serverAvailable: false, fallbackToBrowser: true, error: 'Database not configured' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }
  let body = {};
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Bad request.' }, { status: 400 }); }
  const userId = String(body?.userId || '').trim();
  if (!Object.hasOwn(USERS, userId)) {
    return NextResponse.json({ error: 'Invalid user.' }, { status: 400 });
  }
  const photoId = String(body?.photoId || '').trim().slice(0, 80);
  try {
    const res = await scanOnePhotoByIdOnServer(userId, photoId);
    return NextResponse.json({ ...res, source: 'server' }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    const msg = String(e?.message || e || 'Server face scan failed').slice(0, 180);
    console.warn('[worker/faces] failed:', msg);
    return NextResponse.json(
      { ok: false, serverAvailable: false, fallbackToBrowser: true, error: msg },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
