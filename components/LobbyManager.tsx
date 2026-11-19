'use client';
import { useEffect, useRef, useState } from 'react';
import { Check, Maximize2, Play } from 'lucide-react';
import Viewer from './Viewer';
import { thumbUrl, type MediaItem } from '@/lib/media';
import { fmtDate } from '@/lib/format';

export default function LobbyManager({ albums }: { albums: { id: number; name: string }[] }) {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [albumId, setAlbumId] = useState('');
  const [date, setDate] = useState('');
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const cursor = useRef<string | null>(null);

  async function load(reset: boolean) {
    setLoading(true);
    const p = new URLSearchParams({ status: 'lobby' });
    if (!reset && cursor.current) p.set('cursor', cursor.current);
    const res = await fetch(`/api/media?${p}`);
    const d = await res.json();
    setLoading(false);
    if (!res.ok) return setMsg(d.error || 'Could not load the Lobby.');
    setItems((prev) => (reset ? d.items : [...prev, ...d.items]));
    cursor.current = d.nextCursor;
    setMore(!!d.nextCursor);
  }
  useEffect(() => { load(true); }, []);

  const toggle = (id: number) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const ids = Array.from(sel);

  async function act(kind: 'move' | 'delete') {
    setMsg('');
    if (kind === 'delete' && !confirm(`Delete ${ids.length} item(s) from Nest and the Telegram channel?`)) return;
    const body: Record<string, unknown> = { ids };
    if (kind === 'move') {
      body.albumId = Number(albumId);
      if (date) body.takenAt = `${date}T12:00:00.000Z`;
    }
    const res = await fetch('/api/media', { method: kind === 'move' ? 'PATCH' : 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return setMsg(d.error || 'Something went wrong.');
    setItems((p) => p.filter((x) => !sel.has(x.id)));
    setSel(new Set());
    setMsg(kind === 'move' ? 'Moved to the album.' : 'Deleted.');
  }

  return (
    <>
      {!items.length && !loading && <div className="empty">The Lobby is empty. Photos without an album wait here, including everything you post in the Telegram channel.</div>}
      <div className="row" style={{ marginBottom: 10 }}>
        {items.length > 0 && (
          <>
            <button className="chip" onClick={() => setSel(new Set(items.map((i) => i.id)))}>Select all</button>
            <button className="chip" onClick={() => setSel(new Set())}>Clear</button>
          </>
        )}
        {msg && <span className="muted" role="status">{msg}</span>}
      </div>
      <div className="grid">
        {items.map((it, i) => (
          <div key={it.id} style={{ position: 'relative' }}>
            <button className={`tile${sel.has(it.id) ? ' sel' : ''}`} style={{ width: '100%' }} onClick={() => toggle(it.id)} aria-pressed={sel.has(it.id)} aria-label={`Select ${it.kind} from ${fmtDate(it.takenAt)}`}>
              <img src={thumbUrl(it.id)} alt="" loading="lazy" />
              {it.kind === 'video' && <span className="play"><Play size={11} aria-hidden /> video</span>}
              {sel.has(it.id) && <span className="pick"><Check size={14} aria-hidden /></span>}
            </button>
            <button className="circ" style={{ position: 'absolute', left: 6, top: 6, width: 28, height: 28 }} aria-label="View large" onClick={() => setOpen(i)}><Maximize2 size={14} /></button>
          </div>
        ))}
      </div>
      {more && <p style={{ textAlign: 'center' }}><button className="btn soft" onClick={() => load(false)} disabled={loading}>{loading ? 'Loading...' : 'Load more'}</button></p>}

      {ids.length > 0 && (
        <div className="bulkbar">
          <b>{ids.length} selected</b>
          <select className="field" value={albumId} onChange={(e) => setAlbumId(e.target.value)} aria-label="Album">
            <option value="">Choose an album</option>
            {albums.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <input className="field" type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Photo date (leave empty to keep the current date)" title="Photo date (leave empty to keep the current date)" />
          <button className="btn" onClick={() => act('move')} disabled={!albumId}>Move to album</button>
          <button className="btn danger" onClick={() => act('delete')}>Delete</button>
        </div>
      )}
      {open != null && (
        <Viewer items={items} index={open} admin onIndex={setOpen} onClose={() => setOpen(null)}
          onChanged={(n) => setItems((p) => p.map((x) => (x.id === n.id ? n : x)))}
          onDeleted={(id) => { setItems((p) => p.filter((x) => x.id !== id)); setOpen(null); }} />
      )}
    </>
  );
}
