'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import Icon from '@/components/Icon';
import PhotoImg from '@/components/PhotoImg';
import { NestIllustration } from '@/components/Illustrations';
import { useLibrary } from '@/lib/store';
import { useUI } from '@/lib/ui';
import { fmtDate, plural, yearOf } from '@/lib/utils';

const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export default function PhotosPage() {
  const { photos, albumMap } = useLibrary();
  const { openViewer } = useUI();
  const [year, setYear] = useState('all');
  const [source, setSource] = useState('all');

  const all = useMemo(() => [...photos].sort((a, b) => b.takenAt.localeCompare(a.takenAt)), [photos]);
  const years = useMemo(() => [...new Set(all.map((p) => yearOf(p.takenAt)))].sort((a, b) => b - a), [all]);

  const filtered = useMemo(() => all.filter((p) => {
    if (year !== 'all' && yearOf(p.takenAt) !== year) return false;
    if (source === 'events' && !(p.albumId && albumMap.get(p.albumId)?.type === 'event')) return false;
    if (source === 'lobby' && p.albumId) return false;
    if (source === 'days' && !(p.albumId && albumMap.get(p.albumId)?.type === 'day')) return false;
    return true;
  }), [all, year, source, albumMap]);

  // group year → month → photos
  const groups = useMemo(() => {
    const map = new Map();
    for (const p of filtered) {
      const d = new Date(p.takenAt);
      const y = d.getUTCFullYear();
      const m = d.getUTCMonth();
      if (!map.has(y)) map.set(y, new Map());
      const byMonth = map.get(y);
      if (!byMonth.has(m)) byMonth.set(m, []);
      byMonth.get(m).push(p);
    }
    return [...map.entries()].sort((a, b) => b[0] - a[0]).map(([y, months]) => ({
      year: y,
      months: [...months.entries()].sort((a, b) => b[0] - a[0]).map(([m, list]) => ({ month: m, list })),
      count: [...months.values()].reduce((n, l) => n + l.length, 0),
    }));
  }, [filtered]);

  const ids = useMemo(() => filtered.map((p) => p.id), [filtered]);
  const filters = [
    { id: 'all', label: 'Everything' },
    { id: 'events', label: 'Events' },
    { id: 'days', label: 'Random days' },
    { id: 'lobby', label: 'Lobby' },
  ];

  return (
    <div className="all-photos">
      <header className="ap-head">
        <div>
          <p className="eyebrow">The whole roll</p>
          <h1>All photos</h1>
          <p>{plural(filtered.length, 'photo')}{year !== 'all' ? ` in ${year}` : ` across ${plural(years.length, 'year')}`}, newest first.</p>
        </div>
        <div className="row-wrap" style={{ gap: 8 }}>
          <Link href="/events" className="btn btn-ghost btn-sm"><Icon name="sparkle" size={15} />Events</Link>
          <Link href="/timeline" className="btn btn-primary btn-sm">Timeline<Icon name="arrow" size={15} strokeWidth={2.2} /></Link>
        </div>
      </header>

      <div className="ap-toolbar">
        <div className="ap-years" role="tablist" aria-label="Year">
          <button type="button" role="tab" aria-selected={year === 'all'} className={`ap-year ${year === 'all' ? 'on' : ''}`} onClick={() => setYear('all')}>All years</button>
          {years.map((y) => (
            <button key={y} type="button" role="tab" aria-selected={year === y} className={`ap-year ${year === y ? 'on' : ''}`} onClick={() => setYear(y)}>{y}</button>
          ))}
        </div>
        <div className="ap-filter">
          <div className="seg" role="radiogroup" aria-label="Source">
            {filters.map((f) => (
              <button key={f.id} type="button" role="radio" aria-checked={source === f.id} className={source === f.id ? 'on' : ''} onClick={() => setSource(f.id)}>{f.label}</button>
            ))}
          </div>
        </div>
      </div>

      {groups.length === 0 ? (
        <div className="empty-page"><NestIllustration className="empty-art" /><h1>No photos here yet</h1><p>Try a different year or filter.</p></div>
      ) : (
        groups.map((g) => (
          <section key={g.year} className="ap-year-section" id={`y${g.year}`}>
            <div className="ap-year-banner">
              <h2>{g.year}</h2>
              <span>{plural(g.count, 'photo')}</span>
              <i aria-hidden="true" />
            </div>
            {g.months.map(({ month, list }) => (
              <div key={month} className="ap-month">
                <div className="ap-month-head">
                  <h3>{MONTH_LONG[month]}</h3>
                  <span>{list.length}</span>
                </div>
                <div className="ap-month-grid">
                  {list.map((p) => {
                    const i = ids.indexOf(p.id);
                    const al = p.albumId ? albumMap.get(p.albumId) : null;
                    return (
                      <button key={p.id} type="button" className="ap-cell" onClick={() => openViewer(ids, i, al ? { albumId: al.id } : undefined)}
                        aria-label={`Open ${al ? al.title + ' · ' : ''}${fmtDate(p.takenAt)}`}>
                        <PhotoImg photo={p} />
                        <span className="ap-cell-time">{al ? al.title : 'Lobby'} · {fmtDate(p.takenAt, false)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </section>
        ))
      )}
    </div>
  );
}
