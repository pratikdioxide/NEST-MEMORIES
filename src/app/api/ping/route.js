import { NextResponse } from 'next/server';
import { shouldRunWorkers } from '../../../core/mediaPolicy.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/* Public. Point UptimeRobot at  https://YOUR-APP.onrender.com/api/ping  (HTTP(s) monitor, every 5 minutes).
   It never touches the database, so Neon can still go to sleep between visits. */
async function warmWorker() {
  if (!shouldRunWorkers(process.env.APP_ROLE)) return null;
  const [{ boot, telegramStatus }, { startChannelSync }] = await Promise.all([
    import('../../../server/telegram'),
    import('../../../server/channelSync'),
  ]);
  boot(); // no-op after the first call; also warms the Telegram connection after a restart
  startChannelSync();
  return telegramStatus();
}

export async function GET() {
  const telegram = await warmWorker();
  return NextResponse.json({ ok: true, app: 'nest', ...(telegram ? { telegram } : { role: 'web' }), ts: Date.now() }, { headers: { 'Cache-Control': 'no-store' } });
}
export async function HEAD() {
  await warmWorker();
  return new Response(null, { status: 200, headers: { 'Cache-Control': 'no-store' } });
}
