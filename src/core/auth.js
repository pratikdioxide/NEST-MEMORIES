/* Session + password helpers. Web Crypto only, so this runs in middleware (edge) and in route handlers (node). */
import { USERS } from './users';
import { COOKIE_MAX_AGE } from './sessionRules.mjs';

export const COOKIE = 'nest_session';
export const MAX_AGE = COOKIE_MAX_AGE;

const enc = new TextEncoder();
const g = globalThis;

const toB64u = (bytes) => {
  let s = '';
  new Uint8Array(bytes).forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = (str) => {
  const s = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};

export function hasConfiguredSecret() {
  return Boolean(process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 16);
}

function getSigningSecret() {
  const secret = process.env.AUTH_SECRET;
  if (secret && secret.length >= 16) return secret;
  // In-memory cryptographically random fallback when AUTH_SECRET is not set in local preview.
  if (!g.__nestEphemeralAuthSecret) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    g.__nestEphemeralAuthSecret = toB64u(bytes);
  }
  return g.__nestEphemeralAuthSecret;
}

async function hmacKey() {
  const secret = getSigningSecret();
  if (!secret || secret.length < 16) return null;
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export const passwordFor = (userId) => process.env[`${String(userId).toUpperCase()}_PASSWORD`] || '';

export function authConfigured(userId) {
  return Boolean(hasConfiguredSecret() && passwordFor(userId));
}

export const SESSION_VERSION = 2;

export async function createSession(userId, sessionId) {
  const key = await hmacKey();
  const sid = typeof sessionId === 'string' ? sessionId.trim() : '';
  if (!key || !USERS[userId] || !sid) return null;
  const now = Date.now();
  const body = { v: SESSION_VERSION, u: userId, sid, iat: now, exp: now + MAX_AGE * 1000 };
  const payload = toB64u(enc.encode(JSON.stringify(body)));
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return `${payload}.${toB64u(sig)}`;
}

/* Verifies HMAC signature, version, sid & expiry. Strictly rejects pre-feature legacy cookies without v=2 + sid. */
export async function readSessionPayload(token) {
  try {
    if (!token || typeof token !== 'string') return null;
    const [payload, sig] = token.split('.');
    if (!payload || !sig) return null;
    const key = await hmacKey();
    if (!key) return null;
    const ok = await crypto.subtle.verify('HMAC', key, fromB64u(sig), enc.encode(payload));
    if (!ok) return null;
    const data = JSON.parse(new TextDecoder().decode(fromB64u(payload)));
    const sid = typeof data?.sid === 'string' ? data.sid.trim() : '';
    if (!data || data.v !== SESSION_VERSION || !sid || !USERS[data.u] || typeof data.exp !== 'number' || data.exp < Date.now()) return null;
    return {
      userId: data.u,
      sid,
      iat: typeof data.iat === 'number' ? data.iat : Date.now(),
      exp: data.exp,
    };
  } catch (e) {
    return null;
  }
}

/* Lightweight structural check for Edge middleware ONLY when AUTH_SECRET is unset (Node routes still enforce full HMAC + DB checks). Strictly rejects legacy tokens without v=2 + sid. */
export function readUnverifiedUserId(token) {
  try {
    if (!token || typeof token !== 'string') return null;
    const [payload, sig] = token.split('.');
    if (!payload || !sig || sig.length < 32) return null;
    const data = JSON.parse(new TextDecoder().decode(fromB64u(payload)));
    const sid = typeof data?.sid === 'string' ? data.sid.trim() : '';
    if (!data || data.v !== SESSION_VERSION || !sid || !USERS[data.u] || typeof data.exp !== 'number' || data.exp < Date.now()) return null;
    return data.u;
  } catch (e) {
    return null;
  }
}

/* Returns the user id for a valid, unexpired signed cookie value, otherwise null. */
export async function readSession(token) {
  const p = await readSessionPayload(token);
  return p ? p.userId : null;
}

/* Cookie flags that work both on http://localhost and inside HTTPS preview iframes / Render production. */
export function sessionCookieOptions(req, maxAge = MAX_AGE) {
  const proto = req?.headers?.get?.('x-forwarded-proto') || req?.nextUrl?.protocol?.replace(':', '') || '';
  const isHttps = proto === 'https' || (process.env.NODE_ENV === 'production' && proto !== 'http');
  if (isHttps) {
    return { httpOnly: true, secure: true, sameSite: 'none', partitioned: true, path: '/', maxAge };
  }
  return { httpOnly: true, secure: false, sameSite: 'lax', path: '/', maxAge };
}

/* Verifies that a cookie-authenticated mutating request came from the same origin (or includes X-Requested-With). */
export function isSameOrigin(req) {
  const origin = req?.headers?.get?.('origin');
  if (!origin) return true;
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '').split(',')[0].trim().toLowerCase();
  if (!host) return true;
  try {
    const u = new URL(origin);
    return u.host.toLowerCase() === host;
  } catch (e) {
    return false;
  }
}
