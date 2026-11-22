/* Session + password helpers. Web Crypto only, so this runs in middleware (edge) and in route handlers (node). */
import { USERS } from './users';
import { getStoredHash, verifyHash } from './passwords';

export const COOKIE = 'nest_session';
export const MAX_AGE = 60 * 60 * 24 * 30; // 30 days

const enc = new TextEncoder();

const toB64u = (bytes) => {
  let s = '';
  new Uint8Array(bytes).forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = (str) => {
  const s = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};

async function hmacKey() {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 16) return null;
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

const passwordFor = (userId) => process.env[`${String(userId).toUpperCase()}_PASSWORD`] || '';

export function authConfigured(userId) {
  const secret = process.env.AUTH_SECRET;
  return Boolean(secret && secret.length >= 16 && passwordFor(userId));
}

export async function createSession(userId) {
  const key = await hmacKey();
  if (!key || !USERS[userId]) return null;
  const payload = toB64u(enc.encode(JSON.stringify({ u: userId, exp: Date.now() + MAX_AGE * 1000 })));
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return `${payload}.${toB64u(sig)}`;
}

/* Returns the user id for a valid, unexpired cookie value, otherwise null. */
export async function readSession(token) {
  try {
    if (!token) return null;
    const [payload, sig] = token.split('.');
    if (!payload || !sig) return null;
    const key = await hmacKey();
    if (!key) return null;
    const ok = await crypto.subtle.verify('HMAC', key, fromB64u(sig), enc.encode(payload));
    if (!ok) return null;
    const data = JSON.parse(new TextDecoder().decode(fromB64u(payload)));
    if (!data || !USERS[data.u] || typeof data.exp !== 'number' || data.exp < Date.now()) return null;
    return data.u;
  } catch (e) {
    return null;
  }
}

/* Constant-time comparison: compare keyed hashes of both values instead of the raw strings. */
export async function checkPassword(userId, attempt) {
  // A password changed from Settings wins over the one in the environment variables.
  // If it is stored but can't be read right now, refuse the login rather than fall back to the old password.
  try {
    const stored = await getStoredHash(userId);
    if (stored) return await verifyHash(stored, attempt);
  } catch (e) {
    return false;
  }
  const key = await hmacKey();
  const real = passwordFor(userId);
  if (!key || !real || typeof attempt !== 'string') return false;
  const [a, b] = await Promise.all([
    crypto.subtle.sign('HMAC', key, enc.encode(real)),
    crypto.subtle.sign('HMAC', key, enc.encode(attempt)),
  ]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
