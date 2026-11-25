'use client';
import { useEffect, useRef, useState } from 'react';
import Icon from '../../components/Icon';
import SettingsSkeleton from '../../components/skeletons/SettingsSkeleton';
import UserCircle from '../../components/UserCircle';
import { useTheme } from '../../core/theme';
import { useSession, signOut } from '../../core/session';
import { isAdmin, USER_LIST } from '../../core/users';
import { initialOf, resizeImage, useProfiles } from '../../core/profiles';
import { useUI } from '../../core/ui';
import { useLibrary } from '../../core/store';
import { notify } from '../../core/toast';

/* Name, email and photo. Everyone edits their own; the admin can also edit Ashish. Saved in the database. */
function AccountCard() {
  const me = useSession();
  const { get, update } = useProfiles();
  const admin = isAdmin(me);
  const [targetId, setTargetId] = useState(me.id);
  const target = get(targetId);
  const [draft, setDraft] = useState({ name: target.name, email: target.email || '', image: target.image || '' });
  const [saved, setSaved] = useState(false);
  const [photoErr, setPhotoErr] = useState('');
  const fileRef = useRef(null);

  useEffect(() => { setDraft({ name: target.name, email: target.email || '', image: target.image || '' }); setSaved(false); }, [targetId, target.name, target.email, target.image]);
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 2600);
    return () => clearTimeout(t);
  }, [saved]);

  const emailOk = !draft.email || /^\S+@\S+\.\S+$/.test(draft.email.trim());
  const valid = draft.name.trim().length > 0 && emailOk;
  const dirty = draft.name.trim() !== target.name || draft.email.trim() !== (target.email || '') || draft.image !== (target.image || '');
  const editingOther = targetId !== me.id;

  const pickPhoto = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { setPhotoErr('Please choose an image file.'); return; }
    try {
      const image = await resizeImage(file, 256);
      setDraft((d) => ({ ...d, image }));
      setPhotoErr('');
    } catch (err) { setPhotoErr('Could not read that image. Try a JPG or PNG.'); }
  };

  const save = (e) => {
    e.preventDefault();
    if (!valid || !dirty) return;
    update(targetId, { name: draft.name.trim(), email: draft.email.trim(), image: draft.image });
    setSaved(true);
  };

  return (
    <section className="card-a m-profile m-account2">
      <span className={`ucircle xl u-${targetId} ${draft.image ? 'has-image' : ''}`} aria-hidden="true">{draft.image ? <img src={draft.image} alt="" draggable={false} /> : initialOf(draft.name)}</span>
      <form onSubmit={save} style={{ display: 'contents' }}>
        <div className="m-profile-body">
          <div className="m-account2-top">
            <div>
              <h2>{editingOther ? `${target.name}’s profile` : 'Your profile'}</h2>
              <p className="card-sub" style={{ marginBottom: 0 }}>{target.role === 'admin' ? 'Admin · you can see everything in the nest.' : 'Member · sees what they add.'}</p>
            </div>
            {admin && (
              <div className="seg" role="group" aria-label="Whose profile">
                {USER_LIST.map((u) => (
                  <button key={u.id} type="button" className={targetId === u.id ? 'on' : ''} aria-pressed={targetId === u.id} onClick={() => setTargetId(u.id)}>
                    <UserCircle user={u.id} size="xs" />{get(u.id).name}{u.id === me.id ? ' (you)' : ''}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="m-profile-fields m-profile-fields2">
            <label className="lbl"><span className="row-wrap" style={{ gap: 5 }}><Icon name="user" size={13} />Name</span>
              <input className="field" value={draft.name} maxLength={30} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Name" autoComplete="off" /></label>
            <label className="lbl"><span className="row-wrap" style={{ gap: 5 }}><Icon name="mail" size={13} />Email</span>
              <input className="field" type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} placeholder="name@example.com" autoComplete="off" /></label>
          </div>

          <div className="lbl" style={{ marginTop: 14 }}>
            <span className="row-wrap" style={{ gap: 5, color: 'var(--muted)' }}><Icon name="image" size={13} />Profile photo</span>
            <div className="photo-pick">
              <input ref={fileRef} type="file" accept="image/*" onChange={pickPhoto} className="sr-only" tabIndex={-1} aria-hidden="true" />
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => fileRef.current && fileRef.current.click()}><Icon name="upload" size={15} />{draft.image ? 'Change photo' : 'Upload photo'}</button>
              {draft.image && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setDraft({ ...draft, image: '' }); setPhotoErr(''); }}>Remove</button>}
              <span className="hint" style={{ margin: 0 }}>{photoErr || (editingOther ? `Photo shown for ${target.name}.` : 'Shown instead of your initial.')}</span>
            </div>
          </div>

          <div className="m-profile-actions">
            <button type="submit" className="btn btn-primary btn-sm" disabled={!valid || !dirty}>Save profile</button>
            {saved && <span className="m-profile-saved"><Icon name="check" size={14} strokeWidth={2.6} /> Saved</span>}
            {!emailOk && <span className="hint" style={{ margin: 0 }}>That email doesn’t look right yet.</span>}
            <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }} onClick={signOut}><Icon name="logout" size={16} />Sign out</button>
          </div>
          <p className="hint" style={{ marginTop: 10 }}>Saved to your nest, so it shows on every device.</p>
        </div>
      </form>
    </section>
  );
}

