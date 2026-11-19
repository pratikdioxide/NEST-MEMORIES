'use client';
import { useEffect, useRef, useState } from 'react';
import { Play, Search } from 'lucide-react';
import Viewer from './Viewer';
import { thumbUrl, type MediaItem } from '@/lib/media';
import { fmtDuration, monthLabel } from '@/lib/format';

type Props = {
  admin: boolean;
  album?: number;
  years?: { y: number; n: number }[];
  initialYear?: number | null;
  initialQ?: string;
  emptyText?: string;
};

export default function Gallery({ admin, album, years = [], initialYear = null, initialQ = '', emptyText }: Props) {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [year, setYear] = useState<number | null>(initialYear);
  const [q, setQ] = useState(initialQ);
  const [draft, setDraft] = useState(initialQ);
  const [open, setOpen] = useState<number | null>(null);
  const cursor = useRef<string | null>(null);
  const busy = useRef(false);
  const gen = useRef(0);
  const sentinel = useRef<HTMLDivElement>(null);

  async function load(reset: boolean) {
    if (busy.current && !reset) return;
    const g = reset ? ++gen.current : gen.current;
    busy.current = true;
    setLoading(true);
    setError('');
    const p = new URLSearchParams();
    if (album) p.set('album', String(album));
    if (year) p.set('year', String(year));
    if (q) p.set('q', q);
    if (!reset && cursor.current) p.set('cursor', cursor.current);
    try {
      const res = await fetch(`/api/media?${p}`);
      const d = await res.json();
      if (g !== gen.current) return;
      if (!res.ok) throw new Error(d.error || 'Could not load photos.');
      setItems((prev) => (reset ? d.items : [...prev, ...d.items]));
      cursor.current = d.nextCursor;
      setDone(!d.nextCursor);
    } catch (e: any) {
      if (g === gen.current) setError(e.message);
    } finally {
      if (g === gen.current) { busy.current = false; setLoading(false); }
    }
  }

  useEffect(() => { cursor.current = null; setDone(false); setItems([]); load(true); /* eslint-disable-next-line */ }, [year, q, album]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el || done || error) return;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting && !busy.current) load(false); }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line
  }, [items.length, done, error]);

  return (
    <>
      <div className="row" style={{ marginBottom: 8 }}>
        <form onSubmit={(e) => { e.preventDefault(); setQ(draft.trim()); }} className="row" style={{ flex: '1 1 220px' }}>
          <div className="search-pill" style={{ background: 'var(--frame)', flex: 1 }}>
            <Search size={16} aria-hidden />
            <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Search captions" aria-label="Search captions" />
          </div>
        </form>
      </div>
      {years.length > 0 && (
        <div className="row" style={{ marginBottom: 6 }} role="group" aria-label="Filter by year">
          <button className={`chip${year == null ? ' on' : ''}`} onClick={() => setYear(null)}>All years</button>
          {years.map((y) => (
            <button key={y.y} className={`chip${year === y.y ? ' on' : ''}`} onClick={() => setYear(y.y)}>{y.y}</button>
          ))}
        </div>
      )}

      {!items.length && !loading && !error && (
        <div className="empty">{emptyText || 'Nothing here yet.'}</div>
      )}
      {error && <p className="err" role="alert">{error} <button className="chip" onClick={() => load(false)}>Try again</button></p>}

      <Grid items={items} onOpen={setOpen} />

      {!done && <div ref={sentinel} className="sentinel">{loading ? 'Loading...' : ''}</div>}
      {open != null && (
        <Viewer
          items={items} index={open} admin={admin}
          onIndex={setOpen} onClose={() => setOpen(null)}
          onChanged={(n) => setItems((p) => p.map((x) => (x.id === n.id ? n : x)))}
          onDeleted={(id) => { setItems((p) => p.filter((x) => x.id !== id)); setOpen(null); }}
        />
      )}
    </>
  );
}

function Grid({ items, onOpen }: { items: MediaItem[]; onOpen: (i: number) => void }) {
  const groups: { label: string; list: { it: MediaItem; i: number }[] }[] = [];
  items.forEach((it, i) => {
    const label = monthLabel(it.takenAt);
    const g = groups[groups.length - 1];
    if (g && g.label === label) g.list.push({ it, i });
    else groups.push({ label, list: [{ it, i }] });
  });
  return (
    <>
      {groups.map((g) => (
        <section key={g.label + g.list[0].it.id}>
          <h2 className="month">{g.label}</h2>
          <div className="grid">
            {g.list.map(({ it, i }) => (
              <button key={it.id} className="tile" onClick={() => onOpen(i)} aria-label={it.caption || `Open ${it.kind}`}>
                <img src={thumbUrl(it.id)} alt="" loading="lazy" decoding="async" />
                {it.kind === 'video' && <span className="play"><Play size={11} aria-hidden /> {fmtDuration(it.duration)}</span>}
              </button>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
