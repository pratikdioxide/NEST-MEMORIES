import { NextResponse } from 'next/server';
import { COOKIE, hasConfiguredSecret, readSession, readUnverifiedUserId, sessionCookieOptions } from './core/auth';

/* Everything except the login page and its public APIs requires a session cookie.
   Full DB session verification (1-hour auto-logout, permanent override, remote logout) runs in Node (layout + API routes). */
export async function middleware(req) {
  const { pathname, search, searchParams } = req.nextUrl;
  const raw = req.cookies.get(COOKIE)?.value;
  const userId = hasConfiguredSecret() ? await readSession(raw) : readUnverifiedUserId(raw);
  const hasWorkerHeader = Boolean(String(req.headers.get('x-worker-secret') || '').trim());
  const isWorkerSecretRoute = hasWorkerHeader && (
    (pathname === '/api/worker/wake' && req.method === 'POST')
    || (pathname === '/api/worker/faces' && req.method === 'POST')
    || (pathname === '/api/worker/status' && (req.method === 'GET' || req.method === 'POST'))
  );
  const isPublic =
    pathname === '/login'
    || pathname === '/api/login'
    || pathname === '/api/logout'
    || pathname === '/api/ping'
    || pathname === '/api/guest-upload'
    || (pathname === '/api/media/b2-presign' && req.method === 'POST')
    || pathname.startsWith('/api/media/progress/')
    || isWorkerSecretRoute;

  if (pathname === '/login' && raw && (!userId || searchParams.get('expired') === '1')) {
    const res = NextResponse.next();
    res.cookies.set(COOKIE, '', sessionCookieOptions(req, 0));
    return res;
  }

  if (!userId && !isPublic) {
    if (pathname.startsWith('/api/')) {
      const res = new NextResponse(JSON.stringify({ error: 'Not signed in.', expired: Boolean(raw) }), {
        status: 401,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      });
      if (raw) res.cookies.set(COOKIE, '', sessionCookieOptions(req, 0));
      return res;
    }
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    const qs = new URLSearchParams();
    if (raw) qs.set('expired', '1');
    if (pathname !== '/') qs.set('next', pathname + search);
    const q = qs.toString();
    url.search = q ? `?${q}` : '';
    const res = NextResponse.redirect(url);
    if (raw) res.cookies.set(COOKIE, '', sessionCookieOptions(req, 0));
    return res;
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/((?!_next/|favicon.svg|nest-icon.svg|bg-pattern.svg|fonts/|manifest\\.webmanifest|sw\\.js|pwa-192x192\\.png|pwa-512x512\\.png|pwa-maskable-512x512\\.png|apple-touch-icon\\.png|api/media/upload).*)',
  ],
};
