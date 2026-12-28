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
import { fetchRemoteWorkerLiveState, hasRenderUrlEnv, probeAllRenderWorkers, wakeRemoteWorker } from '../../../../server/renderProbe';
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

  const reqUrl = new URL(req.url);
  const localOnly = reqUrl.searchParams.get('local') === '1';

  if (localOnly) {
    const sync = await getCloudOverview().catch(() => ({ busy: false, current: null, workerJobs: null, previews: null, lastError: null }));
    return NextResponse.json(
      {
        role: getAppRole(process.env.APP_ROLE),
        busy: Boolean(sync.busy),
        current: sync.current || null,
        workerJobs: sync.workerJobs || null,
        previews: sync.previews || null,
        lastError: sync.lastError || null,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const origin = requestOrigin(req);
  const [syncRes, renderRes, b2Res] = await Promise.allSettled([
    getCloudOverview(),
    probeAllRenderWorkers({ force: false, includeBandwidth: true }),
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
      workerJobs: { sync: null, thumb: null, sprite: null },
      previews: { b2Total: 0, b2Done: 0, b2Waiting: 0, needsThumb: 0, needsSprites: 0 },
      lastError: null,
      dbError: String(syncRes.reason?.message || syncRes.reason || 'Status read failed').slice(0, 180),
      counts: { total: 0, inB2: 0, inTelegram: 0, pendingToTelegram: 0, pendingToB2: 0, failed: 0 },
      backupDb: {},
    };

  const renderAll = renderRes.status === 'fulfilled'
    ? renderRes.value
    : {
      configured: hasRenderUrlEnv(),
      self: false,
      online: false,
      activeId: null,
      activeWorker: null,
      workers: [],
      hasRenderApiKey: Boolean(String(process.env.RENDER_API_KEY || '').trim()),
      appTransfer: { totalIn: 0, totalOut: 0, byUrl: {} },
    };

  const enabledWorkers = Array.isArray(renderAll.workers) ? renderAll.workers.filter((w) => w.enabled) : [];
  const onlineCount = enabledWorkers.filter((w) => w.online).length;
  const primaryRw = renderAll.activeWorker || enabledWorkers[0] || renderAll.workers?.[0] || null;

  // On web tier, pull live in-memory job progress (thumb/sprite/sync) from the active Render worker
  let liveSync = sync;
  if (!shouldRunWorkers(process.env.APP_ROLE) && renderAll.online && renderAll.activeWorker?.url) {
    const remote = await fetchRemoteWorkerLiveState(renderAll.activeWorker);
    if (remote) {
      liveSync = {
        ...sync,
        busy: remote.busy || sync.busy,
        current: remote.current || sync.current,
        workerJobs: remote.workerJobs || sync.workerJobs,
        lastError: remote.lastError || sync.lastError,
      };
    }
  }

  const renderWorker = renderAll.configured
    ? {
      configured: true,
      self: Boolean(renderAll.self),
      online: Boolean(renderAll.online),
      status: renderAll.online ? 'online' : 'offline',
      targetHost: primaryRw?.targetHost || '',
      httpStatus: primaryRw?.httpStatus,
      latencyMs: primaryRw?.latencyMs ?? null,
      checkedAt: primaryRw?.checkedAt || Date.now(),
      error: renderAll.online ? null : (primaryRw?.error || (renderRes.status === 'rejected' ? String(renderRes.reason?.message || 'Render probe failed').slice(0, 140) : 'All Render servers are offline')),
      activeId: renderAll.activeId,
      activeLabel: renderAll.activeWorker?.label || null,
      serverCount: enabledWorkers.length,
      onlineCount,
    }
    : {
      configured: false,
      self: false,
      online: false,
      status: 'not-configured',
      latencyMs: null,
      checkedAt: Date.now(),
      error: null,
      activeId: null,
      serverCount: 0,
      onlineCount: 0,
    };

  const b2Checks = b2Res.status === 'fulfilled' ? b2Res.value : [];

  return NextResponse.json(
    {
      role: getAppRole(process.env.APP_ROLE),
      renderWorkerConfigured: Boolean(renderWorker?.configured),
      renderWorker,
      renderWorkers: renderAll.workers || [],
      nextRenderEnv: renderAll.nextRenderEnv || null,
      activeRenderId: renderAll.activeId || null,
      hasRenderApiKey: Boolean(renderAll.hasRenderApiKey),
      appTransfer: renderAll.appTransfer || { totalIn: 0, totalOut: 0, byUrl: {} },
      b2Checks,
      ...liveSync,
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
    const renderAll = await probeAllRenderWorkers({ force: true, includeBandwidth: true });
    const enabled = (renderAll.workers || []).filter((w) => w.enabled);
    const primary = renderAll.activeWorker || enabled[0] || null;
    const renderWorker = renderAll.configured
      ? {
        configured: true,
        self: Boolean(renderAll.self),
        online: Boolean(renderAll.online),
        status: renderAll.online ? 'online' : 'offline',
        targetHost: primary?.targetHost || '',
        httpStatus: primary?.httpStatus,
        latencyMs: primary?.latencyMs ?? null,
        checkedAt: primary?.checkedAt || Date.now(),
        error: renderAll.online ? null : (primary?.error || 'All Render servers are offline'),
        activeId: renderAll.activeId,
        activeLabel: renderAll.activeWorker?.label || null,
        serverCount: enabled.length,
        onlineCount: enabled.filter((w) => w.online).length,
      }
      : { configured: false, self: false, online: false, status: 'not-configured', latencyMs: null, checkedAt: Date.now(), error: null };
    return NextResponse.json(
      { ok: true, renderWorker, renderWorkers: renderAll.workers || [], nextRenderEnv: renderAll.nextRenderEnv || null, activeRenderId: renderAll.activeId || null, hasRenderApiKey: Boolean(renderAll.hasRenderApiKey) },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }
  if (body?.action === 'wake') {
    if (shouldRunWorkers(process.env.APP_ROLE)) {
      const { wakeSyncWorker } = await import('../../../../server/syncWorker');
      wakeSyncWorker();
      return NextResponse.json({ ok: true, usedWorkerLabel: 'Local worker' }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const wakeRes = await wakeRemoteWorker({ reason: 'dashboard', syncChannel: true, timeoutMs: 12000 });
    return NextResponse.json(wakeRes, { status: wakeRes.ok ? 200 : 502, headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
}
