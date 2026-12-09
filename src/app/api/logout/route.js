import { NextResponse } from 'next/server';
import { COOKIE, sessionCookieOptions } from '../../../core/auth';
import { logoutTokenSession } from '../../../server/sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req) {
  await logoutTokenSession(req.cookies.get(COOKIE)?.value);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, '', sessionCookieOptions(req, 0));
  return res;
}
