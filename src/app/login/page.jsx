'use client';
import { useState } from 'react';
import Icon from '../../components/Icon';
import UserCircle from '../../components/UserCircle';
import { USER_LIST, USERS } from '../../core/users';

export default function LoginPage() {
  const [user, setUser] = useState('pratik');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user, password }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || 'Could not sign in. Try again.'); setBusy(false); return; }
      const next = new URLSearchParams(window.location.search).get('next');
      window.location.assign(next && next.startsWith('/') && !next.startsWith('//') ? next : '/');
    } catch (err) {
      setError('No connection. Check your internet and try again.');
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <form className="auth-card" onSubmit={submit} noValidate>
        <span className="logo auth-logo" aria-hidden="true" />
        <h1>Welcome back</h1>
        <p className="auth-sub">Sign in to open your nest.</p>

        <div className="auth-users" role="radiogroup" aria-label="Who is signing in?">
          {USER_LIST.map((u) => (
            <button key={u.id} type="button" role="radio" aria-checked={user === u.id} className={`auth-user ${user === u.id ? 'on' : ''}`}
              onClick={() => { setUser(u.id); setError(''); }}>
              <UserCircle user={u} size="xl" />
              <span>{u.name}</span>
            </button>
          ))}
        </div>

        <label className="lbl auth-field">
          <span>Password for {USERS[user].name}</span>
          <span className="auth-input">
            <input className="field" type={show ? 'text' : 'password'} value={password} onChange={(e) => { setPassword(e.target.value); setError(''); }}
              autoComplete="current-password" autoFocus aria-invalid={Boolean(error)} aria-describedby={error ? 'auth-err' : undefined} />
            <button type="button" className="auth-eye" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
              <Icon name={show ? 'eyeoff' : 'eye'} size={18} />
            </button>
          </span>
        </label>

        {error && <p className="form-msg" id="auth-err" role="alert">{error}</p>}

        <button type="submit" className="btn btn-primary btn-lg auth-submit" disabled={busy || !password}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  );
}
