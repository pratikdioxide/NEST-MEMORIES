import { NextResponse } from 'next/server';
import { getSession, Role } from './auth';

export const json = (data: unknown, status = 200, headers?: Record<string, string>) =>
  NextResponse.json(data, { status, headers });

export function clientIp(req: Request) {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    req.headers.get('x-real-ip') ||
    'unknown'
  );
}

/** Returns the role, or a ready-made error response. */
export function need(role: Role | 'any'): { role: Role } | { error: NextResponse } {
  const s = getSession();
  if (!s) return { error: json({ error: 'Please log in again.' }, 401) };
  if (role === 'admin' && s !== 'admin') return { error: json({ error: 'Only the admin can do this.' }, 403) };
  return { role: s };
}

export const tooMany = (retryAfter: number, msg = 'Too many requests. Please wait a bit.') =>
  json({ error: msg, retryAfter }, 429, { 'Retry-After': String(retryAfter) });
