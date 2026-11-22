'use client';
import { useEffect, useMemo, useState } from 'react';
import Dropdown from '../../components/Dropdown';
import Link from 'next/link';
import Icon from '../../components/Icon';
import Collage from '../../components/Collage';
import UserCircle from '../../components/UserCircle';
import { NestIllustration } from '../../components/Illustrations';
import { useLibrary } from '../../core/store';
import { useSession } from '../../core/session';
import { USERS, USER_LIST, isAdmin, ownerOf } from '../../core/users';
import { MONTHS, fmtRange, plural, yearOf } from '../../core/utils';

const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/* true on phones/tablets (same breakpoint as the bottom bar); null until measured. */
function useNarrow() {
  const [narrow, setNarrow] = useState(null);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 900px)');
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return narrow;
}

function TimelineCard({ album, side, index, photos, comments }) {
  const me = useSession();
  const owner = USERS[ownerOf(album)];
  const isEvent = album.type === 'event';
  const cover = photos.find((p) => p.id === album.cover) || photos[0];
  const lead = cover ? [cover, ...photos.filter((p) => p.id !== cover.id)] : photos;
  const href = `/albums/${album.id}`;

  return (
    <article className={`tl-card ${side}`} style={{ '--i': Math.min(index, 8) }}>
      <span className="tl-dot" aria-hidden="true" />
      <UserCircle user={owner} size="md" className="tl-node" />
      <div className="tl-head">
        <UserCircle user={owner} size="md" className="tl-avatar" />
        <span className="tl-who">
          <span className="tl-name"><strong>{owner.name}</strong>{owner.id === me?.id && <span className="tl-you">YOU</span>}</span>
          <small><em className={isEvent ? 'ev' : ''}>{isEvent ? 'Event' : 'Random day'}</em> · {fmtRange(album.date, album.endDate)}</small>
        </span>
      </div>
      <Link href={href} className="tl-title">{album.title}</Link>
      {album.description && <p className="tl-desc">{album.description}</p>}
      <Link href={href} className="tl-media" aria-label={`Open ${album.title}`}>
        {lead.length ? <Collage photos={lead} total={photos.length} /> : <span className="tl-empty">No photos yet</span>}
      </Link>
      <div className="tl-actions">
        <span className="tl-pill"><Icon name="image" size={14} />{plural(photos.length, 'photo')}</span>
        {comments > 0 && <Link href={`${href}#comments`} className="tl-pill"><Icon name="chat" size={14} />{comments}</Link>}
        <Link href={href} className="tl-open">Open<Icon name="arrow" size={14} strokeWidth={2.2} /></Link>
      </div>
    </article>
  );
}

export default function TimelinePage() {
  const { sorted, byAlbum, commentCount, ready } = useLibrary();
  const me = useSession();
  const narrow = useNarrow();
  const [who, setWho] = useState('all');
  const admin = isAdmin(me);

  const list = useMemo(() => (who === 'all' ? sorted : sorted.filter((a) => ownerOf(a) === who)), [sorted, who]);

  // year → month → albums, newest first (sorted is already newest first)
  const years = useMemo(() => {
    const ys = new Map();
    for (const a of list) {
      const y = yearOf(a.date);
      const m = Number(a.date.slice(5, 7)) - 1;
      if (!ys.has(y)) ys.set(y, new Map());
      const ms = ys.get(y);
      if (!ms.has(m)) ms.set(m, []);
      ms.get(m).push(a);
    }
    return [...ys.entries()].sort((a, b) => b[0] - a[0]).map(([year, ms]) => ({
      year,
      count: [...ms.values()].reduce((n, l) => n + l.length, 0),
      months: [...ms.entries()].sort((a, b) => b[0] - a[0]).map(([month, items]) => ({ month, items })),
    }));
  }, [list]);

  // Which year is on screen (keeps the dropdown in step while scrolling)
  const [activeYear, setActiveYear] = useState(null);
  useEffect(() => {
    if (!years.length || narrow === null) return;
    const els = years.map((y) => document.getElementById(`y${y.year}`)).filter(Boolean);
    if (!els.length) return;
    const onScroll = () => {
      const line = 140;
      let cur = els[0];
      for (const el of els) { if (el.getBoundingClientRect().top <= line) cur = el; }
      setActiveYear(Number(cur.id.slice(1)));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [years, narrow]);

  const jumpTo = (year) => {
    setActiveYear(year);
    document.getElementById(`y${year}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  if (!ready || narrow === null) return <div className="tl" aria-busy="true" />;

  let n = 0;
  return (
    <div className="tl">
      <header className="page-head ap-head" style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 18, flexWrap: 'wrap', textAlign: 'left' }}>
        <div>
          <p className="eyebrow">Everything, in order</p>
          <h1>Timeline</h1>
          <p>{plural(list.length, 'event and day', 'events and days')}, newest first.</p>
        </div>
        {admin && (
          <div className="seg" role="group" aria-label="Whose memories">
            <button type="button" className={who === 'all' ? 'on' : ''} aria-pressed={who === 'all'} onClick={() => setWho('all')}>Everyone</button>
            {USER_LIST.map((u) => (
              <button key={u.id} type="button" className={who === u.id ? 'on' : ''} aria-pressed={who === u.id} onClick={() => setWho(u.id)}>
                <UserCircle user={u} size="xs" />{u.name}
              </button>
            ))}
          </div>
        )}
      </header>

      {years.length > 1 && (
        <div className="tl-jump">
          <Dropdown
            label="Jump to year"
            icon="calendar"
            value={activeYear ?? years[0].year}
            onChange={jumpTo}
            options={years.map((y) => ({ value: y.year, label: String(y.year), hint: y.count }))}
          />
          <small>Jump to year</small>
        </div>
      )}

      {years.length === 0 ? (
        <div className="empty-page"><NestIllustration className="empty-art" /><h1>Nothing on the timeline yet</h1><p>Tap + to add an event or a random day.</p></div>
      ) : (
        years.map((y) => (
          <section key={y.year} className={`tl-sec ${narrow ? 'narrow' : ''}`} id={`y${y.year}`}>
            <div className="tl-badge"><strong>{y.year}</strong><small>{plural(y.count, 'memory', 'memories')}</small></div>
            {y.months.map(({ month, items }) => {
              const cards = items.map((a) => ({ a, i: n++ }));
              const render = ({ a, i }, side) => (
                <TimelineCard key={a.id} album={a} side={side} index={i} photos={byAlbum.get(a.id) || []} comments={commentCount.get('album:' + a.id) || 0} />
              );
              return (
                <div key={month} className="tl-month">
                  <div className="tl-mark">
                    <span className="tl-mark-circle">{MONTHS[month]}</span>
                    <span className="tl-mark-label">{MONTH_LONG[month]} · {items.length}</span>
                  </div>
                  <div className={`tl-cols ${narrow ? 'narrow' : ''}`}>
                    {narrow ? (
                      <div className="tl-col r">{cards.map((c) => render(c, 'r'))}</div>
                    ) : (
                      <>
                        <div className="tl-col l">{cards.filter((_, k) => k % 2 === 0).map((c) => render(c, 'l'))}</div>
                        <div className="tl-col r">
                          <div className="tl-spacer" aria-hidden="true" />
                          {cards.filter((_, k) => k % 2 === 1).map((c) => render(c, 'r'))}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        ))
      )}
    </div>
  );
}
