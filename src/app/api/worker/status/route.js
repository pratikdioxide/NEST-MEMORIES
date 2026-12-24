/* Reports hybrid architecture sync status (multi-account Backblaze B2, Telegram sync queues, Dual Neon DB mirror).
   Requires either valid WORKER_SECRET header or an authenticated admin session.
   Never exposes secret keys or connection strings to the browser. */
import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { requireApiUser } from '../../../../server/sessions';
import { isAdmin } from '../../../../core/users';
import { getAppRole, shouldRunWorkers } from '../../../../core/mediaPolicy.mjs';
import { probeAllB2Connections } from '../../../../server/b2';
import { notifyRemoteWorker, probeRenderWorker, syncWorkerStatus, wakeSyncWorker } from '../../../../server/syncWorker';
import { syncBackupDb } from '../../../../server/dbBackup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function hasWorkerSecret(req) {
  const expected = String(process.env.WORKER_SECRET || '').trim();
  const given = String(req.headers.get('x-worker-secret') || '').trim();
  if (!expected || !given) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(given, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function authorize(req) {
  if (hasWorkerSecret(req)) return { ok: true, by: 'secret' };
  const me = await requireApiUser(req);
  if (me && isAdmin(me)) return { ok: true, by: me };
  return { ok: false };
}

export async function GET(req) {
  const auth = await authorize(req);
  if (!auth.ok) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  try {
    const [sync, renderWorker, b2Checks] = await Promise.all([
      syncWorkerStatus(),
      probeRenderWorker(),
      probeAllB2Connections(),
    ]);
    return NextResponse.json(
      {
        role: getAppRole(process.env.APP_ROLE),
        renderWorkerConfigured: renderWorker.configured,
        renderWorker,
        b2Checks,
        ...sync,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e) {
    console.error('[worker/status] failed:', e?.message || e);
    return NextResponse.json({ error: 'Could not read sync status.' }, { status: 500 });
  }
}

export async function POST(req) {
  const auth = await authorize(req);
  if (!auth.ok) return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  let body = {};
  try { body = await req.json(); } catch {}
  if (body?.action === 'mirror-db') {
    const res = await syncBackupDb();
    return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (body?.action === 'check-b2') {
    const checks = await probeAllB2Connections({ force: true });
    return NextResponse.json({ ok: true, checks }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (body?.action === 'check-render') {
    const renderWorker = await probeRenderWorker({ force: true });
    return NextResponse.json({ ok: true, renderWorker }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (body?.action === 'wake') {
    if (shouldRunWorkers(process.env.APP_ROLE)) wakeSyncWorker();
    else notifyRemoteWorker('dashboard');
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
}
