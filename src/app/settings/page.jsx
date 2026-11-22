'use client';
import Link from 'next/link';
import Icon from '../../components/Icon';
import UserCircle from '../../components/UserCircle';
import { useLibrary } from '../../core/store';
import { useTheme } from '../../core/theme';
import { useSession, signOut } from '../../core/session';
import { isAdmin } from '../../core/users';
import { useUI } from '../../core/ui';
import { plural } from '../../core/utils';

function AccountCard() {
  const user = useSession();
  return (
    <section className="card-a m-account">
      <UserCircle user={user} size="xl" />
      <div className="m-account-text">
        <h2>{user.name}</h2>
        <p className="card-sub">{user.role === 'admin' ? 'Admin · you can see everything in the nest.' : 'Member · you see what you add.'}</p>
        <p className="hint" style={{ marginTop: 6 }}>Passwords are set on the server, so they can’t be changed from here.</p>
      </div>
      <button type="button" className="btn btn-ghost btn-sm" onClick={signOut}><Icon name="logout" size={16} />Sign out</button>
    </section>
  );
}

export default function SettingsPage() {
  const { albums, photos, comments, events, lobby, years, actions } = useLibrary();
  const { theme, setTheme } = useTheme();
  const { openUpload } = useUI();
  const user = useSession();

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ albums, photos, comments }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'nest-library.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="manage">
      <header className="ap-head">
        <div>
          <p className="eyebrow">Your nest</p>
          <h1>Settings</h1>
          <p>Your account, the theme, and the library underneath it all.</p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => openUpload({})}><Icon name="plus" size={16} strokeWidth={2.3} />Add photos</button>
      </header>

      <div className="manage-grid">
        <AccountCard />

        <section className="card-a m-appearance">
          <h2>Appearance</h2>
          <p className="card-sub">A warm paper light theme, or the dark-room version.</p>
          <div className="seg" role="radiogroup" aria-label="Theme">
            <button type="button" role="radio" aria-checked={theme === 'light'} className={theme === 'light' ? 'on' : ''} onClick={() => setTheme('light')}><Icon name="sun" size={16} />Light</button>
            <button type="button" role="radio" aria-checked={theme === 'dark'} className={theme === 'dark' ? 'on' : ''} onClick={() => setTheme('dark')}><Icon name="moon" size={16} />Dark</button>
          </div>
        </section>

        <section className="card-a m-library">
          <h2>Library</h2>
          <p className="card-sub">What you can see here, stored in this browser.</p>
          <dl className="stats">
            <div><dt>Events</dt><dd>{events.length}</dd></div>
            <div><dt>Years</dt><dd>{years.length}</dd></div>
            <div><dt>Photos</dt><dd>{photos.length}</dd></div>
            <div><dt>In lobby</dt><dd>{lobby.length}</dd></div>
          </dl>
          <div className="m-btns">
            <button type="button" className="btn btn-ghost btn-sm" onClick={exportJson}><Icon name="download" size={15} />Export JSON</button>
            {isAdmin(user) && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { if (window.confirm('Reset everything back to the demo library?')) actions.reset(); }}><Icon name="refresh" size={15} />Reset demo data</button>}
          </div>
        </section>

        <section className="card-a m-loops">
          <h2>Quick links</h2>
          <p className="card-sub">The other rooms in the nest.</p>
          <div className="m-launch">
            <Link href="/photos" className="m-launch-link"><Icon name="grid" size={18} /><span>All photos<small>{plural(photos.length, 'photo')} by date, year and month</small></span><Icon name="arrow" size={15} /></Link>
            <Link href="/events" className="m-launch-link"><Icon name="sparkle" size={18} /><span>Events<small>{plural(events.length, 'event')} · edit them from there</small></span><Icon name="arrow" size={15} /></Link>
            <Link href="/timeline" className="m-launch-link"><Icon name="timeline" size={18} /><span>Timeline<small>A yearbook view of everything</small></span><Icon name="arrow" size={15} /></Link>
            <Link href="/lobby" className="m-launch-link"><Icon name="lobby" size={18} /><span>Lobby<small>{lobby.length ? `${plural(lobby.length, 'photo')} waiting for a home` : 'Everything has a home'}</small></span><Icon name="arrow" size={15} /></Link>
          </div>
        </section>
      </div>
    </div>
  );
}
