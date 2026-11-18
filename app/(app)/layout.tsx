import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth';
import Shell from '@/components/Shell';

export const dynamic = 'force-dynamic';

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const role = getSession();
  if (!role) redirect('/login');
  return <Shell role={role}>{children}</Shell>;
}
