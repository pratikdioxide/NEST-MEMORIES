import { NextResponse } from 'next/server';
import { dbConfigured } from '../../../server/db';
import { applyOps } from '../../../server/library';
import { requireApiUser, unauthorizedResponse } from '../../../server/sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req) {
  const me = await requireApiUser(req);
  if (!me) return unauthorizedResponse(req);
  if (!dbConfigured()) return NextResponse.json({ error: 'The database is not set up yet (DATABASE_URL).' }, { status: 503 });
  let body;
  try { body = await req.json(); } catch (e) { return NextResponse.json({ error: 'Bad request.' }, { status: 400 }); }
  try {
    await applyOps(me, body?.ops);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error('ops failed:', e.message);
    return NextResponse.json({ error: 'Could not save that change.' }, { status: 502 });
  }
}
