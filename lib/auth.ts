import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { cookies } from 'next/headers';
import { LIMITS } from './limits';

export type Role = 'admin' | 'viewer';
export const COOKIE = 'nest_session';

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 16) throw new Error('SESSION_SECRET must be set (16+ characters)');
  return s;
}
const sign = (payload: string) => createHmac('sha256', secret()).update(payload).digest('base64url');

export function makeToken(role: Role) {
  const exp = Math.floor(Date.now() / 1000) + LIMITS.sessionDays * 86400;
  const payload = `${role}.${exp}`;
  return `${payload}.${sign(payload)}`;
}

export function readToken(token?: string): Role | null {
  if (!token) return null;
  const [role, exp, sig] = token.split('.');
  if (!role || !exp || !sig) return null;
  const expected = Buffer.from(sign(`${role}.${exp}`));
  const given = Buffer.from(sig);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (Number(exp) < Date.now() / 1000) return null;
  return role === 'admin' || role === 'viewer' ? role : null;
}

export function getSession(): Role | null {
  return readToken(cookies().get(COOKIE)?.value);
}

export function safeEqual(a: string, b: string) {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function sessionCookie(role: Role) {
  return {
    name: COOKIE,
    value: makeToken(role),
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: LIMITS.sessionDays * 86400,
  };
}
