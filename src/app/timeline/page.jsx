'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import PhotoImg from '@/components/PhotoImg';
import { NestIllustration, Portal, Squiggle } from '@/components/Illustrations';
import { useLibrary } from '@/lib/store';
import { useUI } from '@/lib/ui';
import { TINTS, fmtRange, monthOf, plural, seeded } from '@/lib/utils';

const xAt = (i) => (i % 2 ? 72 : 28);

function trailPath(n) {
  const pts = [[50, 0]];
  for (let i = 0; i < n; i++) pts.push([xAt(i), (i + 0.5) * 100]);
  pts.push([50, n * 100]);
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let k = 1; k < pts.length; k++) {
    const [x0, y0] = pts[k - 1];
    const [x1, y1] = pts[k];
    const my = (y0 + y1) / 2;
    d += ` C${x0},${my} ${x1},${my} ${x1},${y1}`;
  }
  return d;
}
const BLOBS = ['38% 62% 55% 45% / 48% 40% 60% 52%', '60% 40% 38% 62% / 55% 55% 45% 45%', '46% 54% 62% 38% / 40% 60% 40% 60%', '55% 45% 45% 55% / 62% 38% 62% 38%'];

function YearSection({ data, depth }) {
  const { byAlbum, photoMap } = useLibrary();
  const { openViewer } = useUI();
  const n = data.events.length;
  const scatter = useMemo(() => {
    const r = seeded(data.year);
    return data.dayPhotos.slice(0, 16).map(({ photo, album }) => ({
      photo, album, left: 4 + r() * 88, top: 3 + r() * 92, size: 52 + r() * 40, rot: -14 + r() * 28,
    }));
  }, [data]);

  return (
    <section id={`y${data.year}`} className="year" data-year={data.year} style={{ '--depth': depth }}>
      <Portal year={data.year} count={n} />
      <div className="trail" style={{ '--rows': Math.max(n, 1) }}>
        <div className="trail-back">
          {scatter.map(({ photo, album, left, top, size, rot }) => (
            <button key={photo.id} type="button" className="speck" style={{ left: `${left}%`, top: `${top}%`, width: size, height: size, transform: `rotate(${rot}deg)` }}
              onClick={() => { const list = byAlbum.get(album.id) || []; openViewer(list.map((p) => p.id), list.findIndex((p) => p.id === photo.id), { albumId: album.id }); }}
              aria-label={`Open a photo from ${album.title}`}>
              <PhotoImg photo={photo} />
            </button>
          ))}
        </div>
        <svg className="trail-line" viewBox={`0 0 100 ${Math.max(n, 1) * 100}`} preserveAspectRatio="none" aria-hidden="true">
          <path d={trailPath(n)} />
        </svg>
        {data.events.map((ev, i) => {
          const list = byAlbum.get(ev.id) || [];
          const cover = photoMap.get(ev.cover) || list[0];
          const top = ((i + 0.5) / n) * 100;
          return (
            <div key={ev.id}>
              <span className="month" style={{ left: `${100 - xAt(i)}%`, top: `${top}%` }}>{monthOf(ev.date)}</span>
              <Link href={`/albums/${ev.id}`} className="node" style={{ left: `${xAt(i)}%`, top: `${top}%`, '--c': TINTS[ev.tint % 5], '--blob': BLOBS[i % 4] }}>
                <span className="node-photo">{cover && <PhotoImg photo={cover} />}</span>
                <span className="node-title">{ev.title}</span>
                <span className="node-meta">{fmtRange(ev.date, ev.endDate)} · {plural(list.length, 'photo')}</span>
              </Link>
            </div>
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

  useEffect(() => {
    const els = document.querySelectorAll('[data-year]');
    if (!els.length) return;
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) setActive(Number(e.target.dataset.year)); });
    }, { rootMargin: '-35% 0px -55% 0px' });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [years.length]);

  return (
    <div className="tl">
      <header className="page-head">
        <h1>Timeline</h1>
        <p>Newest year on top. Keep scrolling to travel further back.</p>
        <Squiggle className="squiggle" />
      </header>

      <nav className="year-bar" aria-label="Years">
        {years.map((y) => (
          <a key={y.year} href={`#y${y.year}`} className={active === y.year ? 'on' : ''}>{y.year}</a>
        ))}
      </nav>

      {years.map((y, i) => <YearSection key={y.year} data={y} depth={years.length > 1 ? i / (years.length - 1) : 0} />)}

      <div className="tl-end">
        <NestIllustration className="tl-end-art" />
        <p>That’s where the nest began.</p>
      </div>
    </div>
  );
}
