'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { CalendarDays, Folder, House, Inbox, LogOut, MessageCircle, Upload } from 'lucide-react';

export default function Shell({ role, children }: { role: 'admin' | 'viewer'; children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const items = [
    { href: '/', label: 'Home', Icon: House },
    { href: '/timeline', label: 'Timeline', Icon: CalendarDays },
    { href: '/albums', label: 'Albums', Icon: Folder },
    ...(role === 'admin' ? [{ href: '/lobby', label: 'Lobby', Icon: Inbox }] : []),
    { href: '/tributes', label: 'Tributes', Icon: MessageCircle },
    ...(role === 'admin' ? [{ href: '/upload', label: 'Upload', Icon: Upload }] : []),
  ];
  const active = (h: string) => (h === '/' ? path === '/' : path.startsWith(h));

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.replace('/login');
    router.refresh();
  }
  return (
    <div className="shell">
      <nav className="rail" aria-label="Main">
        <Link href="/" className="logo" aria-label="Home"><img src="/icon.svg" alt="" /></Link>
        <div className="rail-pill">
          {items.map(({ href, label, Icon }) => (
            <Link key={href} href={href} className={`ni${active(href) ? ' on' : ''}`} aria-label={label} title={label} aria-current={active(href) ? 'page' : undefined}>
              <Icon size={20} aria-hidden />
            </Link>
          ))}
          <div className="spacer" />
          <button className="ni" onClick={logout} aria-label="Log out" title="Log out"><LogOut size={20} aria-hidden /></button>
        </div>
      </nav>
      <main className="content">{children}</main>
    </div>
  );
}
