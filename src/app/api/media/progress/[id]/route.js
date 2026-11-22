import { NextResponse } from 'next/server';
import { COOKIE, readSession } from '../../../../../core/auth';
import { getProgress } from '../../../../../server/telegram';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/* How far the server has got pushing an upload into Telegram (0-100). */
export async function GET(req, { params }) {
  const me = await readSession(req.cookies.get(COOKIE)?.value);
  if (!me) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
  return NextResponse.json({ pct: getProgress(params.id) }, { headers: { 'Cache-Control': 'no-store' } });
}
