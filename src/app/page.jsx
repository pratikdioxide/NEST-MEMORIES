'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Icon from '@/components/Icon';
import PhotoImg from '@/components/PhotoImg';
import { NestIllustration } from '@/components/Illustrations';
import { useLibrary } from '@/lib/store';
import { useUI } from '@/lib/ui';
import { MONTHS, fmtDate, fmtRange, monthOf, plural, yearOf } from '@/lib/utils';

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Late night';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  if (h < 21) return 'Good evening';
  return 'Good night';
}

/* A calm, Google-Photos style river of every photo, newest first. */
function AllPhotosStrip({ photos, onOpen }) {
  const years = useMemo(() => [...new Set(photos.map((p) => yearOf(p.takenAt)))].sort((a, b) => b - a), [photos]);
  const [year, setYear] = useState('all');
  const shown = useMemo(() => (year === 'all' ? photos : photos.filter((p) => yearOf(p.takenAt) === year)), [photos, year]);
  const LIMIT = 18;
  const [limit, setLimit] = useState(LIMIT);
  useEffect(() => setLimit(LIMIT), [year]);
  const slice = shown.slice(0, limit);
  const shownIds = useMemo(() => shown.map((p) => p.id), [shown]);

  return (
    <section className="allphotos card-a">
      <div className="card-head">
        <div>
          <h2>All photos</h2>
          <small>{plural(photos.length, 'photo')} across {plural(years.length, 'year')}</small>
        </div>
        <div className="row-wrap" style={{ gap: 8 }}>
          <Link href="/photos" className="link-quiet">By date</Link>
          <Link href="/photos" className="chip chip-link"><Icon name="arrow" size={14} strokeWidth={2.2} />Open</Link>
        </div>
      </div>

      <div className="ap-years" role="tablist" aria-label="Filter by year">
        <button type="button" role="tab" aria-selected={year === 'all'} className={`ap-year ${year === 'all' ? 'on' : ''}`} onClick={() => setYear('all')}>All</button>
        {years.map((y) => (
          <button key={y} type="button" role="tab" aria-selected={year === y} className={`ap-year ${year === y ? 'on' : ''}`} onClick={() => setYear(y)}>{y}</button>
        ))}
      </div>

      <div className="ap-grid">
        {slice.map((p) => {
          const i = shownIds.indexOf(p.id);
          return (
            <button key={p.id} type="button" className="ap-cell" onClick={() => onOpen(shownIds, i)} aria-label={`Open photo from ${fmtDate(p.takenAt)}`}>
              <PhotoImg photo={p} />
              <span className="ap-cell-time">{fmtDate(p.takenAt)}</span>
            </button>
          );
        })}
      </div>

      {shown.length > limit && (
        <div className="ap-foot">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLimit((l) => l + 24)}>
            Show more <span style={{ color: 'var(--muted)' }}>({shown.length - limit})</span>
          </button>
        </div>
      )}
      {shown.length === 0 && <p className="hint">No photos in {year} yet.</p>}
    </section>
  );
}

