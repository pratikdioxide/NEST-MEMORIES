'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Inbox, Plus, Search, Sparkles } from 'lucide-react';
import Viewer from './Viewer';
import { fullUrl, thumbUrl, type MediaItem } from '@/lib/media';
import { fmtDate } from '@/lib/format';

type Album = { id: number; name: string; count: number; cover: number | null };
type Props = {
  quote: string;
  admin: boolean;
  hero: MediaItem[];
  albumNames: Record<number, string>;
  years: { y: number; n: number }[];
  albums: Album[];
  lobby: { count: number; thumbs: number[] } | null;
};

const SLIDE_MS = 6000;
// where each photo in the Lobby pile sits (percent of the card) and how it is tilted
const PILE = [
  { x: 4, y: 34, r: -9 }, { x: 52, y: 8, r: -6 }, { x: 32, y: 22, r: 5 },
  { x: 14, y: 52, r: 8 }, { x: 56, y: 40, r: -4 },
];

export default function HomeBento({ quote, admin, hero, albumNames, years, albums, lobby }: Props) {
  const [i, setI] = useState(0);
  const [viewer, setViewer] = useState<{ items: MediaItem[]; index: number } | null>(null);
  const cur = hero[i];
  const step = (d: number) => setI((n) => (n + d + hero.length) % hero.length);

  // The slideshow never stops. Using the arrows just restarts the 6 second timer.
  useEffect(() => {
    if (hero.length < 2 || viewer) return;
    const t = setTimeout(() => setI((n) => (n + 1) % hero.length), SLIDE_MS);
    return () => clearTimeout(t);
  }, [i, hero.length, viewer]);

  const title = (cur?.albumId && albumNames[cur.albumId]) || 'Memories';

  return (
    <div className="bento">
      <div className="b-main">
        <div className="hero">
          {cur ? (
            <>
              <img key={cur.id} className="hero-img" src={cur.kind === 'photo' ? fullUrl(cur.id) : thumbUrl(cur.id)} alt={cur.caption || title} />
              <div className="hero-shade" />
              <button className="hero-open" aria-label="Open this memory" onClick={() => setViewer({ items: hero, index: i })} />
            </>
          ) : (
            <div className="hero-empty">
              <Sparkles size={36} aria-hidden />
              <p style={{ margin: 0 }}>{admin ? 'No photos yet. Add the first memory.' : 'Photos will appear here soon.'}</p>
              {admin && <Link className="btn" href="/upload">Upload photos</Link>}
            </div>
          )}
          <div className="hero-name">
            <h1>{title}</h1>
            {cur && <span className="cap-chip">{cur.caption ? `${cur.caption} · ` : ''}{fmtDate(cur.takenAt)}</span>}
          </div>
          {hero.length > 1 && (
            <div className="hero-arrows">
              <button className="circ" onClick={() => step(-1)} aria-label="Previous photo"><ChevronLeft size={18} /></button>
              <button className="circ" onClick={() => step(1)} aria-label="Next photo"><ChevronRight size={18} /></button>
            </div>
          )}
          {quote && <p className="hero-quote">{quote}</p>}
        </div>

        <div className="years">
          <span className="ttl">Years</span>
          <div className="year-grid">
            {years.length ? years.map((y) => (
              <Link key={y.y} href={`/timeline?year=${y.y}`} className="chip" title={`${y.n} memories`}>{y.y}</Link>
            )) : <span className="muted" style={{ fontSize: 12 }}>No years yet</span>}
          </div>
        </div>
      </div>

      <div className="b-side">
        <form action="/timeline" className="search-pill">
          <Search size={16} aria-hidden />
          <input name="q" placeholder="Search memories" aria-label="Search memories" />
        </form>

        <div className="stack">
          {albums.slice(0, 3).map((a, k) => (
            <Link
              key={a.id}
              href={`/albums/${a.id}`}
              className="sc"
              style={{ backgroundImage: a.cover ? `url(${thumbUrl(a.cover)})` : undefined, top: `${k * 19}%`, zIndex: k + 1 }}
            >
              <span className="sc-chip">{a.name}<small>{a.count}</small></span>
            </Link>
          ))}
          {!albums.length && (
            <div className="stack-empty">
              {admin ? <>No albums yet.<br /><Link href="/albums" className="chip">Create an album</Link></> : 'Albums will appear here.'}
            </div>
          )}
        </div>

        <Link href={admin ? '/lobby' : '/albums'} className="lobby-card">
          <span className="ttl">{admin ? 'Lobby' : 'Albums'}</span>
          <span className="plus">{admin ? <Plus size={16} aria-hidden /> : <Inbox size={14} aria-hidden />}</span>
          {admin && lobby && lobby.thumbs.slice(0, 5).map((id, k) => (
            <span
              key={id}
              className="pile"
              style={{ left: `${PILE[k].x}%`, top: `${PILE[k].y}%`, transform: `rotate(${PILE[k].r}deg)`, zIndex: k + 1, backgroundImage: `url(${thumbUrl(id)})` }}
            />
          ))}
          {admin && lobby && <span className="count">{lobby.count ? `${lobby.count} waiting` : 'Nothing waiting'}</span>}
        </Link>
      </div>

      {viewer && (
        <Viewer items={viewer.items} index={viewer.index} admin={false} onIndex={(n) => setViewer({ ...viewer, index: n })} onClose={() => setViewer(null)} />
      )}
    </div>
  );
}