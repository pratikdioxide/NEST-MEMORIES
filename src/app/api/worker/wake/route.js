/* Internal wake endpoint called by Vercel after a direct B2 upload or /api/ops write.
   Protected by WORKER_SECRET verified in constant time (timingSafeEqual). */
import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { shouldRunWorkers } from '../../../../core/mediaPolicy.mjs';
import { startChannelSync, syncNow } from '../../../../server/channelSync';
import { startSyncWorker, wakeSyncWorker } from '../../../../server/syncWorker';
import { wakeSpriteWorkerForNew } from '../../../../server/spriteWorker';
import { wakeThumbWorkerForNew } from '../../../../server/thumbWorker';
import { wakeFaceWorkerForNew } from '../../../../server/faceWorker';
import { scheduleBackupMirror } from '../../../../server/dbBackup';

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
    return NextResponse.json({ ok: true, woken: false, role: 'web' }, { headers: { 'Cache-Control': 'no-store' } });
  }
  let body = {};
  try { body = await req.json(); } catch {}

  startChannelSync();
  startSyncWorker();
  let sync = null;
  if (body?.syncChannel) {
    const job = syncNow().finally(() => wakeSyncWorker());
    let timer;
    sync = await Promise.race([
      job,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({ added: 0, running: true }), 18000);
        timer.unref?.();
      }),
    ]).finally(() => clearTimeout(timer));
  } else {
    syncNow().finally(() => wakeSyncWorker());
  }

  wakeSyncWorker();
  wakeThumbWorkerForNew();
  wakeSpriteWorkerForNew();
  wakeFaceWorkerForNew();
  scheduleBackupMirror();
  return NextResponse.json({ ok: true, woken: true, ...(sync ? { sync } : {}) }, { headers: { 'Cache-Control': 'no-store' } });
}
