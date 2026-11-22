'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Icon from '@/components/Icon';
import PhotoImg from '@/components/PhotoImg';
import { NestIllustration } from '@/components/Illustrations';
import { useLibrary } from '@/lib/store';
import { useUI } from '@/lib/ui';
import { fmtDate, monthOf, plural } from '@/lib/utils';

/* A fixed scrapbook rhythm: sizes and tilts repeat so a year always feels composed. */
const PATTERN = [
  { span: 7, tilt: -1.2, lift: 0 },
  { span: 5, tilt: 1.4, lift: 14 },
  { span: 4, tilt: 1.0, lift: 0 },
  { span: 8, tilt: -0.8, lift: 10 },
  { span: 5, tilt: 1.6, lift: 0 },
  { span: 7, tilt: -1.4, lift: 8 },
];

function YearSection({ data }) {
  const { byAlbum, photoMap } = useLibrary();
  const { openViewer } = useUI();
  const [showAll, setShowAll] = useState(false);
  const evs = useMemo(() => [...data.events].sort((a, b) => a.date.localeCompare(b.date)), [data.events]);
  const dayPhotos = data.dayPhotos;
  const dayIds = useMemo(() => dayPhotos.map((d) => d.photo.id), [dayPhotos]);
  const shownDays = showAll ? dayPhotos : dayPhotos.slice(0, 12);

  const months = useMemo(() => [...new Set(evs.map((e) => monthOf(e.date)))], [evs]);
  const lead = evs.length ? `The year of ${evs.reduce((best, ev) => {
    const n = (byAlbum.get(ev.id) || []).length;
    return n > best.n ? { n, title: ev.title } : best;
  }, { n: -1, title: evs[0].title }).title}` : 'A quiet year, mostly days';

  return (
    <section id={`y${data.year}`} data-year={data.year} className="year">
      <header className="year-head">
        <div className="year-title">
          <p className="eyebrow">Chapter</p>
          <h2 className="year-num">{String(data.year).slice(0, 2)}<em>{String(data.year).slice(2)}</em></h2>
        </div>
        <div className="year-meta">
          <strong>{lead}</strong>
          <p>{months.length ? `${months[0]} – ${months[months.length - 1]}` : 'all year long'} · {plural(evs.length, 'event')} · {plural(dayPhotos.length, 'loose photo')}</p>
        </div>
      </header>

      {evs.length ? (
        <div className="year-grid">
          {evs.map((ev, i) => {
            const list = byAlbum.get(ev.id) || [];
            const cover = photoMap.get(ev.cover) || list[0];
            const p = PATTERN[i % PATTERN.length];
            const portrait = cover && cover.h > cover.w;
            return (
              <Link key={ev.id} href={`/albums/${ev.id}`} className={`ycard ${portrait ? 'portrait' : ''}`}
                style={{ '--span': p.span, '--tilt': `${p.tilt}deg`, '--lift': `${p.lift}px`, '--ar': portrait ? '3 / 4' : '4 / 3' }}>
                <span className="ycard-img">{cover ? <PhotoImg photo={cover} /> : null}</span>
                <span className="ycard-cap">
                  <span className="k">
                    <span className="when">{fmtDate(ev.date, false)}</span>
                    <span className="name">{ev.title}</span>
                  </span>
                  <span className="cnt">{plural(list.length, 'photo')}</span>
                </span>
              </Link>
            );
          })}
        </div>
      ) : (
        <p className="year-empty">No events this year — only quiet days.</p>
      )}

      {dayPhotos.length > 0 && (
        <div className="year-days-block">
          <div className="days-head">
            <h3>The days in between</h3>
            <span>{plural(dayPhotos.length, 'photo')} uploaded without an event</span>
            {dayPhotos.length > 12 && (
              <button type="button" className="btn btn-quiet btn-sm" style={{ marginLeft: 'auto' }} onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Show fewer' : `Show all ${dayPhotos.length}`}
              </button>
            )}
          </div>
          <div className="days-grid">
            {shownDays.map(({ photo, album }) => (
              <button key={photo.id} type="button" className="day-card"
                onClick={() => openViewer(dayIds, dayIds.indexOf(photo.id), { albumId: album.id })}
                aria-label={`Open ${album.title} photo from ${fmtDate(photo.takenAt)}`}>
                <PhotoImg photo={photo} />
                <span>{fmtDate(photo.takenAt, false)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {evs.length === 0 && dayPhotos.length === 0 && <p className="year-empty">Nothing archived yet for {data.year}.</p>}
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
      entries.forEach((e) => {
        if (e.isIntersecting) setActive(Number(e.target.dataset.year));
      });
    }, { rootMargin: '-45% 0px -45% 0px' });
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [years.length]);

  const links = years.map((y) => <a key={y.year} href={`#y${y.year}`} className={active === y.year ? 'on' : ''} aria-label={`Jump to ${y.year}`}>{y.year}</a>);

  return (
    <div className="tl">
      <header className="ap-head">
        <div>
          <p className="eyebrow">The story so far</p>
          <h1>Timeline</h1>
          <p>A yearbook, one chapter at a time — the events first, then all the days in between.</p>
        </div>
        <div className="row-wrap" style={{ gap: 8 }}>
          <Link href="/photos" className="btn btn-ghost btn-sm"><Icon name="grid" size={15} />All photos</Link>
          <Link href="/events" className="btn btn-primary btn-sm">Events<Icon name="arrow" size={15} strokeWidth={2.2} /></Link>
        </div>
      </header>

      <nav className="year-bar" aria-label="Years">{links}</nav>
      <nav className="year-rail" aria-label="Years">{links}</nav>
      {years.map((y) => <YearSection key={y.year} data={y} />)}
      <div className="tl-end">
        <NestIllustration className="tl-end-art" />
        <p>That’s where the nest began.</p>
      </div>
    </div>
  );
}
