'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import { useLibrary } from '../core/store';
import { useUI } from '../core/ui';
import { MONTHS } from '../core/utils';

const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_MAX = 10; // slides in the "On this day" box
const MONTH_MAX = 15; // slides in the "highlights" box
const SLIDE_MS = 3800;

const monthOf = (p) => Number(String(p.takenAt).slice(5, 7));
const dayOf = (p) => Number(String(p.takenAt).slice(8, 10));
const yearOf = (p) => Number(String(p.takenAt).slice(0, 4));
const doy = (m, d) => Math.round((Date.UTC(2001, m - 1, d) - Date.UTC(2001, 0, 1)) / 864e5); // non-leap year, so Feb 29 never breaks the sums
const gapOf = (a, b) => { const g = Math.abs(a - b); return Math.min(g, 365 - g); };

/* small seeded shuffle, so the "random" picks do not jump around on every redraw */
function rng(seed) { let a = seed | 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function shuffle(list, rand) { const a = list.slice(); for (let i = a.length - 1; i > 0; i -= 1) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

/* Slideshow: cross-fades, auto-plays, pauses on hover/touch, arrows + dots, click opens the viewer. */
function Slideshow({ photos, labelOf, onOpen, hero = false, name }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const n = photos.length;
  const key = photos.map((p) => p.id).join('|');
  useEffect(() => setI(0), [key]);
  useEffect(() => {
    if (n < 2 || paused) return undefined;
    const t = setInterval(() => setI((x) => (x + 1) % n), SLIDE_MS);
    return () => clearInterval(t);
  }, [n, paused, key]);
  const go = useCallback((d) => setI((x) => (x + d + n) % n), [n]);
  if (!n) return null;
  const cur = Math.min(i, n - 1);
  return (
    <div className={`otd-show ${hero ? 'is-hero' : ''}`} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onTouchStart={() => setPaused(true)} onTouchEnd={() => setPaused(false)}>
      <ul className="otd-slides">
        {photos.map((p, k) => (
          <li key={p.id} className={k === cur ? 'on' : ''} aria-hidden={k !== cur}>
            {Math.abs(k - cur) <= 1 || (cur === 0 && k === n - 1) || (cur === n - 1 && k === 0) ? (
              <button type="button" className="otd-slide" tabIndex={k === cur ? 0 : -1} onClick={() => onOpen(k)} aria-label={`Open ${name} photo, ${labelOf(p)}`}>
                <PhotoImg photo={p} badge="sm" />
                <span className="otd-cap">{labelOf(p)}</span>
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {n > 1 && (
        <>
          <button type="button" className="otd-nav prev" onClick={() => go(-1)} aria-label="Previous photo"><Icon name="left" size={16} /></button>
          <button type="button" className="otd-nav next" onClick={() => go(1)} aria-label="Next photo"><Icon name="right" size={16} /></button>
          <div className="otd-dots" aria-hidden="true">
            {photos.map((p, k) => <span key={p.id} className={k === cur ? 'on' : ''} />)}
          </div>
          <span className="otd-count">{cur + 1}/{n}</span>
        </>
      )}
    </div>
  );
}

/* Home side: two boxes.
   1) "On this day": photos taken on today's date in any year (max 10, favourites first). Nothing on this exact day -> the closest dates.
   2) "<Month> highlights": random photos from this month in every year (max 15), favourites of the month always included. */
export default function OnThisDay() {
  const { photos, albums, favPhotoIds, favAlbumIds } = useLibrary();
  const { openViewer } = useUI();
  const [seed, setSeed] = useState(() => { const d = new Date(); return d.getFullYear() * 400 + (d.getMonth() + 1) * 32 + d.getDate(); });
  useEffect(() => setSeed(Math.floor(Math.random() * 1e9)), []); // a fresh random mix on every visit (after mount, so server and browser agree)

  const data = useMemo(() => {
    const now = new Date();
    const Y = now.getFullYear(), M = now.getMonth() + 1, D = now.getDate();
    const today = doy(M, D);
    const rand = rng(seed);

    /* a starred event counts as a favourite too: its cover (or first photo) stands in for it */
    const eventPick = new Map(); // album id -> photo
    for (const al of albums) {
      if (!favAlbumIds.has(al.id)) continue;
      const cover = al.cover && photos.find((p) => p.id === al.cover);
      const any = cover || photos.find((p) => p.albumId === al.id);
      if (any) eventPick.set(al.id, { photo: any, date: al.date || any.takenAt });
    }
    const favs = photos.filter((p) => favPhotoIds.has(p.id));
    const favDayLike = (m, d, maxGap) => {
      const out = [...favs.filter((p) => gapOf(doy(monthOf(p), dayOf(p)), doy(m, d)) <= maxGap)];
      for (const { photo, date } of eventPick.values()) {
        if (gapOf(doy(Number(String(date).slice(5, 7)), Number(String(date).slice(8, 10))), doy(m, d)) <= maxGap) out.push(photo);
      }
      return out;
    };

    /* ----- box 1: this day ----- */
    const ranked = photos.map((p) => ({ p, diff: gapOf(doy(monthOf(p), dayOf(p)), today) })).sort((a, b) => a.diff - b.diff || b.p.takenAt.localeCompare(a.p.takenAt));
    const exact = ranked.filter((x) => x.diff === 0).map((x) => x.p);
    let dayPool = exact, near = false, span = '';
    if (!exact.length && ranked.length) { // nothing on this very day: the photos closest to it
      near = true;
      dayPool = ranked.slice(0, DAY_MAX * 3).map((x) => x.p);
    }
    const dayFavs = [...new Map(favDayLike(M, D, near ? (ranked[0] ? ranked[0].diff + 6 : 0) : 0).map((p) => [p.id, p])).values()];
    const dayIds = new Set();
    const day = [];
    for (const p of [...dayFavs, ...dayPool]) { if (day.length >= DAY_MAX) break; if (!dayIds.has(p.id)) { dayIds.add(p.id); day.push(p); } }
    /* inside the box: oldest year last, so "this year" shows first; keep favourites at the very front */
    day.sort((a, b) => (favPhotoIds.has(b.id) - favPhotoIds.has(a.id)) || b.takenAt.localeCompare(a.takenAt));
    if (near && day.length) {
      const labels = [...new Set(day.map((p) => `${dayOf(p)} ${MONTHS[monthOf(p) - 1]}`))];
      span = labels.length > 3 ? `${labels.length} nearby dates` : labels.join(', ');
    }
    const years = new Set(exact.map(yearOf)).size;

    /* ----- box 2: this month, every year ----- */
    const monthAll = photos.filter((p) => monthOf(p) === M);
    const monthFavs = [...new Map([...monthAll.filter((p) => favPhotoIds.has(p.id)), ...[...eventPick.values()].filter((e) => Number(String(e.date).slice(5, 7)) === M).map((e) => e.photo)].map((p) => [p.id, p])).values()];
    const pinned = shuffle(monthFavs, rand).slice(0, MONTH_MAX);
    const pinnedIds = new Set(pinned.map((p) => p.id));
    const rest = shuffle(monthAll.filter((p) => !pinnedIds.has(p.id) && !dayIds.has(p.id)), rand);
    const filler = rest.length ? rest : shuffle(monthAll.filter((p) => !pinnedIds.has(p.id)), rand);
    const month = shuffle([...pinned, ...filler.slice(0, Math.max(0, MONTH_MAX - pinned.length))], rand);
    return { Y, M, D, day, near, span, years, exactCount: exact.length, month, monthTotal: monthAll.length };
  }, [photos, albums, favPhotoIds, favAlbumIds, seed]);

  const { Y, M, D, day, near, span, years, exactCount, month, monthTotal } = data;
  const dayLabel = (p) => { const k = Y - yearOf(p); const star = favPhotoIds.has(p.id) ? '★ ' : ''; return near ? `${star}${dayOf(p)} ${MONTHS[monthOf(p) - 1]} ${yearOf(p)}` : `${star}${k <= 0 ? yearOf(p) : k === 1 ? '1 year ago' : `${k} years ago`}`; };
  const monthLabel = (p) => `${favPhotoIds.has(p.id) ? '★ ' : ''}${dayOf(p)} ${MONTHS[monthOf(p) - 1]} ${yearOf(p)}`;
  const dayIds = useMemo(() => day.map((p) => p.id), [day]);
  const monthIds = useMemo(() => month.map((p) => p.id), [month]);

  return (
    <>
      {/* ---------- upper box: on this day ---------- */}
      <section className="recent otd otd-top card-a" aria-label="On this day">
        <div className="card-head">
          <div>
            <h2>On this day</h2>
            <small className="otd-sub">
              {D} {MONTHS[M - 1]}
              {day.length ? ` · ${near ? 'closest dates' : `${exactCount} ${exactCount === 1 ? 'memory' : 'memories'} from ${years} ${years === 1 ? 'year' : 'years'}`}` : ''}
            </small>
          </div>
          <Link prefetch={false} href="/photos" className="link-quiet">All</Link>
        </div>
        {near && day.length > 0 && <p className="otd-note">Nothing on exactly this day. Closest: {span}</p>}
        {day.length > 0
          ? <Slideshow photos={day} labelOf={dayLabel} name="on this day" hero onOpen={(k) => openViewer(dayIds, k, { title: 'On this day' })} />
          : <div className="otd-empty"><Icon name="history" size={26} strokeWidth={1.8} /><p>Photos from this day will show up here.</p></div>}
      </section>

      {/* ---------- lower box: this month across the years ---------- */}
      <section className="recent otd otd-bottom card-a" aria-label={`${LONG[M - 1]} highlights`}>
        <div className="card-head">
          <div>
            <h2>{LONG[M - 1]} highlights</h2>
            <small className="otd-sub">across the years{monthTotal ? ` · ${monthTotal} ${monthTotal === 1 ? 'photo' : 'photos'}` : ''}</small>
          </div>
        </div>
        {month.length > 0
          ? <Slideshow photos={month} labelOf={monthLabel} name={`${LONG[M - 1]} highlights`} onOpen={(k) => openViewer(monthIds, k, { title: `${LONG[M - 1]} highlights` })} />
          : <div className="otd-empty"><Icon name="history" size={26} strokeWidth={1.8} /><p>{LONG[M - 1]} memories from other years will show up here.</p></div>}
      </section>
    </>
  );
}