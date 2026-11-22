import { NextResponse } from 'next/server';
import { COOKIE, checkPassword, readSession } from '../../../core/auth';
import { USERS } from '../../../core/users';
import { passwordStoreReady, storePassword } from '../../../core/passwords';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const reply = (body, status = 200) => NextResponse.json(body, { status });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/* Tells Settings whether passwords can be changed here. */
export async function GET() {
  return reply({ enabled: passwordStoreReady() });
}

/* Body: { userId, currentPassword?, newPassword }
   - Anyone can change their own password (current one required).
   - The admin can set the other person's password without knowing the current one. */
export async function POST(req) {
  const me = await readSession(req.cookies.get(COOKIE)?.value);
  if (!me) return reply({ error: 'Not signed in.' }, 401);

  let body;
  try { body = await req.json(); } catch (e) { return reply({ error: 'Something went wrong. Try again.' }, 400); }
  const target = body?.userId || me;
  const { currentPassword, newPassword } = body || {};
  if (!USERS[target]) return reply({ error: 'Unknown user.' }, 400);
  if (typeof newPassword !== 'string' || newPassword.length < 8) return reply({ error: 'Use at least 8 characters for the new password.' }, 400);
  if (newPassword.length > 128) return reply({ error: 'That password is too long (128 characters max).' }, 400);

  if (target !== me && USERS[me].role !== 'admin') return reply({ error: 'Only the admin can change someone else’s password.' }, 403);
  if (!passwordStoreReady()) {
    return reply({ error: 'Changing passwords needs a Redis database. Add Upstash Redis on Vercel (see the README), then try again.' }, 501);
  }

  if (target === me) {
    if (typeof currentPassword !== 'string' || !currentPassword) return reply({ error: 'Enter your current password.' }, 400);
    if (!(await checkPassword(me, currentPassword))) {
      await wait(700); // slows down guessing
      return reply({ error: 'Your current password is not right.' }, 401);
    }
  }

  try {
    await storePassword(target, newPassword);
  } catch (e) {
    return reply({ error: 'Could not save the password. Try again in a moment.' }, 502);
  }
  return reply({ ok: true, userId: target });
}
