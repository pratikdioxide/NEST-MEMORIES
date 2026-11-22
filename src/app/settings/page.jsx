'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import Icon from '../../components/Icon';
import { useLibrary } from '../../core/store';
import { useTheme } from '../../core/theme';
import { useUI } from '../../core/ui';
import { plural } from '../../core/utils';

function ProfileCard() {
  const { profile, actions } = useLibrary();
  const [draft, setDraft] = useState({ name: profile.name || '', email: profile.email || '', password: '' });
  const [saved, setSaved] = useState(false);

  useEffect(() => { setDraft({ name: profile.name || '', email: profile.email || '', password: '' }); }, [profile.name, profile.email]);
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 2600);
    return () => clearTimeout(t);
  }, [saved]);

  const initial = (draft.name || 'P').trim().slice(0, 1).toUpperCase();
  const valid = draft.name.trim().length > 0 && (!draft.email || /^\S+@\S+\.\S+$/.test(draft.email));
  const dirty = draft.name !== profile.name || draft.email !== (profile.email || '') || draft.password.length > 0;

  const save = (e) => {
    e.preventDefault();
    if (!valid || !dirty) return;
    const patch = { name: draft.name.trim(), email: draft.email.trim() };
    if (draft.password) patch.password = draft.password;
    actions.updateProfile(patch);
    setDraft((d) => ({ ...d, password: '' }));
    setSaved(true);
  };

  return (
    <section className="card-a m-profile">
      <div className="m-profile-avatar" aria-hidden="true">{initial}</div>
      <form onSubmit={save} style={{ display: 'contents' }}>
        <div className="m-profile-fields">
          <label className="lbl"><span className="row-wrap" style={{ gap: 5 }}><Icon name="user" size={13} />Name</span>
            <input className="field" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Your name" autoComplete="name" /></label>
          <label className="lbl"><span className="row-wrap" style={{ gap: 5 }}><Icon name="mail" size={13} />Email</span>
            <input className="field" type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} placeholder="you@example.com" autoComplete="email" /></label>
          <label className="lbl"><span className="row-wrap" style={{ gap: 5 }}><Icon name="lock" size={13} />Password</span>
            <input className="field" type="password" value={draft.password} onChange={(e) => setDraft({ ...draft, password: e.target.value })} placeholder="Leave blank to keep current" autoComplete="new-password" /></label>
        </div>
        <div className="m-profile-actions">
          <button type="submit" className="btn btn-primary btn-sm" disabled={!valid || !dirty}>Save profile</button>
          {saved && <span className="m-profile-saved"><Icon name="check" size={14} strokeWidth={2.6} /> Saved</span>}
          {!valid && draft.email && <span className="hint" style={{ margin: 0 }}>That email doesn’t look right yet.</span>}
        </div>
      </form>
    </section>
  );
}

export default function SettingsPage() {
  const { albums, photos, comments, events, lobby, years, actions } = useLibrary();
  const { theme, setTheme } = useTheme();
  const { openUpload } = useUI();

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
          <p>Your profile, the theme, and the library underneath it all.</p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => openUpload({})}><Icon name="plus" size={16} strokeWidth={2.3} />Add photos</button>
      </header>

      <div className="manage-grid">
        <ProfileCard />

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
          <p className="card-sub">Everything in this browser, nothing in the cloud.</p>
          <dl className="stats">
            <div><dt>Events</dt><dd>{events.length}</dd></div>
            <div><dt>Years</dt><dd>{years.length}</dd></div>
            <div><dt>Photos</dt><dd>{photos.length}</dd></div>
            <div><dt>In lobby</dt><dd>{lobby.length}</dd></div>
          </dl>
          <div className="m-btns">
            <button type="button" className="btn btn-ghost btn-sm" onClick={exportJson}><Icon name="download" size={15} />Export JSON</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { if (window.confirm('Reset everything back to the demo library?')) actions.reset(); }}><Icon name="refresh" size={15} />Reset demo data</button>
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
