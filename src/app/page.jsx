'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Icon from '../components/Icon';
import PhotoImg from '../components/PhotoImg';
import { NestIllustration } from '../components/Illustrations';
import { useLibrary } from '../core/store';
import { useUI } from '../core/ui';
import { fmtDate, fmtRange, plural } from '../core/utils';

const RAIL_MAX = 9;
const TILE = 76, TILE_GAP = 10; // PC thumbnail size / gap (kept in step with the CSS)

export default function HomePage() {
  const { events, sorted, byAlbum, lobby } = useLibrary();
  const { openViewer } = useUI();

  const slides = useMemo(() => {
    const out = [];
    // Every event with a cover photo is in the slideshow (the cover is shown as chosen);
    // events without a cover fill up to the 6 most recent, using a landscape photo.
    events.forEach((ev, i) => {
      const list = byAlbum.get(ev.id) || [];
      if (!list.length) return;
      const cover = list.find((p) => p.id === ev.cover);
      if (cover) { out.push({ album: ev, photo: cover, list }); return; }
      if (i < 6) out.push({ album: ev, photo: list.find((p) => p.w >= p.h) || list[0], list });
    });
    return out;
  }, [events, byAlbum]);

  const [cur, setCur] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [hold, setHold] = useState(false);
  const [railAll, setRailAll] = useState(false); // thumbnails under the stage: 9 at first, the rest after "+N more"
  useEffect(() => {
    if (!playing || hold || slides.length < 2) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => setCur((c) => (c + 1) % slides.length), 5600);
    return () => clearInterval(t);
  }, [playing, hold, slides.length]);

  const idx = slides.length ? cur % slides.length : 0;
  const s = slides[idx];

  /* PC: the thumbnails sit on 2 lines; "+N more" is the very last slot of line 2 and opens a small pop-up next to it (no dimming, no blur). */
  const [isPc, setIsPc] = useState(false);
  const [perRow, setPerRow] = useState(9);
  const [pop, setPop] = useState(false);
  const railRef = useRef(null);
  const moreRef = useRef(null);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 901px)');
    const on = () => setIsPc(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  useEffect(() => {
    const el = railRef.current;
    if (!el || !isPc) return undefined;
    const calc = () => {
      const w = el.clientWidth - 8; // the rail has 4px padding each side
      setPerRow(Math.max(2, Math.floor((w + TILE_GAP) / (TILE + TILE_GAP))));
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isPc, !!s]); // eslint-disable-line react-hooks/exhaustive-deps
  const cap2 = perRow * 2;
  const pcOverflow = isPc && slides.length > cap2;
  const pcShown = pcOverflow ? slides.slice(0, cap2 - 1) : slides;
  const pcRest = pcOverflow ? slides.slice(cap2 - 1) : [];
  useEffect(() => { if (!pcOverflow) setPop(false); }, [pcOverflow]);
  useEffect(() => {
    if (!pop) return undefined;
    const down = (e) => { if (moreRef.current && !moreRef.current.contains(e.target)) setPop(false); };
    const key = (e) => { if (e.key === 'Escape') setPop(false); };
    document.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); window.removeEventListener('keydown', key); };
  }, [pop]);
  const go = (d) => setCur((c) => (c + d + slides.length) % slides.length);
  const fan = lobby.slice(0, 3);

  // Show only as many recent rows as the column has room for, so nothing is ever cut in half.
  const listRef = useRef(null);
  const [cap, setCap] = useState(4);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const calc = () => setCap(Math.max(1, Math.min(8, Math.floor(el.clientHeight / 68))));
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const recent = sorted.slice(0, cap);

  return (
    <div className="home">
      <div className="home-main">
        <div className="stage" onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)} onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
          {slides.map((sl, i) => (
            <button key={sl.album.id} type="button" className={`slide ${i === idx ? 'on' : ''}`} tabIndex={i === idx ? 0 : -1} aria-hidden={i !== idx}
              onClick={() => openViewer(sl.list.map((p) => p.id), sl.list.findIndex((p) => p.id === sl.photo.id), { albumId: sl.album.id })}
              aria-label={`Open ${sl.album.title}`}>
              <PhotoImg photo={sl.photo} full still eager={i === 0} alt={sl.album.title} />
            </button>
          ))}
          {!s && <div className="stage-empty"><NestIllustration /><p>Add your first event to fill this stage.</p></div>}
          {s && (
            <>
              <div className="stage-shade" />
              <div className="stage-title">
                <p aria-live="polite">{s.album.title}</p>
              </div>
              <div className="stage-chips">
                <span className="chip chip-white"><Icon name="calendar" size={13} />{fmtRange(s.album.date, s.album.endDate)}</span>
                <Link prefetch={false} href={`/albums/${s.album.id}`} className="chip chip-sun">Open event <Icon name="arrow" size={13} strokeWidth={2.4} /></Link>
              </div>
              <div className="stage-ctrl">
                <button type="button" className="ctrl" onClick={() => go(-1)} aria-label="Previous slide"><Icon name="left" size={18} strokeWidth={2.4} /></button>
                <button type="button" className="ctrl ctrl-main" onClick={() => setPlaying((p) => !p)} aria-label={playing ? 'Pause slideshow' : 'Play slideshow'}><Icon name={playing ? 'pause' : 'play'} size={16} /></button>
                <button type="button" className="ctrl" onClick={() => go(1)} aria-label="Next slide"><Icon name="right" size={18} strokeWidth={2.4} /></button>
              </div>
            </>
          )}
        </div>
        {s && isPc && (
        <div ref={railRef} className="home-rail two" role="tablist" aria-label="Slides">
          {pcShown.map((sl, i) => (
            <button key={sl.album.id} type="button" role="tab" aria-selected={i === idx} className={i === idx ? 'on' : ''} onClick={() => setCur(i)} aria-label={sl.album.title} title={sl.album.title}>
              <PhotoImg photo={sl.photo} />
            </button>
          ))}
          {pcOverflow && (
            <span className="rail-more-wrap" ref={moreRef}>
              <button type="button" className={`rail-more ${idx >= cap2 - 1 ? 'on' : ''}`} aria-haspopup="dialog" aria-expanded={pop} onClick={() => setPop((o) => !o)} aria-label={`Show ${pcRest.length} more`}>
                <PhotoImg photo={slides[cap2 - 1].photo} />
                <span className="rail-more-label"><b>+{pcRest.length}</b><small>more</small></span>
              </button>
              {pop && (
                <div className="rail-pop" role="dialog" aria-label="More slides">
                  <div className="rail-pop-grid">
                    {pcRest.map((sl, k) => {
                      const i = cap2 - 1 + k;
                      return (
                        <button key={sl.album.id} type="button" className={i === idx ? 'on' : ''} onClick={() => setCur(i)} aria-label={sl.album.title} title={sl.album.title}>
                          <PhotoImg photo={sl.photo} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </span>
          )}
        </div>
        )}
        {s && !isPc && (
        <div className={`home-rail ${railAll ? 'all' : ''}`} role="tablist" aria-label="Slides">
          {(railAll || slides.length <= RAIL_MAX ? slides : slides.slice(0, RAIL_MAX - 1)).map((sl, i) => (
            <button key={sl.album.id} type="button" role="tab" aria-selected={i === idx} className={i === idx ? 'on' : ''} onClick={() => setCur(i)} aria-label={sl.album.title}>
              <PhotoImg photo={sl.photo} />
            </button>
          ))}
          {!railAll && slides.length > RAIL_MAX && (
            <button type="button" className={`rail-more ${idx >= RAIL_MAX - 1 ? 'on' : ''}`} onClick={() => setRailAll(true)} aria-label={`Show ${slides.length - (RAIL_MAX - 1)} more`}>
              <PhotoImg photo={slides[RAIL_MAX - 1].photo} />
              <span className="rail-more-label"><b>+{slides.length - (RAIL_MAX - 1)}</b><small>more</small></span>
            </button>
          )}
          {railAll && slides.length > RAIL_MAX && (
            <button type="button" className="rail-less" onClick={() => setRailAll(false)}>Show less</button>
          )}
        </div>
        )}
      </div>

      <aside className="home-side">
        <section className="recent card-a">
          <div className="card-head">
            <div>
              <h2>Recent</h2>
              <small style={{ color: 'var(--muted)', fontSize: 12.5 }}>Latest albums and days</small>
            </div>
            <Link prefetch={false} href="/events" className="link-quiet">All</Link>
          </div>
          <ul className="recent-list" ref={listRef}>
            {recent.map((a) => {
              const list = byAlbum.get(a.id) || [];
              const cover = list.find((p) => p.id === a.cover) || list[0];
              return (
                <li key={a.id}>
                  <Link prefetch={false} href={`/albums/${a.id}`} className="recent-item">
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

        <Link prefetch={false} href="/lobby" className="lobbybox card-a" aria-label="Open the lobby">
          <span className="lobbybox-fan" aria-hidden="true">
            {fan.map((p, i) => <span key={p.id} className={`fan f${i}`}><PhotoImg photo={p} /></span>)}
            {fan.length === 0 && <Icon name="lobby" size={30} />}
          </span>
          <span className="lobbybox-text">
            <strong>Lobby</strong>
            <small>{lobby.length ? `${plural(lobby.length, 'photo')} waiting for a home` : 'Nothing waiting'}</small>
          </span>
          <Icon name="arrow" size={18} className="lobbybox-arrow" />
        </Link>
      </aside>
    </div>
  );
}