import { q } from './db';

/**
 * Fixed-window counter stored in Neon (works across serverless instances).
 * Returns ok=false once `limit` hits inside `windowSec` seconds were used up.
 */
export async function rateLimit(key: string, limit: number, windowSec: number) {
  const rows = await q<{ count: number; reset_at: string }>`
    INSERT INTO rate_limits (key, count, reset_at)
    VALUES (${key}, 1, now() + make_interval(secs => ${windowSec}::float8))
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN rate_limits.reset_at < now() THEN 1 ELSE rate_limits.count + 1 END,
      reset_at = CASE WHEN rate_limits.reset_at < now() THEN EXCLUDED.reset_at ELSE rate_limits.reset_at END
    RETURNING count, reset_at`;
  const r = rows[0];
  const retryAfter = Math.max(1, Math.ceil((new Date(r.reset_at).getTime() - Date.now()) / 1000));
  if (Math.random() < 0.02) {
    // tidy up old rows now and then
    q`DELETE FROM rate_limits WHERE reset_at < now() - interval '1 day'`.catch(() => {});
  }
  return { ok: r.count <= limit, count: r.count, retryAfter };
}

/** Clear a counter (used after a successful login). */
export async function resetLimit(key: string) {
  await q`DELETE FROM rate_limits WHERE key = ${key}`;
}
