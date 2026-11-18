'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Inbox, Pause, Play, Plus, Search, Send, Sparkles } from 'lucide-react';
import Viewer from './Viewer';
import { fullUrl, thumbUrl, type MediaItem } from '@/lib/media';
import { fmtDate } from '@/lib/format';

type Props = {
  site: { name: string; person: string; dates: string; quote: string };
  admin: boolean;
  hero: MediaItem[];
  years: { y: number; n: number }[];
  stack: { label: string; item: MediaItem }[];
  lobby: { count: number; thumbs: number[] } | null;
};

const SHADES = ['#B9D3EC', '#D3E6F6', '#F7FBFF'];

export default function HomeBento({ site, admin, hero, years, stack, lobby }: Props) {
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [viewer, setViewer] = useState<{ items: MediaItem[]; index: number } | null>(null);
  const cur = hero[i];

  useEffect(() => {
    if (!playing || hero.length < 2 || viewer) return;
    const t = setInterval(() => setI((n) => (n + 1) % hero.length), 6000);
    return () => clearInterval(t);
  }, [playing, hero.length, viewer]);

  const step = (d: number) => setI((n) => (n + d + hero.length) % hero.length);

  return (
    <div className="bento">
      <div className="b-main">
        <div className="hero">
          {cur ? (
            <>
              <img className="hero-img" src={cur.kind === 'photo' ? fullUrl(cur.id) : thumbUrl(cur.id)} alt={cur.caption || 'A memory'} />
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
            <h1>{site.person}</h1>
            {site.dates && <p className="muted">{site.dates}</p>}
            {cur && <span className="cap-chip">{cur.caption ? `${cur.caption} · ` : ''}{fmtDate(cur.takenAt)}</span>}
          </div>
          {hero.length > 1 && (
            <div className="hero-arrows">
              <button className="circ" onClick={() => step(-1)} aria-label="Previous photo"><ChevronLeft size={18} /></button>
              <button className="circ" onClick={() => step(1)} aria-label="Next photo"><ChevronRight size={18} /></button>
            </div>
          )}
          <p className="hero-quote">{site.quote}</p>
          <Link href="/tributes" className="tribute-pill">
            <b><Sparkles size={15} aria-hidden /></b>
            <span>Write a tribute...</span>
            <Send size={16} aria-hidden />
          </Link>
        </div>
        {hero.length > 1 && (
          <button className="notch" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause slideshow' : 'Play slideshow'} title={playing ? 'Pause slideshow' : 'Play slideshow'}>
            {playing ? <Pause size={18} /> : <Play size={18} />}
          </button>
        )}
        <div className="years">
          <span className="ttl">Years</span>
          <div className="year-grid">
            {years.length ? years.map((y) => (
              <Link key={y.y} href={`/timeline?year=${y.y}`} className="chip" title={`${y.n} memories`}>{y.y}</Link>
            )) : <span className="muted" style={{ fontSize: 13 }}>No years yet</span>}
          </div>
        </div>
      </div>

      <div className="b-side">
        <form action="/timeline" className="search-pill">
          <Search size={16} aria-hidden />
          <input name="q" placeholder="Search memories" aria-label="Search memories" />
        </form>

        <div className="stack">
          {stack.slice(0, 3).map((s, k) => (
            <button key={s.label} className="sc" style={{ background: SHADES[k], top: `${k * 19}%`, zIndex: k + 1 }} onClick={() => setViewer({ items: [s.item], index: 0 })}>
              <img className="th" src={thumbUrl(s.item.id)} alt="" />
              <span><b>{s.label}</b><small>{s.item.caption || fmtDate(s.item.takenAt)}</small></span>
            </button>
          ))}
          {!stack.length && <div className="muted" style={{ padding: 14 }}>Memories will be suggested here.</div>}
        </div>

        <Link href={admin ? '/lobby' : '/albums'} className="lobby-card">
          <span className="ttl">{admin ? 'Lobby' : 'Albums'}</span>
          <span className="plus">{admin ? <Plus size={16} aria-hidden /> : <Inbox size={14} aria-hidden />}</span>
          {admin && lobby && <span className="count">{lobby.count} waiting</span>}
          {admin && lobby && lobby.thumbs.slice(0, 3).map((id, k) => (
            <span key={id} className="fan" style={{ backgroundImage: `url(${thumbUrl(id)})`, transform: `rotate(${[-34, -17, 0][k]}deg)` }} />
          ))}
        </Link>
      </div>

      {viewer && (
        <Viewer items={viewer.items} index={viewer.index} admin={false} onIndex={(n) => setViewer({ ...viewer, index: n })} onClose={() => setViewer(null)} />
      )}
    </div>
  );
}
