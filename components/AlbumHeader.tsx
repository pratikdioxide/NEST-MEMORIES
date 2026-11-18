'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Pencil } from 'lucide-react';
import { fmtDate } from '@/lib/format';

type Album = { id: number; name: string; date: string; createdAt: string; count: number };

export default function AlbumHeader({ album, admin }: { album: Album; admin: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(album.name);
  const [date, setDate] = useState(album.date);
  const [apply, setApply] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    const res = await fetch(`/api/albums/${album.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, date, applyToPhotos: apply }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setErr(d.error || 'Could not save.');
    setEditing(false);
    setApply(false);
    router.refresh();
  }

  return (
    <div style={{ marginBottom: 16 }}>
      <div className="page-head" style={{ marginBottom: 6 }}>
        <div>
          <h1>{album.name}</h1>
          <p className="muted">
            Album date: <b style={{ color: 'var(--ink)' }}>{fmtDate(`${album.date}T00:00:00Z`)}</b>
            {' · '}{album.count} {album.count === 1 ? 'photo' : 'photos'}
            {' · '}Made on {fmtDate(album.createdAt)}
          </p>
        </div>
        {admin && (
          <button className="btn soft sm" onClick={() => { setEditing((v) => !v); setName(album.name); setDate(album.date); }}>
            <Pencil size={14} aria-hidden /> {editing ? 'Cancel' : 'Edit album'}
          </button>
        )}
      </div>

      {admin && editing && (
        <form onSubmit={save} className="edit-box">
          <input className="field" style={{ flex: '1 1 200px', width: 'auto' }} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} aria-label="Album name" />
          <input className="field" style={{ width: 170 }} type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Album date" />
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
            <input type="checkbox" checked={apply} onChange={(e) => setApply(e.target.checked)} />
            Also set this date on every photo in the album
          </label>
          <button className="btn" disabled={busy || !name.trim() || !date}>{busy ? 'Saving...' : 'Save'}</button>
          {err && <p className="err" role="alert" style={{ width: '100%' }}>{err}</p>}
        </form>
      )}
    </div>
  );
}
