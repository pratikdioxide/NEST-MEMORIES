import { safeEqual, sessionCookie, Role } from '@/lib/auth';
import { clientIp, json, tooMany } from '@/lib/http';
import { LIMITS } from '@/lib/limits';
import { rateLimit, resetLimit } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const admin = process.env.ADMIN_PASSWORD;
  const viewer = process.env.VIEWER_PASSWORD;
  if (!admin && !viewer) return json({ error: 'Passwords are not set on the server.' }, 500);

  // limit wrong guesses per IP
  const key = `login:${clientIp(req)}`;
  const rl = await rateLimit(key, LIMITS.loginAttempts, LIMITS.loginWindowMin * 60);
  if (!rl.ok) {
    return tooMany(rl.retryAfter, `Too many tries. Try again in ${Math.ceil(rl.retryAfter / 60)} min.`);
  }

  const { password } = (await req.json().catch(() => ({}))) as { password?: string };
  if (!password || typeof password !== 'string' || password.length > 200) {
    return json({ error: 'Enter the password.' }, 400);
  }
  let role: Role | null = null;
  if (admin && safeEqual(password, admin)) role = 'admin';
  else if (viewer && safeEqual(password, viewer)) role = 'viewer';
  if (!role) return json({ error: 'Wrong password.' }, 401);

  await resetLimit(key);
  const res = json({ role });
  res.cookies.set(sessionCookie(role));
  return res;
}