/* Change a password. Everyone changes their own (current password needed); the admin can also set Ashish's. */
function PasswordCard() {
  const me = useSession();
  const { get } = useProfiles();
  const admin = isAdmin(me);
  const [targetId, setTargetId] = useState(me.id);
  const [enabled, setEnabled] = useState(null); // null = still checking
  const [f, setF] = useState({ current: '', next: '', again: '' });
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null); // { ok, text }
  const own = targetId === me.id;
  const target = get(targetId);

  useEffect(() => {
    let live = true;
    fetch('/api/password').then((r) => r.json()).then((d) => { if (live) setEnabled(Boolean(d.enabled)); }).catch(() => { if (live) setEnabled(false); });
    return () => { live = false; };
  }, []);
  useEffect(() => { setF({ current: '', next: '', again: '' }); setMsg(null); }, [targetId]);
  useEffect(() => {
    if (msg) notify({ key: 'password', type: msg.ok ? 'success' : 'error', title: msg.ok ? 'Password updated' : 'Couldn’t update password', text: msg.text });
  }, [msg]);

  const tooShort = f.next.length > 0 && f.next.length < 8;
  const mismatch = f.again.length > 0 && f.next !== f.again;
  const ready = enabled && f.next.length >= 8 && f.next === f.again && (!own || f.current.length > 0) && !busy;

  const submit = async (e) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ userId: targetId, currentPassword: own ? f.current : undefined, newPassword: f.next }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setF({ current: '', next: '', again: '' });
        setMsg({ ok: true, text: own ? 'Password updated. Use it next time you sign in.' : `${target.name}’s password was updated. They use it next time they sign in.` });
      } else {
        setMsg({ ok: false, text: data.error || 'Could not update the password.' });
      }
    } catch (err) {
      setMsg({ ok: false, text: 'No connection. Try again.' });
    }
    setBusy(false);
  };

  const field = (key, label, auto) => (
    <label className="lbl"><span className="row-wrap" style={{ gap: 5 }}><Icon name="lock" size={13} />{label}</span>
      <input className="field" type={show ? 'text' : 'password'} value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} autoComplete={auto} /></label>
  );

  return (
    <section className="card-a m-pw">
      <div className="m-account2-top">
        <div>
          <h2>Password</h2>
          <p className="card-sub" style={{ marginBottom: 0 }}>{own ? 'Change the password you sign in with.' : `Set a new password for ${target.name}. You don’t need their current one.`}</p>
        </div>
        {admin && (
          <div className="seg" role="group" aria-label="Whose password">
            {USER_LIST.map((u) => (
              <button key={u.id} type="button" className={targetId === u.id ? 'on' : ''} aria-pressed={targetId === u.id} onClick={() => setTargetId(u.id)}>
                <UserCircle user={u.id} size="xs" />{get(u.id).name}{u.id === me.id ? ' (you)' : ''}
              </button>
            ))}
          </div>
        )}
      </div>

      <form onSubmit={submit}>
        <div className={`m-pw-fields ${own ? 'own' : ''}`}>
          {own && field('current', 'Current password', 'current-password')}
          {field('next', 'New password', 'new-password')}
          {field('again', 'Repeat new password', 'new-password')}
        </div>
        <div className="m-profile-actions">
          <button type="submit" className="btn btn-primary btn-sm" disabled={!ready}>{busy ? 'Saving…' : 'Update password'}</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShow((v) => !v)} aria-pressed={show}><Icon name={show ? 'eyeoff' : 'eye'} size={15} />{show ? 'Hide' : 'Show'}</button>
          {tooShort && <span className="hint" style={{ margin: 0 }}>Use at least 8 characters.</span>}
          {mismatch && <span className="hint" style={{ margin: 0 }}>The two new passwords don’t match.</span>}
        </div>
      </form>
    </section>
  );
}

/* Skeleton until the library has loaded, then the real page (kept apart so the page's own hooks only run once there is data). */
export default function SettingsPage() {
  const { ready } = useLibrary();
  return ready ? <SettingsContent /> : <SettingsSkeleton />;
}

function SettingsContent() {
  const { theme, setTheme } = useTheme();
  const { openUpload } = useUI();

  return (
    <div className="manage">
      <header className="ap-head">
        <div>
          <p className="eyebrow">Your nest</p>
          <h1>Settings</h1>
          <p>Your profile, your password and the theme.</p>
        </div>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => openUpload({})}><Icon name="plus" size={16} strokeWidth={2.3} />Add photos</button>
      </header>

      <div className="manage-grid">
        <AccountCard />
        <PasswordCard />

        <section className="card-a m-appearance">
          <h2>Appearance</h2>
          <p className="card-sub">A clean light theme, or the dark version.</p>
          <div className="seg" role="radiogroup" aria-label="Theme">
            <button type="button" role="radio" aria-checked={theme === 'light'} className={theme === 'light' ? 'on' : ''} onClick={() => setTheme('light')}><Icon name="sun" size={16} />Light</button>
            <button type="button" role="radio" aria-checked={theme === 'dark'} className={theme === 'dark' ? 'on' : ''} onClick={() => setTheme('dark')}><Icon name="moon" size={16} />Dark</button>
          </div>
        </section>
      </div>
    </div>
  );
}