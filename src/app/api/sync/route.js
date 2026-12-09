import { NextResponse } from 'next/server';
import { dbConfigured } from '../../../server/db';
import { startChannelSync, syncNow } from '../../../server/channelSync';
import { requireApiUser, unauthorizedResponse } from '../../../server/sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/* "Check Telegram now": scans the channel for photos / videos posted there directly and puts them in the lobby. */
export async function POST(req) {
  const me = await requireApiUser(req);
  if (!me) return unauthorizedResponse(req);
  if (!dbConfigured()) return NextResponse.json({ error: 'The database is not set up yet (DATABASE_URL).' }, { status: 503 });
  startChannelSync();
  const r = await syncNow();
  if (r.error) return NextResponse.json({ error: `Could not reach Telegram right now${r.message ? ` (${r.message})` : ''}.` }, { status: 502 });
  return NextResponse.json({ ok: true, added: r.added, warning: r.warning || null });
}
