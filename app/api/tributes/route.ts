import { q } from '@/lib/db';
import { clientIp, json, need, tooMany } from '@/lib/http';
import { LIMITS } from '@/lib/limits';
import { rateLimit } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

export async function GET() {
  const a = need('any');
  if ('error' in a) return a.error;
  const rows = await q`SELECT id, name, message, created_at FROM tributes ORDER BY created_at DESC LIMIT 100`;
  return json({ tributes: rows });
}

export async function POST(req: Request) {
  const a = need('any');
  if ('error' in a) return a.error;
  const rl = await rateLimit(`tribute:${clientIp(req)}`, LIMITS.tributesPerHour, 3600);
  if (!rl.ok) return tooMany(rl.retryAfter, 'You have written a few tributes already. Please try again later.');

  const b = await req.json().catch(() => null);
  const name = String(b?.name || '').trim().slice(0, 40);
  const message = String(b?.message || '').trim().slice(0, LIMITS.tributeMaxChars);
  if (!name || !message) return json({ error: 'Add your name and a message.' }, 400);
  await q`INSERT INTO tributes (name, message) VALUES (${name}, ${message})`;
  return json({ ok: true });
}
