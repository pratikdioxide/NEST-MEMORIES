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
  const today = new Date().toISOString().slice(0, 10);
  const [name, setName] = useState('');
  const [date, setDate] = useState(today);
  const [err, setErr] = useState('');
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    const res = await fetch('/api/albums', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, date }),
    });
    const d = await res.json().catch(() => ({}));
    if (res.ok) { setName(''); setDate(today); router.refresh(); } else setErr(d.error || 'Could not create the album.');
  }
  return (
    <form onSubmit={submit} className="row">
      <input className="field" style={{ width: 200 }} placeholder="New album name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} aria-label="Album name" />
      <input className="field" style={{ width: 160 }} type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Album date" />
      <button className="btn soft" disabled={!name.trim() || !date}>Create album</button>
      {err && <p className="err">{err}</p>}
    </form>
  );
}
