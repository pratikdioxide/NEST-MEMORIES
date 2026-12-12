import { NextResponse } from 'next/server';
import { dbConfigured } from '../../../server/db';
import { requireApiUser, unauthorizedResponse } from '../../../server/sessions';
import { retryThumbOne, retryThumbsFailed, setThumbJobState, thumbStatus } from '../../../server/thumbWorker';
import { USERS } from '../../../core/users';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isSameOrigin(req) {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '').toLowerCase();
  if (!host) return false;
  try { return new URL(origin).host.toLowerCase() === host; } catch { return false; }
}

/* Settings -> Storage -> "Make all video thumbnails". Admin only (thumbnails are shared by everyone). */
async function guard(req) {
  const me = await requireApiUser(req);
  if (!me) return { res: unauthorizedResponse(req) };
  if (USERS[me]?.role !== 'admin') return { res: NextResponse.json({ error: 'Only the admin can do this.' }, { status: 403 }) };
  if (!dbConfigured()) return { res: NextResponse.json({ error: 'The database is not set up yet (DATABASE_URL).' }, { status: 503 }) };
  return {};
}

export async function GET(req) {
  const g = await guard(req);
  if (g.res) return g.res;
  try {
    return NextResponse.json(await thumbStatus(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[thumbs] status failed:', e?.message || e);
    return NextResponse.json({ error: 'Could not read the status.' }, { status: 502 });
  }
}

/* body: { action: 'start' | 'pause' | 'stop' | 'retry' | 'retryOne', id? } */
export async function POST(req) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: 'Invalid origin.' }, { status: 403 });
  const g = await guard(req);
  if (g.res) return g.res;
  let body;
  try { body = await req.json(); } catch (e) { return NextResponse.json({ error: 'Bad request.' }, { status: 400 }); }
  try {
    const a = body?.action;
    if (a === 'start') await setThumbJobState('run');
    else if (a === 'pause') await setThumbJobState('pause');
    else if (a === 'stop') await setThumbJobState('stop');
    else if (a === 'retry') { await retryThumbsFailed(); await setThumbJobState('run'); }
    else if (a === 'retryOne' && typeof body.id === 'string') { await retryThumbOne(body.id); await setThumbJobState('run'); }
    else return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
    return NextResponse.json(await thumbStatus(), { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[thumbs] action failed:', e?.message || e);
    return NextResponse.json({ error: 'Could not do that.' }, { status: 502 });
  }
}