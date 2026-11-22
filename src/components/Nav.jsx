'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Icon from './Icon';
import { useTheme } from '@/lib/theme';
import { useUI } from '@/lib/ui';

const LINKS = [
  { href: '/', label: 'Home', icon: 'home' },
  { href: '/timeline', label: 'Timeline', icon: 'timeline' },
  { href: '/lobby', label: 'Lobby', icon: 'lobby' },
];

function LogoBadge({ className = '' }) {
  return (
    <span className={`logo ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/nest-icon.svg" alt="" width="30" height="30" />
    </span>
  );
}

function ThemeSwitch() {
  const { theme, toggle } = useTheme();
  return (
    <button type="button" className="theme-toggle" onClick={toggle} role="switch" aria-checked={theme === 'dark'} aria-label="Dark theme">
      <span className="theme-knob"><Icon name={theme === 'dark' ? 'moon' : 'sun'} size={16} strokeWidth={2.4} /></span>
    </button>
  );
}

export default function Nav() {
  const path = usePathname();
  const { theme } = useTheme();
  const { openUpload } = useUI();
  const isActive = (href) => (href === '/' ? path === '/' : path.startsWith(href));

  return (
    <>
      {/* Desktop: left sidebar */}
      <aside className="sidebar" aria-label="Sidebar">
        <Link href="/" className="sb-card sb-brand" aria-label="Nest home">
          <LogoBadge />
          <span className="brand-name">Nest</span>
        </Link>

        <nav className="sb-card sb-nav" aria-label="Main">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className={`sb-item ${isActive(l.href) ? 'is-active' : ''}`} aria-current={isActive(l.href) ? 'page' : undefined}>
              <Icon name={l.icon} size={20} />{l.label}
            </Link>
          ))}
        </nav>

        <div className="sb-card sb-more">
          <button type="button" className="sb-item sb-add" onClick={() => openUpload({})}><Icon name="plus" size={20} strokeWidth={2.6} />Add photos</button>
          <Link href="/settings" className={`sb-item ${isActive('/settings') ? 'is-active' : ''}`} aria-current={isActive('/settings') ? 'page' : undefined}>
            <Icon name="settings" size={20} />Manage
          </Link>
        </div>

        <div className="sb-card sb-profile">
          <div className="sb-me"><span className="avatar sb-avatar">P</span><span className="sb-name">PRATIK</span></div>
          <div className="sb-theme">
            <span><Icon name={theme === 'dark' ? 'moon' : 'sun'} size={18} />{theme === 'dark' ? 'Dark' : 'Light'} theme</span>
            <ThemeSwitch />
          </div>
        </div>
      </aside>

      {/* Mobile / tablet: top strip + bottom pill */}
      <header className="topbar">
        <Link href="/" className="brand" aria-label="Nest home">
          <LogoBadge />
          <span className="brand-name">Nest</span>
        </Link>
        <div className="topbar-right">
          <ThemeSwitch />
          <span className="me" title="Pratik"><span className="avatar">P</span></span>
        </div>
      </header>

      <nav className="pill" aria-label="Main">
        <Link href="/" className={`pill-item ${isActive('/') ? 'is-active' : ''}`}><Icon name="home" size={22} /><span>Home</span></Link>
        <Link href="/timeline" className={`pill-item ${isActive('/timeline') ? 'is-active' : ''}`}><Icon name="timeline" size={22} /><span>Timeline</span></Link>
        <button type="button" className="pill-item pill-add" onClick={() => openUpload({})} aria-label="Add photos">
          <span className="pill-add-dot"><Icon name="plus" size={22} strokeWidth={2.6} /></span>
        </button>
        <Link href="/lobby" className={`pill-item ${isActive('/lobby') ? 'is-active' : ''}`}><Icon name="lobby" size={22} /><span>Lobby</span></Link>
        <Link href="/settings" className={`pill-item ${isActive('/settings') ? 'is-active' : ''}`}><Icon name="settings" size={22} /><span>Manage</span></Link>
      </nav>
    </>
  );
}
