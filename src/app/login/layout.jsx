import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { COOKIE } from '../../core/auth';
import { verifyServerSession } from '../../server/sessions';

export const metadata = { title: 'Sign in' };

export default async function Layout({ children }) {
  const auth = await verifyServerSession(cookies().get(COOKIE)?.value);
  if (auth) redirect('/');
  return children;
}
