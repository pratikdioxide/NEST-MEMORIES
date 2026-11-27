import { NextResponse } from 'next/server';
import { COOKIE, readSession } from '../../../core/auth';
import { USERS } from '../../../core/users';
import { dbConfigured, query } from '../../../server/db';
import { locationStats, startLocationWorker } from '../../../server/locations';
import { bumpVersion } from '../../../server/library';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
async function authorize(req) {
  const me = await readSession(req.cookies.get(COOKIE)?.value);
  if (!me) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
  if (USERS[me]?.role !== 'admin') return NextResponse.json({ error: 'Admin only.' }, { status: 403 });
  if (!dbConfigured()) return NextResponse.json({ error: 'Database is not configured.' }, { status: 503 });
  return null;
}
export async function GET(req) {
  const denied = await authorize(req);
  if (denied) return denied;
  try { return NextResponse.json(await locationStats()); }
  catch (e) { console.error('[location] stats:', e.message); return NextResponse.json({ error: 'Could not load location progress.' }, { status: 502 }); }
}
export async function POST(req) {
  const denied = await authorize(req);
  if (denied) return denied;
  let body;
  try { body = await req.json(); } catch (_) { return NextResponse.json({ error: 'Bad request.' }, { status: 400 }); }
  if (!['pause', 'resume', 'retry'].includes(body?.action)) return NextResponse.json({ error: 'Bad action.' }, { status: 400 });
  try {
    if (body.action === 'retry') {
      // Explicit retry includes no-metadata files (useful after enabling landmark recognition).
      // Never overwrite a manual location, a confirmed suggestion, or an in-flight lease.
      await query("update photos set location_status = 'queued', location_attempts = 0, location_retry_at = null, location_error = null where location_status in ('unknown','error')");
      await bumpVersion();
    } else {
      await query("insert into tg_sync (key,value) values ('location_paused',$1) on conflict (key) do update set value = excluded.value", [body.action === 'pause' ? 'yes' : 'no']);
    }
    startLocationWorker();
    return NextResponse.json(await locationStats());
  } catch (e) {
    console.error('[location] control:', e.message);
    return NextResponse.json({ error: 'Could not update the location queue.' }, { status: 502 });
  }
}
