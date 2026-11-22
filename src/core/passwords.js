/* Passwords changed from Settings. Web Crypto + fetch only, so it runs in route handlers and middleware.
   The hash lives in Upstash Redis (Vercel Marketplace). Without it, the passwords from the environment variables still work,
   they just can't be changed from the app. */
const enc = new TextEncoder();
const ITER = 100000;
const PREFIX = 'nest:pw:';

const toB64u = (bytes) => {
  let s = '';
  new Uint8Array(bytes).forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64u = (str) => {
  const s = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};

const redisConf = () => {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ''), token } : null;
};
export const passwordStoreReady = () => Boolean(redisConf());

async function redis(command) {
  const conf = redisConf();
  if (!conf) throw new Error('not-configured');
  const res = await fetch(conf.url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${conf.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(command),
    cache: 'no-store',
  });
  if (!res.ok) throw new Error('redis-' + res.status);
  const data = await res.json();
  if (data.error) throw new Error('redis-error');
  return data.result;
}

async function derive(password, salt, iter) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await derive(password, salt, ITER);
  return `pbkdf2$${ITER}$${toB64u(salt)}$${toB64u(bits)}`;
}

export async function verifyHash(stored, attempt) {
  try {
    const [kind, iter, salt, hash] = String(stored).split('$');
    if (kind !== 'pbkdf2' || typeof attempt !== 'string') return false;
    const want = fromB64u(hash);
    const got = await derive(attempt, fromB64u(salt), Number(iter));
    let diff = want.length ^ got.length;
    for (let i = 0; i < got.length && i < want.length; i++) diff |= want[i] ^ got[i];
    return diff === 0;
  } catch (e) {
    return false;
  }
}

/* null when nothing has been stored (or Redis isn't set up). Throws if Redis is set up but unreachable. */
export async function getStoredHash(userId) {
  if (!redisConf()) return null;
  return (await redis(['GET', PREFIX + userId])) || null;
}

export async function storePassword(userId, password) {
  await redis(['SET', PREFIX + userId, await hashPassword(password)]);
}
