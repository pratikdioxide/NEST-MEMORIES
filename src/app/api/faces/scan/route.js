/* Authenticated endpoint for server-side face scanning with multi-server Render failover.
   - Worker/all-in-one server: runs face detection directly in Node (WASM/CPU).
   - Web-only role (Vercel): tries enabled Render servers in priority order via /api/worker/faces.
   - Only returns fallbackToBrowser: true when ALL servers fail, are offline, or none are configured. */
import { NextResponse } from 'next/server';
import { dbConfigured } from '../../../../server/db';
import { requireApiUser, unauthorizedResponse } from '../../../../server/sessions';
import { shouldRunWorkers } from '../../../../core/mediaPolicy.mjs';
import { callRemoteWorkerFaces } from '../../../../server/renderProbe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req) {
  const me = await requireApiUser(req);
  if (!me) return unauthorizedResponse(req);
  if (!dbConfigured()) {
    return NextResponse.json(
      { ok: false, serverAvailable: false, fallbackToBrowser: true, error: 'Database not configured.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  let body = {};
  try { body = await req.json(); } catch {}
  const photoId = String(body?.photoId || '').trim().slice(0, 80);

  if (shouldRunWorkers(process.env.APP_ROLE)) {
    try {
      const { scanOnePhotoByIdOnServer } = await import('../../../../server/faceEngineServer.js');
      const res = await scanOnePhotoByIdOnServer(me, photoId);
      if (res?.ok) {
        return NextResponse.json({ ...res, source: 'server', workerLabel: 'Local server' }, { headers: { 'Cache-Control': 'no-store' } });
      }
      if (res?.skipped) {
        // Photo has no readable image on server yet; let browser try or skip cleanly
        return NextResponse.json(
          { ok: false, skipped: true, serverAvailable: true, fallbackToBrowser: true, reason: res.reason || 'no-readable-image' },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }
      return NextResponse.json(
        { ok: false, serverAvailable: false, fallbackToBrowser: true, error: 'Server scan returned incomplete result.' },
        { status: 502, headers: { 'Cache-Control': 'no-store' } }
      );
    } catch (e) {
      const msg = String(e?.message || e || 'Server face engine failed').slice(0, 180);
      console.warn('[api/faces/scan] local engine failed:', msg);
      return NextResponse.json(
        { ok: false, serverAvailable: false, fallbackToBrowser: true, error: msg },
        { status: 200, headers: { 'Cache-Control': 'no-store' } }
      );
    }
  }

  // Web-only role: forward to enabled Render worker servers with automatic failover
  const remote = await callRemoteWorkerFaces({ userId: me, photoId, timeoutMs: 20000 });
  if (remote?.ok) {
    return NextResponse.json(
      { ...remote.data, ok: true, source: 'server', workerLabel: remote.usedWorkerLabel || 'Render worker', failover: Boolean(remote.failover) },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }
  return NextResponse.json(
    {
      ok: false,
      serverAvailable: false,
      fallbackToBrowser: true,
      error: remote?.error || 'No Render server available.',
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}