export default function HomePage() {
  const { events, sorted, byAlbum, lobby, photos, profile } = useLibrary();
  const { openViewer } = useUI();

  const slides = useMemo(() => {
    const out = [];
    for (const ev of events.slice(0, 6)) {
      const list = byAlbum.get(ev.id) || [];
      if (!list.length) continue;
      const cover = list.find((p) => p.id === ev.cover);
      const photo = cover && cover.w >= cover.h ? cover : list.find((p) => p.w >= p.h) || list[0];
      out.push({ album: ev, photo, list });
    }
    return out;
  }, [events, byAlbum]);

  const [cur, setCur] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [hold, setHold] = useState(false);
  useEffect(() => {
    if (!playing || hold || slides.length < 2) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setCur((c) => (c + 1) % slides.length), 5600);
    return () => clearInterval(t);
  }, [playing, hold, slides.length]);

  const idx = slides.length ? cur % slides.length : 0;
  const s = slides[idx];
  const go = (d) => setCur((c) => (c + d + slides.length) % slides.length);
  const recent = sorted.slice(0, 4);
  const fan = lobby.slice(0, 3);

  const allPhotos = useMemo(
    () => [...photos].sort((a, b) => b.takenAt.localeCompare(a.takenAt)),
    [photos]
  );
  const ids = useMemo(() => allPhotos.map((p) => p.id), [allPhotos]);

  const now = new Date();
  const monthLabel = MONTHS[now.getMonth()];
  const first = profile?.name?.trim()?.split(' ')[0] || 'Pratik';

  return (
    <div className="home">
      <div className="home-main">
        <header className="home-intro">
          <div>
            <p className="eyebrow">{greeting()}, {first}</p>
            <h1>A few thousand <em>small moments</em></h1>
            <p>{monthLabel} {now.getFullYear()} · {plural(photos.length, 'photo')} in the nest</p>
          </div>
          <Link href="/events" className="btn btn-primary">Browse events<Icon name="arrow" size={16} strokeWidth={2.2} /></Link>
        </header>

        <div className="stage" onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
          {slides.map((sl, i) => (
            <button key={sl.album.id} type="button" className={`slide ${i === idx ? 'on' : ''}`} tabIndex={i === idx ? 0 : -1} aria-hidden={i !== idx}
              onClick={() => openViewer(sl.list.map((p) => p.id), sl.list.findIndex((p) => p.id === sl.photo.id), { albumId: sl.album.id })}
              aria-label={`Open ${sl.album.title}`}>
              <PhotoImg photo={sl.photo} full eager={i === 0} alt={sl.album.title} />
            </button>
          ))}
          {!s && <div className="stage-empty"><NestIllustration /><p>Add your first event to fill this stage.</p></div>}
          {s && (
            <>
              <div className="stage-shade" />
              <div className="stage-title">
                <span className="eyebrow" style={{ color: 'rgba(255,255,255,0.82)' }}>Featured event</span>
                <p style={{ marginTop: 8 }} aria-live="polite">{s.album.title}</p>
              </div>
              <div className="stage-chips">
                <span className="chip chip-white"><Icon name="calendar" size={13} />{fmtRange(s.album.date, s.album.endDate)}</span>
                <span className="chip chip-white">{plural(s.list.length, 'photo')}</span>
                <Link href={`/albums/${s.album.id}`} className="chip chip-sun">Open event <Icon name="arrow" size={13} strokeWidth={2.4} /></Link>
              </div>
              <div className="stage-rail" role="tablist" aria-label="Slides">
                {slides.map((sl, i) => (
                  <button key={sl.album.id} type="button" role="tab" aria-selected={i === idx} className={i === idx ? 'on' : ''} onClick={() => setCur(i)} aria-label={sl.album.title}>
                    <PhotoImg photo={sl.photo} />
                  </button>
                ))}
              </div>
              <div className="stage-ctrl">
                <button type="button" className="ctrl" onClick={() => go(-1)} aria-label="Previous slide"><Icon name="left" size={18} strokeWidth={2.4} /></button>
                <button type="button" className="ctrl ctrl-main" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause slideshow' : 'Play slideshow'}><Icon name={playing ? 'pause' : 'play'} size={16} /></button>
                <button type="button" className="ctrl" onClick={() => go(1)} aria-label="Next slide"><Icon name="right" size={18} strokeWidth={2.4} /></button>
              </div>
            </>
          )}
        </div>

        <p className="home-note">
          <span className="home-note-kicker">In the frame</span>
          {s ? <span>“{s.album.description || s.album.title}”</span> : <span>A quiet place for the photos that matter.</span>}
          {s && <span className="home-note-meta">{s.album.type === 'event' ? 'Event' : 'Random day'} · {fmtDate(s.album.date)}</span>}
        </p>
      </div>

      <aside className="home-side">
        <section className="recent card-a">
          <div className="card-head">
            <div>
              <h2>Recent</h2>
              <small style={{ color: 'var(--muted)', fontSize: 12.5 }}>Latest albums and days</small>
            </div>
            <Link href="/events" className="link-quiet">All</Link>
          </div>
          <ul className="recent-list">
            {recent.map((a) => {
              const list = byAlbum.get(a.id) || [];
              const cover = list.find((p) => p.id === a.cover) || list[0];
              return (
                <li key={a.id}>
                  <Link href={`/albums/${a.id}`} className="recent-item">
                    <span className="recent-thumb">{cover && <PhotoImg photo={cover} />}</span>
                    <span className="recent-text">
                      <strong>{a.title}</strong>
                      <small>{fmtDate(a.date)} · {plural(list.length, 'photo')}</small>
                    </span>
                    {a.type === 'day' && <span className="mini-tag">Day</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>

        <Link href="/lobby" className="lobbybox card-a" aria-label="Open the lobby">
          <span className="lobbybox-fan" aria-hidden="true">
            {fan.map((p, i) => <span key={p.id} className={`fan f${i}`}><PhotoImg photo={p} /></span>)}
            {fan.length === 0 && <Icon name="lobby" size={30} color="var(--muted)" />}
          </span>
          <span className="lobbybox-text">
            <strong>Lobby</strong>
            <small>{lobby.length ? `${plural(lobby.length, 'photo')} waiting for a home` : 'Nothing waiting'}</small>
          </span>
          <Icon name="arrow" size={18} className="lobbybox-arrow" />
        </Link>

        <section className="card-a memory-card">
          <p className="eyebrow">On this day</p>
          {(() => {
            const past = allPhotos.filter((p) => {
              const d = new Date(p.takenAt);
              return d.getUTCDate() === now.getUTCDate() && d.getUTCMonth() === now.getMonth() && d.getUTCFullYear() < now.getFullYear();
            });
            if (!past.length) return <p className="hint">No memories from {fmtDate(now.toISOString().slice(0, 10), false)} in past years. New ones will find their way here.</p>;
            return (
              <>
                <p className="memory-line">You have {plural(past.length, 'photo')} from this date in earlier years.</p>
                <div className="memory-row">
                  {past.slice(0, 4).map((p) => (
                    <button key={p.id} type="button" className="memory-thumb" onClick={() => openViewer(ids, ids.indexOf(p.id))}>
                      <PhotoImg photo={p} />
                    </button>
                  ))}
                </div>
              </>
            );
          })()}
        </section>
      </aside>

      <div className="home-bottom">
        <div className="home-bottom-main">
          <AllPhotosStrip photos={allPhotos} onOpen={(list, i) => openViewer(list, i)} />
        </div>
        <div className="home-bottom-side">
          <section className="years-strip card-a" aria-label="Jump to a year">
            <div className="card-head">
              <h2>By the year</h2>
              <Link href="/timeline" className="link-quiet">Read the timeline</Link>
            </div>
            <div className="year-minis">
            {[...new Set(events.map((e) => yearOf(e.date)))].sort((a, b) => b - a).map((y) => {
              const inYear = events.filter((e) => yearOf(e.date) === y);
              return (
                <Link key={y} href={`/timeline#y${y}`} className="year-mini">
                  <strong>{y}</strong>
                  <small>{plural(inYear.length, 'event')}</small>
                  <span>{inYear.slice(0, 3).map((e) => e.title).join(' · ')}</span>
                </Link>
              );
            })}
          </div>
        </section>
        </div>
      </div>
    </div>
  );
}
