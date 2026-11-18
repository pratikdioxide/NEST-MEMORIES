'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

export function LoginForm() {
  const router = useRouter();
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: pw }),
    });
    const d = await res.json().catch(() => ({}));
    if (res.ok) {
      router.replace('/');
      router.refresh();
    } else {
      setErr(d.error || 'Could not log in.');
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <label className="sr" htmlFor="pw">Password</label>
      <input id="pw" className="field" type="password" placeholder="Family password" autoComplete="current-password"
        value={pw} onChange={(e) => setPw(e.target.value)} style={{ textAlign: 'center' }} autoFocus />
      <p className="err" role="alert">{err}</p>
      <button className="btn" disabled={busy || !pw}>{busy ? 'Opening...' : 'Come in'}</button>
    </form>
  );
}

export function AlbumCreate() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    const res = await fetch('/api/albums', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }),
    });
    const d = await res.json().catch(() => ({}));
    if (res.ok) { setName(''); router.refresh(); } else setErr(d.error || 'Could not create the album.');
  }
  return (
    <form onSubmit={submit} className="row">
      <input className="field" style={{ width: 220 }} placeholder="New album name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
      <button className="btn soft" disabled={!name.trim()}>Create album</button>
      {err && <p className="err">{err}</p>}
    </form>
  );
}

export function TributeForm({ maxChars }: { maxChars: number }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    const res = await fetch('/api/tributes', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, message }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok) { setMessage(''); router.refresh(); } else setErr(d.error || 'Could not save your tribute.');
  }
  return (
    <form onSubmit={submit} className="card" style={{ background: 'var(--frame)', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <input className="field" placeholder="Your name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
      <textarea className="field" placeholder="Write a few words..." maxLength={maxChars} value={message} onChange={(e) => setMessage(e.target.value)} />
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="muted" style={{ fontSize: 13 }}>{message.length}/{maxChars}</span>
        <button className="btn" disabled={busy || !name.trim() || !message.trim()}>{busy ? 'Saving...' : 'Leave tribute'}</button>
      </div>
      <p className="err" role="alert">{err}</p>
    </form>
  );
}
