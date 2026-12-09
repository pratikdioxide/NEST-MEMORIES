import { NextResponse } from 'next/server';
import { USERS } from '../../../core/users';
import { dbConfigured } from '../../../server/db';
import { loadProfiles, saveProfile } from '../../../server/library';
import { requireApiUser, unauthorizedResponse } from '../../../server/sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req) {
  const me = await requireApiUser(req);
  if (!me) return unauthorizedResponse(req);
  if (!dbConfigured()) return NextResponse.json({});
  try { return NextResponse.json(await loadProfiles(), { headers: { 'Cache-Control': 'no-store' } }); }
  catch (e) { return NextResponse.json({}); }
}

/* Body: { userId, name, email, image }. Everyone edits their own; the admin can edit both. */
export async function PUT(req) {
  const me = await requireApiUser(req);
  if (!me) return unauthorizedResponse(req);
  let body;
  try { body = await req.json(); } catch (e) { return NextResponse.json({ error: 'Bad request.' }, { status: 400 }); }
  const target = body?.userId || me;
  if (!USERS[target]) return NextResponse.json({ error: 'Unknown user.' }, { status: 400 });
  if (target !== me && USERS[me].role !== 'admin') return NextResponse.json({ error: 'Not allowed.' }, { status: 403 });
  if (!dbConfigured()) return NextResponse.json({ error: 'The database is not set up yet.' }, { status: 503 });
  try {
    await saveProfile(target, body);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: 'Could not save the profile.' }, { status: 502 });
  }
}
