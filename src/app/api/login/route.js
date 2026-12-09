import { NextResponse } from 'next/server';
import { COOKIE, MAX_AGE, createSession, sessionCookieOptions } from '../../../core/auth';
import { checkPassword, claimFirstRunPassword, needsPasswordSetup } from '../../../server/credentials';
import { USERS } from '../../../core/users';
import { THEME_COOKIE, THEME_MAX_AGE, cleanTheme } from '../../../core/themeCookie';
import { dbConfigured } from '../../../server/db';
import { getTheme } from '../../../server/theme';
import { recordLoginSession } from '../../../server/sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error, status) => NextResponse.json({ error }, { status });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function GET() {
  const [pratik, ashish] = await Promise.all([
    needsPasswordSetup('pratik').catch(() => false),
    needsPasswordSetup('ashish').catch(() => false),
  ]);
  return NextResponse.json({ needsSetup: { pratik, ashish } }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req) {
  try {
    let body;
    try { body = await req.json(); } catch (e) { return fail('Something went wrong. Try again.', 400); }
    const { user, password, action, device } = body || {};
    if (!USERS[user] || typeof password !== 'string' || !password) return fail('Pick who you are and enter the password.', 400);

    if (action === 'setup') {
      const claimed = await claimFirstRunPassword(user, password);
      if (!claimed.ok) return fail(claimed.error || 'Password is already configured.', 409);
    } else {
      const setupNeeded = await needsPasswordSetup(user);
      if (setupNeeded) return fail('Set a first-run password for this account first.', 400);
      if (!(await checkPassword(user, password))) {
        await wait(700); // slows down guessing
        return fail('That password is not right.', 401);
      }
    }

    let sid = null;
    let session = null;
    if (dbConfigured()) {
      try {
        const rec = await recordLoginSession({ userId: user, req, clientHints: device });
        sid = rec.sid;
        session = rec.session;
      } catch (e) {
        console.error('recordLoginSession failed:', e);
        return fail('Could not start your session.', 500);
      }
    }

    const token = await createSession(user, sid);
    if (!token) return fail('Could not start your session.', 500);

    // The theme this person saved wins on every login, on every device. (Never lets a slow database block signing in.)
    let theme = null;
    if (dbConfigured()) {
      try { theme = await Promise.race([getTheme(user), new Promise((r) => setTimeout(() => r(null), 5000))]); } catch (e) { theme = null; }
    }
    theme = theme || cleanTheme(req.cookies.get(THEME_COOKIE)?.value);

    const res = NextResponse.json({ ok: true, user, theme, session });
    res.cookies.set(THEME_COOKIE, theme, { sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: THEME_MAX_AGE });
    res.cookies.set(COOKIE, token, sessionCookieOptions(req, MAX_AGE));
    return res;
  } catch (e) {
    console.error('login POST failed:', e);
    return fail('Could not sign in right now. Try again.', 500);
  }
}
