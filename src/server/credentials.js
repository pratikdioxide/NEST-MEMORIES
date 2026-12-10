/* Password checks (Node only). Env vars (PRATIK_PASSWORD / ASHISH_PASSWORD) always win; when unset in preview, falls back to hashed DB passwords with a one-time setup claim. */
import { createHash, timingSafeEqual } from 'crypto';
import { passwordFor } from '../core/auth';
import { USERS } from '../core/users';
import { dbConfigured, query } from './db';

const enc = new TextEncoder();
const ITER = 100000;
const toB64u = (bytes) => Buffer.from(bytes).toString('base64url');
const fromB64u = (s) => new Uint8Array(Buffer.from(s, 'base64url'));

async function derive(password, salt, iter) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITER}$${toB64u(salt)}$${toB64u(await derive(password, salt, ITER))}`;
}

export async function verifyPasswordHash(stored, attempt) {
  try {
    const [kind, iter, salt, hash] = String(stored).split('$');
    if (kind !== 'pbkdf2' || typeof attempt !== 'string') return false;
    const want = fromB64u(hash);
    const got = await derive(attempt, fromB64u(salt), Number(iter));
    return want.length === got.length && timingSafeEqual(Buffer.from(want), Buffer.from(got));
  } catch (e) { return false; }
}
const verifyHash = verifyPasswordHash;

export const passwordStoreReady = () => dbConfigured();

export async function storePassword(userId, password) {
  const hash = await hashPassword(password);
  await query('insert into passwords (user_id, hash) values ($1, $2) on conflict (user_id) do update set hash = excluded.hash', [userId, hash]);
}

async function getStoredHash(userId) {
  if (!dbConfigured()) return null;
  try {
    const { rows } = await query('select hash from passwords where user_id = $1', [userId]);
    return rows[0]?.hash || null;
  } catch (e) {
    return null;
  }
}

export async function needsPasswordSetup(userId) {
  if (!USERS[userId]) return false;
  if (passwordFor(userId)) return false;
  const hash = await getStoredHash(userId);
  return !hash;
}

/* One-time atomic first-run claim when env password is unset and no DB hash exists yet. Locks itself once claimed. */
export async function claimFirstRunPassword(userId, password) {
  if (!USERS[userId] || typeof password !== 'string' || password.length < 4) return { ok: false, error: 'Choose a password of at least 4 characters.' };
  if (passwordFor(userId)) return { ok: false, error: 'Password is already configured on the server.' };
  const hash = await hashPassword(password);
  const { rows } = await query(
    'insert into passwords (user_id, hash) values ($1, $2) on conflict (user_id) do nothing returning user_id',
    [userId, hash],
  );
  if (!rows.length) return { ok: false, error: 'A password is already set for this account.' };
  return { ok: true };
}

const sha = (v) => createHash('sha256').update(String(v)).digest();

export async function checkPassword(userId, attempt) {
  if (typeof attempt !== 'string' || !attempt) return false;
  const real = passwordFor(userId);
  if (real) {
    return timingSafeEqual(sha(real), sha(attempt));
  }
  const stored = await getStoredHash(userId);
  if (!stored) return false;
  return verifyHash(stored, attempt);
}
