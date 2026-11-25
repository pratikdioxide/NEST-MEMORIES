'use client';
import { useMemo } from 'react';
import Link from 'next/link';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import { useLibrary } from '../core/store';
import { useUI } from '../core/ui';
import { MONTHS } from '../core/utils';

const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_PICK = 6; // photos shown for "this day"
const MONTH_PICK = 5; // photos shown for "this month"
const NEAR_DAYS = 10; // how far away a "close day" can be

const monthOf = (p) => Number(String(p.takenAt).slice(5, 7));
const dayOf = (p) => Number(String(p.takenAt).slice(8, 10));
const yearOf = (p) => Number(String(p.takenAt).slice(0, 4));
const doy = (m, d) => Math.round((Date.UTC(2001, m - 1, d) - Date.UTC(2001, 0, 1)) / 864e5); // day of a non-leap year, so Feb 29 never breaks the sums

/* Takes a few photos from a list, spreading them over the years (newest year first) and preferring event covers. */
function spread(list, n, covers) {
  const byYear = new Map();
  for (const p of list) { const y = yearOf(p); if (!byYear.has(y)) byYear.set(y, []); byYear.get(y).push(p); }
  const years = [...byYear.keys()].sort((a, b) => b - a);
  for (const y of years) byYear.get(y).sort((a, b) => (covers.has(b.id) - covers.has(a.id)) || (a.kind === 'video') - (b.kind === 'video') || a.takenAt.localeCompare(b.takenAt));
  const out = [];
  for (let round = 0; out.length < n; round += 1) {
    let any = false;
    for (const y of years) { const p = byYear.get(y)[round]; if (p) { any = true; if (out.length < n) out.push(p); } }
    if (!any) break;
  }
  return out;
}

const agoLabel = (p, nowYear) => { const k = nowYear - yearOf(p); return k <= 0 ? String(yearOf(p)) : k === 1 ? '1 year ago' : `${k} years ago`; };

/* Home card: photos from today's date in earlier years (or the closest days when there are none), and a few highlights from this month across all years. */
export default function OnThisDay() {
  const { photos, albumMap } = useLibrary();
  const { openViewer } = useUI();

  const data = useMemo(() => {
    const now = new Date();
    const Y = now.getFullYear(), M = now.getMonth() + 1, D = now.getDate();
    const today = doy(M, D);
    const covers = new Set([...albumMap.values()].map((a) => a.cover).filter(Boolean));

    const past = [];
    for (const p of photos) {
      if (yearOf(p) >= Y) continue; // "earlier years" only
      const a = doy(monthOf(p), dayOf(p));
      const gap = Math.abs(a - today);
      past.push({ p, diff: Math.min(gap, 365 - gap) });
    }
    let day = past.filter((x) => x.diff === 0).map((x) => x.p);
    let near = false;
    let span = '';
    if (!day.length) { // nothing on this very day: take the closest days, as long as they are close
      const close = past.filter((x) => x.diff <= NEAR_DAYS).sort((a, b) => a.diff - b.diff);
      if (close.length) {
        let take = [], last = -1;
        for (const x of close) { if (take.length >= DAY_PICK && x.diff !== last) break; take.push(x); last = x.diff; }
        day = take.map((x) => x.p);
        near = true;
        const labels = [...new Set(take.map((x) => `${dayOf(x.p)} ${MONTHS[monthOf(x.p) - 1]}`))];
        span = labels.length > 3 ? `${labels[0]} to ${labels[labels.length - 1]}` : labels.join(', ');
      }
    }
    const dayShown = spread(day, DAY_PICK, covers);
    const dayIds = new Set(dayShown.map((p) => p.id));
    const years = new Set(day.map(yearOf));

    const month = photos.filter((p) => monthOf(p) === M && !dayIds.has(p.id));
    const monthShown = spread(month, MONTH_PICK, covers);
    return { Y, M, D, day, dayShown, near, span, years: years.size, monthShown, monthTotal: month.length };
  }, [photos, albumMap]);

  const { Y, M, D, day, dayShown, near, span, years, monthShown } = data;
  const empty = !dayShown.length && !monthShown.length;
  const dayIdsAll = day.slice().sort((a, b) => b.takenAt.localeCompare(a.takenAt)).map((p) => p.id);
  const dayOrder = useMemo(() => [...dayShown.map((p) => p.id), ...dayIdsAll.filter((id) => !dayShown.some((p) => p.id === id))], [dayShown, dayIdsAll]); // eslint-disable-line react-hooks/exhaustive-deps
  const monthIds = monthShown.map((p) => p.id);

  return (
    <section className={`recent otd card-a ${dayShown.length ? 'has-day' : ''}`} aria-label="On this day">
      <div className="card-head">
        <div>
          <h2>On this day</h2>
          <small className="otd-sub">{D} {MONTHS[M - 1]}{dayShown.length ? ` · ${near ? 'closest days' : `${day.length} ${day.length === 1 ? 'memory' : 'memories'} from ${years} ${years === 1 ? 'year' : 'years'}`}` : ''}</small>
        </div>
        <Link prefetch={false} href="/photos" className="link-quiet">All</Link>
      </div>

      <div className="otd-body">
        {empty && (
          <div className="otd-empty"><Icon name="history" size={26} strokeWidth={1.8} /><p>Memories from this time of year will show up here.</p></div>
        )}

        {dayShown.length > 0 && (
          <div className="otd-sec otd-day">
            {near && <p className="otd-note">Nothing on exactly this day. Closest: {span}</p>}
            <ul className={`otd-grid n${dayShown.length}`}>
              {dayShown.map((p) => {
                const i = dayOrder.indexOf(p.id);
                const al = p.albumId ? albumMap.get(p.albumId) : null;
                return (
                  <li key={p.id}>
                    <button type="button" className="otd-tile" onClick={() => openViewer(dayOrder, i, { title: 'On this day' })} aria-label={`Open photo from ${agoLabel(p, Y)}${al ? `, ${al.title}` : ''}`}>
                      <PhotoImg photo={p} badge="sm" />
                      <span className="otd-cap">{agoLabel(p, Y)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {monthShown.length > 0 && (
          <div className="otd-sec otd-hl">
            <h3 className="otd-h"><span>{LONG[M - 1]} highlights</span><em>across the years</em></h3>
            <ul className="otd-strip">
              {monthShown.map((p, i) => (
                <li key={p.id}>
                  <button type="button" className="otd-tile" onClick={() => openViewer(monthIds, i, { title: `${LONG[M - 1]} highlights` })} aria-label={`Open ${LONG[M - 1]} ${yearOf(p)} photo`}>
                    <PhotoImg photo={p} badge="none" />
                    <span className="otd-cap">{yearOf(p)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
