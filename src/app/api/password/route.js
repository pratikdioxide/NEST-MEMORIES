import { NextResponse } from 'next/server';
import { requireApiUser, unauthorizedResponse } from '../../../server/sessions';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const reply = (body, status = 200) => NextResponse.json(body, { status });

/* Passwords are set in the server environment only; changing them from the app is turned off. */
export async function GET() {
  return reply({ enabled: false });
}

export async function POST(req) {
  const me = await requireApiUser(req);
  if (!me) return unauthorizedResponse(req);
  return reply({ error: 'Changing passwords is turned off.' }, 403);
}
