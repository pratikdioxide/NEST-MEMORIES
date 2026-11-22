'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Icon from './Icon';
import { useLibrary } from '../core/store';
import { useTheme } from '../core/theme';
import { useUI } from '../core/ui';

const LINKS = [
  { href: '/', label: 'Home', icon: 'home' },
  { href: '/photos', label: 'All photos', icon: 'grid' },
  { href: '/events', label: 'Events', icon: 'sparkle' },
  { href: '/timeline', label: 'Timeline', icon: 'timeline' },
  { href: '/lobby', label: 'Lobby', icon: 'lobby' },
];

function LogoBadge() {
  // The bird only: the SVG is used as a mask so it takes the accent colour (no tile behind it).
  return <span className="logo" aria-hidden="true" />;
}

function ThemeSwitch() {
  const { theme, toggle } = useTheme();
  return (
    <button type="button" className="theme-toggle" onClick={toggle} role="switch" aria-checked={theme === 'dark'} aria-label="Dark theme">
      <span className="theme-knob"><Icon name={theme === 'dark' ? 'moon' : 'sun'} size={13} strokeWidth={2.2} /></span>
    </button>
  );
}

export default function Nav() {
  const path = usePathname();
  const { openUpload } = useUI();
  const { profile, lobby } = useLibrary();
  const isActive = (href) => (href === '/' ? path === '/' : path.startsWith(href));
  const initial = (profile?.name || 'P').trim().slice(0, 1).toUpperCase();

  return (
    <>
      {/* Desktop: slim left rail, four evenly spaced boxes */}
      <aside className="sidebar" aria-label="Sidebar">
        <Link href="/" className="sb-card sb-brand" aria-label="Nest home">
          <LogoBadge />
          <span className="brand-name">Nest</span>
        </Link>

        <nav className="sb-card sb-nav" aria-label="Browse">
          <Link href="/" className={`sb-item ${isActive('/') ? 'is-active' : ''}`} aria-current={isActive('/') ? 'page' : undefined}>
            <Icon name="home" size={21} /><span>Home</span>
          </Link>
          <Link href="/timeline" className={`sb-item ${isActive('/timeline') ? 'is-active' : ''}`} aria-current={isActive('/timeline') ? 'page' : undefined}>
            <Icon name="timeline" size={21} /><span>Timeline</span>
          </Link>
          <Link href="/events" className={`sb-item ${isActive('/events') || path.startsWith('/albums') ? 'is-active' : ''}`} aria-current={isActive('/events') ? 'page' : undefined}>
            <Icon name="sparkle" size={21} /><span>Events</span>
          </Link>
        </nav>

        <nav className="sb-card sb-nav" aria-label="Library">
          <Link href="/photos" className={`sb-item ${isActive('/photos') ? 'is-active' : ''}`} aria-current={isActive('/photos') ? 'page' : undefined}>
            <Icon name="grid" size={21} /><span>All photos</span>
          </Link>
          <Link href="/lobby" className={`sb-item ${isActive('/lobby') ? 'is-active' : ''}`} aria-current={isActive('/lobby') ? 'page' : undefined}>
            <Icon name="lobby" size={21} /><span>Lobby</span>
            {lobby.length > 0 && <b className="sb-badge">{lobby.length}</b>}
          </Link>
          <Link href="/settings" className={`sb-item ${isActive('/settings') ? 'is-active' : ''}`} aria-current={isActive('/settings') ? 'page' : undefined}>
            <Icon name="settings" size={21} /><span>Settings</span>
          </Link>
        </nav>

        <div className="sb-card sb-profile">
          <button type="button" className="sb-item sb-add" onClick={() => openUpload({})}>
            <Icon name="plus" size={21} strokeWidth={2.4} /><span>Add memories</span>
          </button>
          <Link href="/settings" className="sb-me" title="Edit your profile">
            <span className="avatar sb-avatar">{initial}</span>
            <span className="sb-name">{profile?.name || 'Pratik'}</span>
          </Link>
          <ThemeSwitch />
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
          <Link href="/settings" className="me" aria-label="Settings"><span className="avatar">{initial}</span></Link>
        </div>
      </header>

      <nav className="pill" aria-label="Main">
        <Link href="/" className={`pill-item ${isActive('/') ? 'is-active' : ''}`}><Icon name="home" size={20} /><span>Home</span></Link>
        <Link href="/photos" className={`pill-item ${isActive('/photos') ? 'is-active' : ''}`}><Icon name="grid" size={20} /><span>Photos</span></Link>
        <button type="button" className="pill-item pill-add" onClick={() => openUpload({})} aria-label="Add photos">
          <span className="pill-add-dot"><Icon name="plus" size={22} strokeWidth={2.4} /></span>
        </button>
        <Link href="/events" className={`pill-item ${isActive('/events') || path.startsWith('/albums') ? 'is-active' : ''}`}><Icon name="sparkle" size={20} /><span>Events</span></Link>
        <Link href="/timeline" className={`pill-item ${isActive('/timeline') ? 'is-active' : ''}`}><Icon name="timeline" size={20} /><span>Timeline</span></Link>
        <Link href="/lobby" className={`pill-item ${isActive('/lobby') ? 'is-active' : ''}`}><Icon name="lobby" size={20} /><span>Lobby</span></Link>
      </nav>
    </>
  );
}
