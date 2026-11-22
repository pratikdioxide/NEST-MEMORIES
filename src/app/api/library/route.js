import { NextResponse } from 'next/server';
import { COOKIE, readSession } from '../../../core/auth';
import { dbConfigured } from '../../../server/db';
import { loadLibrary } from '../../../server/library';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req) {
  const me = await readSession(req.cookies.get(COOKIE)?.value);
  if (!me) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
  if (!dbConfigured()) return NextResponse.json({ error: 'The database is not set up yet (DATABASE_URL).' }, { status: 503 });
  try {
    return NextResponse.json(await loadLibrary(me), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('library load failed:', e.message);
    return NextResponse.json({ error: 'Could not load your library.' }, { status: 502 });
  }
}
