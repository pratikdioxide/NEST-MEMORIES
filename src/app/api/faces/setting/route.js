import { NextResponse } from 'next/server';
import { dbConfigured } from '../../../../server/db';
import { requireApiUser, unauthorizedResponse } from '../../../../server/sessions';
import { getAutoFaceEnabled, setAutoFaceEnabled } from '../../../../server/faceSetting';
import { getServerFaceEngineInfo } from '../../../../server/faceEngineServer';
import { shouldRunWorkers } from '../../../../core/mediaPolicy.mjs';
import { notifyRemoteWorker } from '../../../../server/renderProbe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req) {
  const me = await requireApiUser(req);
  if (!me) return unauthorizedResponse(req);
  if (!dbConfigured()) {
    return NextResponse.json({ enabled: true, engine: getServerFaceEngineInfo(), dbReady: false }, { headers: { 'Cache-Control': 'no-store' } });
  }
  const enabled = await getAutoFaceEnabled(me);
  return NextResponse.json(
    { enabled, engine: getServerFaceEngineInfo(), dbReady: true },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(req) {
  const me = await requireApiUser(req);
  if (!me) return unauthorizedResponse(req);
  if (!dbConfigured()) {
    return NextResponse.json({ error: 'The database is not set up yet (DATABASE_URL).' }, { status: 503 });
  }
  let body = {};
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Bad request.' }, { status: 400 }); }
  if (typeof body?.enabled !== 'boolean') {
    return NextResponse.json({ error: 'Missing enabled flag.' }, { status: 400 });
  }
  try {
    const enabled = await setAutoFaceEnabled(me, body.enabled);
    if (enabled) {
      if (shouldRunWorkers(process.env.APP_ROLE)) {
        const { wakeFaceWorkerForNew } = await import('../../../../server/faceWorker.js');
        wakeFaceWorkerForNew();
      } else {
        notifyRemoteWorker('face-auto-on');
      }
    }
    return NextResponse.json({ ok: true, enabled }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('faces setting save failed:', e?.message || e);
    return NextResponse.json({ error: 'Could not save face detection setting.' }, { status: 502 });
  }
}
