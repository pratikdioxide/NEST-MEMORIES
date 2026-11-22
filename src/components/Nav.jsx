'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Icon from './Icon';
import { useTheme } from '@/lib/theme';
import { useUI } from '@/lib/ui';

const ITEMS = [
  { href: '/', label: 'Home', icon: 'home' },
  { href: '/timeline', label: 'Timeline', icon: 'timeline' },
  { href: '#upload', label: 'Add', icon: 'plus', action: true },
  { href: '/lobby', label: 'Lobby', icon: 'lobby' },
  { href: '/settings', label: 'Manage', icon: 'settings' },
];

function LogoBadge({ className = '' }) {
  return (
    <span className={`logo ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/nest-icon.svg" alt="" width="30" height="30" />
    </span>
  );
}

export default function Nav() {
  const path = usePathname();
  const { theme, toggle } = useTheme();
  const { openUpload } = useUI();
  const isActive = (href) => (href === '/' ? path === '/' : path.startsWith(href));
  return (
    <header className="topbar">
      <Link href="/" className="brand" aria-label="Nest home">
        <LogoBadge />
        <span className="brand-name">Nest</span>
      </Link>

      <nav className="pill" aria-label="Main">
        <Link href="/" className="pill-logo" aria-label="Nest home"><LogoBadge className="logo-lg" /></Link>
        {ITEMS.map((it) =>
          it.action ? (
            <button key={it.label} type="button" className="pill-item pill-add" onClick={() => openUpload({})} aria-label="Add photos">
              <span className="pill-add-dot"><Icon name="plus" size={22} strokeWidth={2.6} /></span>
            </button>
          ) : (
            <Link key={it.href} href={it.href} className={`pill-item ${isActive(it.href) ? 'is-active' : ''}`} aria-current={isActive(it.href) ? 'page' : undefined}>
              <Icon name={it.icon} size={22} />
              <span>{it.label}</span>
            </Link>
          )
        )}
      </nav>

      <div className="topbar-right">
        <button type="button" className="theme-toggle" onClick={toggle} role="switch" aria-checked={theme === 'dark'} aria-label="Dark theme">
          <span className="theme-knob"><Icon name={theme === 'dark' ? 'moon' : 'sun'} size={16} strokeWidth={2.4} /></span>
        </button>
        <span className="me" title="Pratik"><span className="avatar">P</span><span className="me-name">Pratik</span></span>
      </div>
    </header>
  );
}
