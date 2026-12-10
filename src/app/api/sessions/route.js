import { NextResponse } from 'next/server';
import { COOKIE, isSameOrigin, sessionCookieOptions } from '../../../core/auth';
import {
  dismissDeviceAlert,
  listNewDeviceAlerts,
  listSessions,
  revokeOtherSessions,
  revokeSession,
  setSessionPermanent,
  unauthorizedResponse,
  verifyServerSession,
} from '../../../server/sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/* GET /api/sessions -> returns active & historical login sessions (latest 10 in DB) + current session expiry info + new-device alerts. */
export async function GET(req) {
  const auth = await verifyServerSession(req.cookies.get(COOKIE)?.value);
  if (!auth) return unauthorizedResponse(req, 'Your session has ended. Please sign in again.');

  const statusOnly = req.nextUrl.searchParams.get('status') === '1';
  if (statusOnly) {
    const alerts = await listNewDeviceAlerts(auth.userId, auth.sid, auth.session);
    return NextResponse.json(
      { ok: true, userId: auth.userId, sid: auth.sid, session: auth.session, alerts, serverNow: Date.now() },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }

  try {
    const [data, alerts] = await Promise.all([
      listSessions(auth.userId, auth.sid),
      listNewDeviceAlerts(auth.userId, auth.sid, auth.session),
    ]);
    return NextResponse.json({ ...data, alerts }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('sessions load failed:', e.message);
    return NextResponse.json({ error: 'Could not load login history.' }, { status: 502 });
  }
}

/* PATCH /api/sessions -> { id, permanent: boolean } (Admin: any device; Member: own active devices only). */
export async function PATCH(req) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  const auth = await verifyServerSession(req.cookies.get(COOKIE)?.value);
  if (!auth) return unauthorizedResponse(req, 'Your session has ended. Please sign in again.');

  let body;
  try { body = await req.json(); } catch (e) { return NextResponse.json({ error: 'Bad request.' }, { status: 400 }); }
  if (typeof body?.id !== 'string' || typeof body?.permanent !== 'boolean') {
    return NextResponse.json({ error: 'Provide a session id and permanent boolean.' }, { status: 400 });
  }

  try {
    const out = await setSessionPermanent(auth.userId, body.id, body.permanent);
    if (out.error) return NextResponse.json({ error: out.error }, { status: out.status || 400 });
    return NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('sessions patch failed:', e.message);
    return NextResponse.json({ error: 'Could not update device setting.' }, { status: 502 });
  }
}

/* POST /api/sessions -> { action: 'logout', id } | { action: 'logout-others', targetUser? } | { action: 'dismiss-alert', id } */
export async function POST(req) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: 'Forbidden.' }, { status: 403 });
  const auth = await verifyServerSession(req.cookies.get(COOKIE)?.value);
  if (!auth) return unauthorizedResponse(req, 'Your session has ended. Please sign in again.');

  let body;
  try { body = await req.json(); } catch (e) { return NextResponse.json({ error: 'Bad request.' }, { status: 400 }); }

  try {
    if (body?.action === 'logout') {
      const out = await revokeSession(auth.userId, body.id, auth.sid);
      if (out.error) return NextResponse.json({ error: out.error }, { status: out.status || 400 });
      const res = NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } });
      if (out.wasCurrent) res.cookies.set(COOKIE, '', sessionCookieOptions(req, 0));
      return res;
    }
    if (body?.action === 'logout-others') {
      const out = await revokeOtherSessions(auth.userId, auth.sid, body.targetUser || null);
      return NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (body?.action === 'dismiss-alert') {
      const out = await dismissDeviceAlert(auth.userId, body.id);
      if (out.error) return NextResponse.json({ error: out.error }, { status: out.status || 400 });
      return NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } });
    }
    return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
  } catch (e) {
    console.error('sessions post failed:', e.message);
    return NextResponse.json({ error: 'Could not update session.' }, { status: 502 });
  }
}
