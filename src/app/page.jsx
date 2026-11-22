'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Icon from '@/components/Icon';
import PhotoImg from '@/components/PhotoImg';
import { Burst, NestIllustration } from '@/components/Illustrations';
import { useLibrary } from '@/lib/store';
import { useUI } from '@/lib/ui';
import { fmtDate, fmtRange, plural } from '@/lib/utils';

export default function HomePage() {
  const { events, sorted, byAlbum, lobby, years } = useLibrary();
  const { openViewer, openUpload } = useUI();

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
    const t = setInterval(() => setCur((c) => (c + 1) % slides.length), 5200);
    return () => clearInterval(t);
  }, [playing, hold, slides.length]);

  const idx = slides.length ? cur % slides.length : 0;
  const s = slides[idx];
  const go = (d) => setCur((c) => (c + d + slides.length) % slides.length);
  const recent = sorted.slice(0, 4);
  const fan = lobby.slice(0, 3);

  return (
    <div className="home">
      <h1 className="sr-only">Nest home</h1>
      <div className="home-main">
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
              <p className="stage-title" aria-live="polite">{s.album.title}</p>
              <div className="stage-chips">
                <span className="chip chip-white"><Icon name="calendar" size={14} />{fmtRange(s.album.date, s.album.endDate)}</span>
                <span className="chip chip-white"><Icon name="image" size={14} />{plural(s.list.length, 'photo')}</span>
                <Link href={`/albums/${s.album.id}`} className="chip chip-sun">Open event</Link>
              </div>
              <Burst className="stage-burst" />
              <div className="stage-rail" role="tablist" aria-label="Slides">
                {slides.map((sl, i) => (
                  <button key={sl.album.id} type="button" role="tab" aria-selected={i === idx} className={i === idx ? 'on' : ''} onClick={() => setCur(i)} aria-label={sl.album.title}>
                    <PhotoImg photo={sl.photo} />
                  </button>
                ))}
              </div>
              <div className="stage-ctrl">
                <button type="button" className="ctrl" onClick={() => go(-1)} aria-label="Previous slide"><Icon name="left" size={18} strokeWidth={2.8} /></button>
                <button type="button" className="ctrl ctrl-main" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause slideshow' : 'Play slideshow'}><Icon name={playing ? 'pause' : 'play'} size={18} /></button>
                <button type="button" className="ctrl" onClick={() => go(1)} aria-label="Next slide"><Icon name="right" size={18} strokeWidth={2.8} /></button>
              </div>
            </>
          )}
        </div>

        <div className="dropbar">
          <button type="button" className="dropbar-field" onClick={() => openUpload({})}>
            <Icon name="upload" size={20} />Drop photos here, or pick them from your device
          </button>
          <button type="button" className="btn btn-orange dropbar-btn" onClick={() => openUpload({})}>Add photos</button>
        </div>

        <nav className="year-chips" aria-label="Jump to a year">
          {years.map((y, i) => (
            <Link key={y.year} href={`/timeline#y${y.year}`} className={`chip chip-year c${i % 5}`}>{y.year}<small>{plural(y.events.length, 'event')}</small></Link>
          ))}
        </nav>
      </div>

      <aside className="home-side">
        <section className="recent card-a">
          <div className="card-head">
            <h2>Recent albums</h2>
            <Link href="/timeline" className="link-quiet">Timeline</Link>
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
                    {a.type === 'day' && <span className="mini-tag">Random day</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>

        <Link href="/lobby" className="lobbybox card-b" aria-label="Open the lobby">
          <span className="lobbybox-fan" aria-hidden="true">
            {fan.map((p, i) => <span key={p.id} className={`fan f${i}`}><PhotoImg photo={p} /></span>)}
            {fan.length === 0 && <Icon name="lobby" size={34} />}
          </span>
          <span className="lobbybox-text">
            <strong>Lobby</strong>
            <small>{lobby.length ? `${plural(lobby.length, 'photo')} waiting for a home` : 'Nothing waiting'}</small>
          </span>
        </Link>
      </aside>
    </div>
  );
}
