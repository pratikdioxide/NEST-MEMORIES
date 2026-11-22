'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import PhotoImg from '@/components/PhotoImg';
import { NestIllustration } from '@/components/Illustrations';
import { useLibrary } from '@/lib/store';
import { useUI } from '@/lib/ui';
import { TINTS, fmtRange, plural, seeded } from '@/lib/utils';

// Lay the events of one year across the width, zig-zagging between 2 (or 3) heights so every event fits on one screen.
function layout(n) {
  const levels = n > 8 ? [14, 50, 86] : n > 4 ? [26, 70] : [30, 68];
  const L = n > 8 ? 3 : 2;
  const step = n > 1 ? 100 / (n - 1) : 100;
  const w = n > 1 ? Math.max(8, L * step * 0.9) : 40;
  const nodes = Array.from({ length: n }, (_, i) => ({ x: n === 1 ? 50 : (i * 100) / (n - 1), y: levels[i % levels.length] }));
  return { nodes, w, dense: n > 7 };
}

function YearSection({ data, seen }) {
  const { byAlbum, photoMap } = useLibrary();
  const { openViewer } = useUI();
  const n = data.events.length;
  const { nodes, w, dense } = useMemo(() => layout(n), [n]);
  const specks = useMemo(() => {
    const r = seeded(data.year);
    return data.dayPhotos.slice(0, 14).map(({ photo, album }) => ({ photo, album, left: 3 + r() * 90, top: 14 + r() * 80, size: 36 + r() * 26, rot: -14 + r() * 28 }));
  }, [data]);
  const path = nodes.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join(' ');

  return (
    <section id={`y${data.year}`} data-year={data.year} className={`year ${seen ? 'seen' : ''}`}>
      <div className="trail-back">
        {specks.map(({ photo, album, left, top, size, rot }) => (
          <button key={photo.id} type="button" className="speck" style={{ left: `${left}%`, top: `${top}%`, width: size, height: size, transform: `rotate(${rot}deg)` }}
            onClick={() => { const list = byAlbum.get(album.id) || []; openViewer(list.map((p) => p.id), list.findIndex((p) => p.id === photo.id), { albumId: album.id }); }}
            aria-label={`Open a photo from ${album.title}`}>
            <PhotoImg photo={photo} />
          </button>
        ))}
      </div>

      <div className="year-tag"><strong>{data.year}</strong><small>{plural(n, 'event')}</small></div>

      <div className="year-stage" style={{ '--w': `${w}%` }}>
        {n > 1 && (
          <svg className="trail-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d={path} /></svg>
        )}
        {data.events.map((ev, i) => {
          const list = byAlbum.get(ev.id) || [];
          const cover = photoMap.get(ev.cover) || list[0];
          return (
            <Link key={ev.id} href={`/albums/${ev.id}`} className={`node ${dense ? 'dense' : ''} nr${i % 4}`}
              style={{ left: `${nodes[i].x}%`, top: `${nodes[i].y}%`, '--c': TINTS[ev.tint % 5], '--i': i }}>
              <span className="node-photo">{cover && <PhotoImg photo={cover} />}</span>
              <span className="node-title">{ev.title}</span>
              {!dense && <span className="node-meta">{fmtRange(ev.date, ev.endDate)}</span>}
            </Link>
          );
        })}
        {n === 0 && <p className="trail-empty">No events this year yet.</p>}
      </div>
    </section>
  );
}

export default function TimelinePage() {
  const { years } = useLibrary();
  const [active, setActive] = useState(null);
  const [seen, setSeen] = useState(() => new Set());

  useEffect(() => {
    const els = document.querySelectorAll('[data-year]');
    if (!els.length) return;
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting && e.intersectionRatio >= 0.35) {
          const y = Number(e.target.dataset.year);
          setActive(y);
          setSeen((s) => (s.has(y) ? s : new Set(s).add(y)));
        }
      });
    }, { threshold: [0.35, 0.6] });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [years.length]);

  const links = years.map((y) => <a key={y.year} href={`#y${y.year}`} className={active === y.year ? 'on' : ''} aria-label={`Jump to ${y.year}`}>{y.year}</a>);

  return (
    <div className="tl">
      <h1 className="sr-only">Timeline</h1>
      <nav className="year-bar" aria-label="Years">{links}</nav>
      <nav className="year-rail" aria-label="Years">{links}</nav>
      {years.map((y) => <YearSection key={y.year} data={y} seen={seen.has(y.year)} />)}
      <div className="tl-end">
        <NestIllustration className="tl-end-art" />
        <p>That’s where the nest began.</p>
      </div>
    </div>
  );
}
