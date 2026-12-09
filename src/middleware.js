import { NextResponse } from 'next/server';
import { COOKIE, hasConfiguredSecret, readSession, readUnverifiedUserId, sessionCookieOptions } from './core/auth';

/* Everything except the login page and its public APIs requires a session cookie.
   Full DB session verification (1-hour auto-logout, permanent override, remote logout) runs in Node (layout + API routes). */
export async function middleware(req) {
  const { pathname, search, searchParams } = req.nextUrl;
  const raw = req.cookies.get(COOKIE)?.value;
  const userId = hasConfiguredSecret() ? await readSession(raw) : readUnverifiedUserId(raw);
  const isPublic = pathname === '/login' || pathname === '/api/login' || pathname === '/api/logout' || pathname === '/api/ping' || pathname === '/api/guest-upload' || pathname.startsWith('/api/media/progress/');

  if (pathname === '/login' && searchParams.get('expired') === '1' && raw) {
    const res = NextResponse.next();
    res.cookies.set(COOKIE, '', sessionCookieOptions(req, 0));
    return res;
  }

  if (!userId && !isPublic) {
    if (pathname.startsWith('/api/')) {
      return new NextResponse(JSON.stringify({ error: 'Not signed in.' }), { status: 401, headers: { 'content-type': 'application/json' } });
    }
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

export const config = { matcher: ['/((?!_next/|favicon.svg|nest-icon.svg|bg-pattern.svg|fonts/|api/media/upload).*)'] };
