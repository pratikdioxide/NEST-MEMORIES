/* Admin-only CRUD API for multi-server Render worker failover registry.
   - GET allows admin session or WORKER_SECRET header; returns merged env + DB servers with health & bandwidth.
   - POST / PATCH / DELETE require authenticated admin session AND same-origin check (CSRF protection).
   - Never accepts or returns secrets (WORKER_SECRET, RENDER_API_KEY stay strictly server-side). */
import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { requireApiUser } from '../../../../server/sessions';
import { isAdmin } from '../../../../core/users';
import { dbConfigured } from '../../../../server/db';
import {
  addRenderWorker,
  deleteRenderWorker,
  updateRenderWorker,
} from '../../../../server/renderWorkers';
import { clearRenderProbeCache, probeAllRenderWorkers } from '../../../../server/renderProbe';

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

function isSameOrigin(req) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '').toLowerCase();
  if (!host) return false;
  try {
    return new URL(origin).host.toLowerCase() === host;
  } catch {
    return false;
  }
}

async function requireAdmin(req) {
  const me = await requireApiUser(req);
  if (!me || !isAdmin(me)) return null;
  return me;
}

export async function GET(req) {
  if (!hasWorkerSecret(req) && !(await requireAdmin(req))) {
    return NextResponse.json({ error: 'Unauthorized (sign in as admin)' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  const url = new URL(req.url);
  const force = url.searchParams.get('force') === '1';
  try {
    const probed = await probeAllRenderWorkers({ force, includeBandwidth: true });
    return NextResponse.json(
      {
        workers: probed.workers,
        activeId: probed.activeId,
        nextRenderEnv: probed.nextRenderEnv,
        hasRenderApiKey: probed.hasRenderApiKey,
        hasWorkerSecret: Boolean(String(process.env.WORKER_SECRET || '').trim()),
        appTransfer: probed.appTransfer,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e) {
    return NextResponse.json(
      { error: String(e?.message || 'Could not load Render servers').slice(0, 180) },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

export async function POST(req) {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: 'Invalid origin' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!(await requireAdmin(req))) {
    return NextResponse.json({ error: 'Unauthorized (sign in as admin)' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!dbConfigured()) {
    return NextResponse.json({ error: 'Database is not configured.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  let body = {};
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    const worker = await addRenderWorker({
      label: body?.label,
      url: body?.url,
      serviceId: body?.serviceId || '',
      apiKeyEnv: body?.apiKeyEnv || '',
      priority: body?.priority,
    });
    clearRenderProbeCache(worker.url);
    const probed = await probeAllRenderWorkers({ force: true, includeBandwidth: true });
    return NextResponse.json(
      { ok: true, worker, workers: probed.workers, activeId: probed.activeId, nextRenderEnv: probed.nextRenderEnv },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e) {
    return NextResponse.json(
      { error: String(e?.message || 'Could not add Render server.').slice(0, 180) },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

export async function PATCH(req) {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: 'Invalid origin' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!(await requireAdmin(req))) {
    return NextResponse.json({ error: 'Unauthorized (sign in as admin)' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!dbConfigured()) {
    return NextResponse.json({ error: 'Database is not configured.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  let body = {};
  try { body = await req.json(); } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  const id = String(body?.id || '').trim();
  if (!id) {
    return NextResponse.json({ error: 'Missing server id.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  const patch = {};
  if (body.label !== undefined) patch.label = body.label;
  if (body.url !== undefined) patch.url = body.url;
  if (body.serviceId !== undefined) patch.serviceId = body.serviceId;
  if (body.apiKeyEnv !== undefined) patch.apiKeyEnv = body.apiKeyEnv;
  if (body.enabled !== undefined) patch.enabled = body.enabled;
  if (body.priority !== undefined) patch.priority = body.priority;
  try {
    const worker = await updateRenderWorker(id, patch);
    clearRenderProbeCache();
    const probed = await probeAllRenderWorkers({ force: false, includeBandwidth: true });
    return NextResponse.json(
      { ok: true, worker, workers: probed.workers, activeId: probed.activeId, nextRenderEnv: probed.nextRenderEnv },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e) {
    return NextResponse.json(
      { error: String(e?.message || 'Could not update Render server.').slice(0, 180) },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

export async function DELETE(req) {
  if (!isSameOrigin(req)) {
    return NextResponse.json({ error: 'Invalid origin' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!(await requireAdmin(req))) {
    return NextResponse.json({ error: 'Unauthorized (sign in as admin)' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!dbConfigured()) {
    return NextResponse.json({ error: 'Database is not configured.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  const url = new URL(req.url);
  let id = String(url.searchParams.get('id') || '').trim();
  if (!id) {
    try {
      const body = await req.json();
      id = String(body?.id || '').trim();
    } catch {}
  }
  if (!id) {
    return NextResponse.json({ error: 'Missing server id.' }, { status: 400, headers: { 'Cache-Control': 'no-store' } });
  }
  try {
    await deleteRenderWorker(id);
    clearRenderProbeCache();
    const probed = await probeAllRenderWorkers({ force: false, includeBandwidth: true });
    return NextResponse.json(
      { ok: true, workers: probed.workers, activeId: probed.activeId, nextRenderEnv: probed.nextRenderEnv },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e) {
    return NextResponse.json(
      { error: String(e?.message || 'Could not remove Render server.').slice(0, 180) },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
