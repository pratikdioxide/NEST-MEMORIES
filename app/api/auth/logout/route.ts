import { COOKIE } from '@/lib/auth';
import { json } from '@/lib/http';

export async function POST() {
  const res = json({ ok: true });
  res.cookies.set({ name: COOKIE, value: '', maxAge: 0, path: '/' });
  return res;
}
