import { NextResponse } from 'next/server';
import { shouldRunWorkers } from '../../../core/mediaPolicy.mjs';
import { dbConfigured } from '../../../server/db';
import { wakeRemoteWorker } from '../../../server/renderProbe';
import { requireApiUser, unauthorizedResponse } from '../../../server/sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/* "Check Telegram now": scans the channel for photos / videos posted there directly and puts them in the lobby.
   On Vercel (APP_ROLE=web), forwards the scan to Render Worker so GramJS stays off serverless and B2 backup runs right away. */
export async function POST(req) {
  const me = await requireApiUser(req);
  if (!me) return unauthorizedResponse(req);
  if (!dbConfigured()) return NextResponse.json({ error: 'The database is not set up yet (DATABASE_URL).' }, { status: 503 });

  if (!shouldRunWorkers(process.env.APP_ROLE)) {
    const woken = await wakeRemoteWorker({ reason: 'channel-sync', syncChannel: true, timeoutMs: 25000 });
    if (!woken.ok) {
      return NextResponse.json({ error: woken.error || 'Could not reach Render Worker to check Telegram.' }, { status: 502 });
    }
    const r = woken.data?.sync || {};
    if (r.error) return NextResponse.json({ error: `Could not reach Telegram right now${r.message ? ` (${r.message})` : ''}.` }, { status: 502 });
    return NextResponse.json({ ok: true, added: Number(r.added) || 0, warning: r.warning || null, running: Boolean(r.running) });
  }

  const { startChannelSync, syncNow } = await import('../../../server/channelSync');
  startChannelSync();
  const r = await syncNow();
  if (r.error) return NextResponse.json({ error: `Could not reach Telegram right now${r.message ? ` (${r.message})` : ''}.` }, { status: 502 });
  return NextResponse.json({ ok: true, added: r.added, warning: r.warning || null });
}
