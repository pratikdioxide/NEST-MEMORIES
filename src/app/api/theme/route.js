import { NextResponse } from 'next/server';
import { THEME_COOKIE, THEME_MAX_AGE, cleanTheme } from '../../../core/themeCookie';
import { dbConfigured } from '../../../server/db';
import { getTheme, saveTheme } from '../../../server/theme';
import { requireApiUser, unauthorizedResponse } from '../../../server/sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/* GET: the signed-in person's saved theme (null if they never chose one). PUT { theme }: save it. */
export async function GET(req) {
  const me = await requireApiUser(req);
  if (!me) return unauthorizedResponse(req);
  if (!dbConfigured()) return NextResponse.json({ theme: null });
  try { return NextResponse.json({ theme: await getTheme(me) }, { headers: { 'Cache-Control': 'no-store' } }); }
  catch (e) { return NextResponse.json({ theme: null }); }
}

export async function PUT(req) {
  const me = await requireApiUser(req);
  if (!me) return unauthorizedResponse(req);
  let body;
  try { body = await req.json(); } catch (e) { return NextResponse.json({ error: 'Bad request.' }, { status: 400 }); }
  if (body?.theme !== 'dark' && body?.theme !== 'light') return NextResponse.json({ error: 'Theme must be dark or light.' }, { status: 400 });
  const theme = cleanTheme(body.theme);
  if (!dbConfigured()) return NextResponse.json({ error: 'The database is not set up yet.' }, { status: 503 });
  try {
    await saveTheme(me, theme);
    const res = NextResponse.json({ ok: true, theme });
    res.cookies.set(THEME_COOKIE, theme, { sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: THEME_MAX_AGE });
    return res;
  } catch (e) {
    return NextResponse.json({ error: 'Could not save the theme.' }, { status: 502 });
  }
}
