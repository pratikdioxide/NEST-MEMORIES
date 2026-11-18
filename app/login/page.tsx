import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth';
import { SITE } from '@/lib/site';
import { LoginForm } from '@/components/Forms';

export const dynamic = 'force-dynamic';

export default function LoginPage() {
  if (getSession()) redirect('/');
  return (
    <main className="login">
      <div className="login-card">
        <span className="logo"><img src="/icon.svg" alt="" /></span>
        <div>
          <h1>{SITE.name}</h1>
          <p className="muted" style={{ margin: '6px 0 0' }}>Forever in our hearts</p>
        </div>
        <LoginForm />
      </div>
    </main>
  );
}
