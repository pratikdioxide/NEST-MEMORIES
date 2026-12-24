/* Reports hybrid architecture sync status (multi-account Backblaze B2, Telegram sync queues, Dual Neon DB mirror).
   Requires either valid WORKER_SECRET header or an authenticated admin session.
   Fault-isolated: never loads heavy worker/ffmpeg/GramJS dependencies on Vercel, and never fails the whole
   status response if a single sub-check (DB, Render probe, or B2 HEAD) has an issue.
   Never exposes secret keys or connection strings to the browser. */
import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { requireApiUser } from '../../../../server/sessions';
import { isAdmin } from '../../../../core/users';
import { getAppRole, shouldRunWorkers } from '../../../../core/mediaPolicy.mjs';
import { applyBucketCors, checkB2Connection, isValidB2AccountId, probeAllB2Connections } from '../../../../server/b2';
import { getCloudOverview } from '../../../../server/cloudStatus';
import { hasRenderUrlEnv, notifyRemoteWorker, probeRenderWorker } from '../../../../server/renderProbe';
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

function requestOrigin(req) {
  const direct = String(req.headers.get('origin') || '').trim();
  if (direct) return direct;
  try {
    const ref = String(req.headers.get('referer') || '').trim();
    if (ref) return new URL(ref).origin;
  } catch {}
  try {
    return new URL(req.url).origin;
  } catch {
    return '';
  }
}

export async function GET(req) {
  const auth = await authorize(req);
  if (!auth.ok) {
    return NextResponse.json({ error: 'Unauthorized (sign in as admin)' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }

  const origin = requestOrigin(req);
  const [syncRes, renderRes, b2Res] = await Promise.allSettled([
    getCloudOverview(),
    probeRenderWorker(),
    probeAllB2Connections({ origin }),
  ]);

  const sync = syncRes.status === 'fulfilled'
    ? syncRes.value
    : {
      b2: { configured: false, accounts: [], needsMoreSpace: true, allFull: false, nextSlot: 1, nextSlotPrefix: 'B2_' },
      b2Configured: false,
      telegramConfigured: false,
      hasRenderUrl: hasRenderUrlEnv(),
      hasWorkerSecret: Boolean(String(process.env.WORKER_SECRET || '').trim()),
      hasPrimaryDb: Boolean(String(process.env.DATABASE_URL || '').trim()),
      busy: false,
      current: null,
      lastError: null,
      dbError: String(syncRes.reason?.message || syncRes.reason || 'Status read failed').slice(0, 180),
      counts: { total: 0, inB2: 0, inTelegram: 0, pendingToTelegram: 0, pendingToB2: 0, failed: 0 },
      backupDb: {},
    };

  const renderWorker = renderRes.status === 'fulfilled'
    ? renderRes.value
    : {
      configured: hasRenderUrlEnv(),
      self: false,
      online: false,
      status: 'offline',
      latencyMs: null,
      checkedAt: Date.now(),
      error: String(renderRes.reason?.message || 'Render probe failed').slice(0, 140),
    };

  const b2Checks = b2Res.status === 'fulfilled' ? b2Res.value : [];

  return NextResponse.json(
    {
      role: getAppRole(process.env.APP_ROLE),
      renderWorkerConfigured: Boolean(renderWorker?.configured),
      renderWorker,
      b2Checks,
      ...sync,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(req) {
  const auth = await authorize(req);
  if (!auth.ok) {
    return NextResponse.json({ error: 'Unauthorized (sign in as admin)' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  let body = {};
  try { body = await req.json(); } catch {}
  const origin = typeof body?.origin === 'string' && body.origin ? body.origin : requestOrigin(req);
  if (body?.action === 'mirror-db') {
    const res = await syncBackupDb();
    return NextResponse.json(res, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (body?.action === 'check-b2') {
    const reqId = typeof body?.accountId === 'string' && isValidB2AccountId(body.accountId) ? body.accountId : null;
    const checks = reqId ? [await checkB2Connection(reqId, origin)] : await probeAllB2Connections({ force: true, origin });
    return NextResponse.json({ ok: true, checks }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (body?.action === 'fix-b2-cors') {
    const reqId = typeof body?.accountId === 'string' && isValidB2AccountId(body.accountId) ? body.accountId : 'b2_1';
    const applied = await applyBucketCors(reqId, origin);
    const checks = await probeAllB2Connections({ force: true, origin });
    return NextResponse.json({ ...applied, checks }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (body?.action === 'check-render') {
    const renderWorker = await probeRenderWorker({ force: true });
    return NextResponse.json({ ok: true, renderWorker }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (body?.action === 'wake') {
    if (shouldRunWorkers(process.env.APP_ROLE)) {
      const { wakeSyncWorker } = await import('../../../../server/syncWorker');
      wakeSyncWorker();
    } else {
      notifyRemoteWorker('dashboard');
    }
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
}
