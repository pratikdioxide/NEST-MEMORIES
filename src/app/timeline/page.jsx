'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Icon from '../../components/Icon';
import Collage from '../../components/Collage';
import Windowed from '../../components/Windowed';
import CircleDialog, { circleVars } from '../../components/CircleDialog';
import { createPortal } from 'react-dom';
import Dropdown from '../../components/Dropdown';
import UserCircle from '../../components/UserCircle';
import { useLibrary } from '../../core/store';
import { useUI } from '../../core/ui';
import { useSession } from '../../core/session';
import { useProfiles } from '../../core/profiles';
import { ownerOf } from '../../core/users';
import { MONTHS, fmtRange, plural } from '../../core/utils';

/* One "post" on the train line: an event or a random day. */
function Post({ album, side, index, authorFor, only }) {
  const author = authorFor(album);
  const { byAlbum, commentCount } = useLibrary();
  const { openViewer } = useUI();
  const full = byAlbum.get(album.id) || [];
  const list = only ? full.filter((p) => only.has(p.id)) : full; // in a circle, a post shows just the photos that are in it
  const cover = list.find((p) => p.id === album.cover) || list[0];
  const lead = cover ? [cover, ...list.filter((p) => p.id !== cover.id)] : list;
  const ids = list.map((p) => p.id);
  const isEvent = album.type === 'event';
  const comments = commentCount.get('album:' + album.id) || 0;
  const videos = list.filter((p) => p.kind === 'video').length;
  const images = list.length - videos;
  const mediaLabel = [images ? plural(images, 'photo') : '', videos ? plural(videos, 'video') : ''].filter(Boolean).join(' · ');

  return (
    <article className={`tl-card ${side}`} style={{ '--i': Math.min(index, 6) }}>
      <span className="tl-dot" aria-hidden="true" />
      <span className={`tl-kind ${isEvent ? 'ev' : 'dy'}`}><Icon name={isEvent ? 'sparkle' : 'calendar'} size={12} strokeWidth={2.4} />{isEvent ? 'Event' : 'Random'}</span>
      <header className="tl-head">
        <UserCircle user={author.id} size="md" />
        <span className="tl-who">
          <span className="tl-name"><strong>{author.name}</strong>{author.you && <span className="tl-you">YOU</span>}</span>
          <small>@{author.handle} · {fmtRange(album.date, album.endDate)}</small>
        </span>
      </header>

      <Link prefetch={false} href={`/albums/${album.id}`} className="tl-title">{album.title}</Link>
      {album.description && <p className="tl-desc">{album.description}</p>}

      <div className="tl-media">
        {lead.length
          ? <Windowed estimate={250} margin={900}><Collage photos={lead} total={list.length} onPick={(i) => openViewer(ids, ids.indexOf(lead[i].id), { albumId: album.id })} /></Windowed>
          : <span className="tl-empty">No photos yet</span>}
      </div>

      <footer className="tl-actions">
        <Link prefetch={false} href={`/albums/${album.id}#comments`} className="tl-pill"><Icon name="chat" size={15} />{comments ? plural(comments, 'comment') : 'Add a comment'}</Link>
        {list.length > 0 && <span className="tl-pill tl-count" title={`${mediaLabel} in this ${isEvent ? 'event' : 'day'}`}><Icon name="image" size={15} />{mediaLabel}</span>}
        <Link prefetch={false} href={`/albums/${album.id}`} className="tl-open">Open<Icon name="external" size={14} strokeWidth={2.2} /></Link>
      </footer>
    </article>
  );
}

const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function MonthGroup({ month, items, narrow, authorFor, onlyFor }) {
  const { byAlbum } = useLibrary();
  const memories = items.reduce((n, a) => n + (byAlbum.get(a.id) || []).length, 0);
  // Alternate sides; the right column starts lower than the left so the two sides interlock.
  const left = narrow ? [] : items.filter((_, i) => i % 2 === 0);
  const right = narrow ? items : items.filter((_, i) => i % 2 === 1);

  return (
    <div className="tl-month" id={`m-${month.key}`}>
      <div className="tl-mark" title={MONTH_LONG[month.m]}>
        <span className="tl-mark-pill">
          <i className="tl-mark-dot" aria-hidden="true" />
          <b>{MONTH_LONG[month.m]}</b>
          <em>{memories}</em>
        </span>
      </div>
      <div className={`tl-cols ${narrow ? 'narrow' : ''}`}>
        {!narrow && (
          <div className="tl-col l">
            {left.map((a) => <Post key={a.id} album={a} side="l" index={items.indexOf(a)} authorFor={authorFor} only={onlyFor(a)} />)}
          </div>
        )}
        <div className="tl-col r">
          {!narrow && <div className="tl-spacer" aria-hidden="true" />}
          {right.map((a) => <Post key={a.id} album={a} side="r" index={items.indexOf(a)} authorFor={authorFor} only={onlyFor(a)} />)}
        </div>
      </div>
    </div>
  );
}

function YearSection({ data, narrow, authorFor, onlyFor }) {
  const { byAlbum } = useLibrary();
  const items = useMemo(() => [...data.events, ...data.dayAlbums].sort((a, b) => b.date.localeCompare(a.date)), [data]);
  const months = useMemo(() => {
    const map = new Map();
    for (const a of items) {
      const m = Number(a.date.slice(5, 7)) - 1;
      if (!map.has(m)) map.set(m, []);
      map.get(m).push(a);
    }
    return [...map.entries()].sort((x, y) => y[0] - x[0]).map(([m, list]) => ({ month: { m, key: `${data.year}-${m + 1}` }, list }));
  }, [items, data.year]);
  const memories = items.reduce((n, a) => n + (byAlbum.get(a.id) || []).length, 0);

  return (
    <section id={`y${data.year}`} data-year={data.year} className={`tl-sec ${narrow ? 'narrow' : ''}`}>
      <div className="tl-badge">
        <strong>{data.year}</strong>
        <small>{plural(memories, 'memory', 'memories')}</small>
      </div>
      {months.map(({ month, list }) => (
        <MonthGroup key={month.key} month={month} items={list} narrow={narrow} authorFor={authorFor} onlyFor={onlyFor} />
      ))}
    </section>
  );
}

/* Popup that lists every circle with edit / delete, opened from the pencil in the circles panel. */
function ManageCircles({ circles, countOf, onEdit, onNew, onDelete, onClose }) {
  const [closing, setClosing] = useState(false);
  const close = () => { if (closing) return; setClosing(true); setTimeout(onClose, 180); };
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }); // eslint-disable-line

  return createPortal(
    <div className={`modal ${closing ? 'closing' : ''}`} role="dialog" aria-modal="true" aria-labelledby="circ-man-title">
      <div className="lb-scrim" onClick={close} />
      <div className="modal-card sm">
        <div className="modal-head">
          <h2 id="circ-man-title">Edit circles</h2>
          <button type="button" className="icon-btn" onClick={close} aria-label="Close"><Icon name="close" /></button>
        </div>
        <div className="modal-body">
          <ul className="circ-man">
            {circles.map((c) => (
              <li key={c.id} className="circ-man-row" style={circleVars(c)}>
                {c.icon ? <span className="circ-man-ico" aria-hidden="true"><img src={c.icon} alt="" draggable={false} /></span> : c.builtin ? <span className="circ-av" aria-hidden="true">A</span> : <i aria-hidden="true" />}
                <span className="circ-man-name">{c.name}</span>
                <small>{countOf(c)}</small>
                <button type="button" className="icon-btn tiny" onClick={() => onEdit(c)} aria-label={`Edit ${c.name}`} title="Edit"><Icon name="edit" size={14} /></button>
                {!c.builtin && <button type="button" className="icon-btn tiny" onClick={() => onDelete(c)} aria-label={`Delete ${c.name}`} title="Delete"><Icon name="trash" size={14} /></button>}
              </li>
            ))}
            {circles.length === 0 && <li className="year-empty">No circles yet.</li>}
          </ul>
        </div>
        <div className="modal-foot spread">
          <span />
          <button type="button" className="btn btn-orange" onClick={onNew}><Icon name="plus" size={15} strokeWidth={2.6} />New circle</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function TimelinePage() {
  const { years: allYears, albums, circles, byAlbum, photoCircles, actions } = useLibrary();
  const session = useSession();
  const { get } = useProfiles();
  const [active, setActive] = useState(null);
  const [narrow, setNarrow] = useState(false);
  const [circleId, setCircleId] = useState('all');
  const [dialog, setDialog] = useState(null); // null | { circle? }
  const [manage, setManage] = useState(false);
  const [circOpen, setCircOpen] = useState(false); // mobile: circles dropdown
  const circRef = useRef(null);
  const [circQ, setCircQ] = useState(''); // PC panel: filter when there are many circles

  const circle = circles.find((c) => c.id === circleId) || null;
  /* An event / day is in a circle when the whole thing is in it, or when some of its photos are. */
  const { idsOf, partial } = useMemo(() => {
    const mine = albums.filter((a) => ownerOf(a) === 'ashish').map((a) => a.id);
    const m = new Map();
    const part = new Map(); // circleId -> Map(albumId -> Set(photoId)) for events that are only partly in the circle
    for (const c of circles) {
      const whole = new Set(c.builtin ? [...c.albumIds, ...mine] : c.albumIds);
      const some = new Map();
      for (const a of albums) {
        if (whole.has(a.id)) continue;
        const inside = (byAlbum.get(a.id) || []).filter((p) => (p.circleIds || []).includes(c.id));
        if (inside.length) some.set(a.id, new Set(inside.map((p) => p.id)));
      }
      m.set(c.id, new Set([...whole, ...some.keys()]));
      part.set(c.id, some);
    }
    return { idsOf: m, partial: part };
  }, [circles, albums, byAlbum, photoCircles]);
  const onlyFor = (a) => (circle ? partial.get(circle.id)?.get(a.id) || null : null);
  useEffect(() => { if (circleId !== 'all' && !circle) setCircleId('all'); }, [circleId, circle]);

  // Only the posts inside the selected circle; "All" shows everything.
  const years = useMemo(() => {
    if (!circle) return allYears;
    const ids = idsOf.get(circle.id) || new Set();
    return allYears
      .map((y) => ({ ...y, events: y.events.filter((a) => ids.has(a.id)), dayAlbums: y.dayAlbums.filter((a) => ids.has(a.id)) }))
      .filter((y) => y.events.length + y.dayAlbums.length > 0);
  }, [allYears, circle, idsOf]);
  const countOf = (c) => allYears.reduce((n, y) => n + [...y.events, ...y.dayAlbums].filter((a) => (idsOf.get(c.id) || new Set()).has(a.id)).length, 0);
  useEffect(() => {
    if (!circOpen) return;
    const onDown = (e) => { if (!circRef.current?.contains(e.target)) setCircOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setCircOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [circOpen]);
  const totalAll = allYears.reduce((n, y) => n + y.events.length + y.dayAlbums.length, 0);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 760px)');
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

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
  }, [years, circleId]);

  const authorFor = (album) => {
    const id = ownerOf(album);
    const u = get(id);
    return { id, name: u.name, handle: u.name.toLowerCase().replace(/\s+/g, ''), you: id === session?.id };
  };

  const jumpTo = (year) => {
    setActive(year);
    document.getElementById(`y${year}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const links = years.map((y) => <a key={y.year} href={`#y${y.year}`} className={active === y.year ? 'on' : ''} aria-label={`Jump to ${y.year}`}>{y.year}</a>);

  return (
    <div className="tl">
      <header className="ap-head">
        <div>
          <p className="eyebrow tl-eyebrow">The story so far</p>
          <h1>Timeline</h1>
          <p className="tl-sub">Every event and random day, riding one line — newest first.</p>
        </div>
        <div className="row-wrap tl-ctl" style={{ gap: 8 }}>
          {years.length > 1 && (
            <Dropdown
              label="Jump to year"
              icon="calendar"
              align="right"
              value={active ?? years[0].year}
              onChange={jumpTo}
              options={years.map((y) => ({ value: y.year, label: String(y.year), hint: [...y.events, ...y.dayAlbums].length }))}
            />
          )}
          <Link prefetch={false} href="/events" className="btn btn-primary btn-sm">Events<Icon name="arrow" size={15} strokeWidth={2.2} /></Link>
        </div>
      </header>

      <div className="tl-body">
      <div className="circ-side" ref={circRef}>
      <div className="circ-mrow">
        <button type="button" className={`circ-toggle ${circOpen ? 'open' : ''}`} aria-haspopup="listbox" aria-expanded={circOpen} onClick={() => setCircOpen((o) => !o)} style={circle ? circleVars(circle) : { '--c': 'var(--terra)' }}>
          <i /><span className="circ-nm">{circle ? circle.name : 'All'}</span><b>{circle ? countOf(circle) : totalAll}</b>
          <Icon name="down" size={16} strokeWidth={2.4} className="circ-chev" />
        </button>
        <button type="button" className="circ-mnew" onClick={() => { setCircOpen(false); setDialog({}); }}><Icon name="plus" size={16} strokeWidth={2.5} />New</button>
      </div>
      <div className={`circ-bar ${circOpen ? 'open' : ''}`} role="tablist" aria-label="Circles">
        <div className="circ-head">
          <span>Circles</span>
          <button type="button" className="icon-btn tiny" onClick={() => { setCircOpen(false); setManage(true); }} aria-label="Edit circles" title="Edit circles"><Icon name="edit" size={14} /></button>
        </div>
        <button type="button" role="tab" aria-selected={circleId === 'all'} className={`circ-chip ${circleId === 'all' ? 'on' : ''}`} style={{ '--c': 'var(--terra)' }} onClick={() => { setCircleId('all'); setCircOpen(false); }}>
          <i /><span className="circ-nm">All</span><b>{totalAll}</b>
        </button>
        {circles.map((c) => (
          <button key={c.id} type="button" role="tab" aria-selected={circleId === c.id} className={`circ-chip ${circleId === c.id ? 'on' : ''}`} style={circleVars(c)} onClick={() => { setCircleId(c.id); setCircOpen(false); }}>
            {c.builtin ? <span className="circ-av" aria-hidden="true">{c.name.slice(0, 1)}</span> : <i />}<span className="circ-nm">{c.name}</span><b>{countOf(c)}</b>
          </button>
        ))}
        <button type="button" className="circ-chip circ-new" onClick={() => setDialog({})}><Icon name="plus" size={14} strokeWidth={2.6} />New circle</button>
      </div>
      <div className="circ-addcard">
        <button type="button" className="circ-add" onClick={() => setDialog({})}><Icon name="plus" size={18} strokeWidth={2.4} />New circle</button>
      </div>
      <section className="cpc" aria-label="Circles">
        <header className="cpc-head">
          <div>
            <h3>Circles</h3>
            <p>{plural(circles.length + 1, 'view')}</p>
          </div>
          <button type="button" className="cpc-edit" onClick={() => setManage(true)} aria-label="Edit circles" title="Edit circles"><Icon name="edit" size={15} /></button>
        </header>
        {circles.length > 6 && (
          <input className="cpc-search" type="search" value={circQ} onChange={(e) => setCircQ(e.target.value)} placeholder="Find a circle" aria-label="Find a circle" />
        )}
        <div className="cpc-grid" role="tablist" aria-label="Circles">
          {!circQ.trim() && (
            <button type="button" role="tab" aria-selected={circleId === 'all'} className={`cpc-tile ${circleId === 'all' ? 'on' : ''}`} style={{ '--c': 'var(--terra)' }} onClick={() => setCircleId('all')} title="Everything">
              <span className="cpc-ico all"><Icon name="grid" size={22} strokeWidth={2.1} /><b className="cpc-n">{totalAll}</b></span>
              <span className="cpc-nm">All</span>
            </button>
          )}
          {circles.filter((c) => c.name.toLowerCase().includes(circQ.trim().toLowerCase())).map((c) => (
            <button key={c.id} type="button" role="tab" aria-selected={circleId === c.id} className={`cpc-tile ${circleId === c.id ? 'on' : ''}`} style={circleVars(c)} onClick={() => setCircleId(c.id)} title={`${c.name} · ${plural(countOf(c), 'post')}`}>
              <span className={`cpc-ico ${c.icon ? 'has-img' : ''}`}>
                {c.icon ? <img src={c.icon} alt="" draggable={false} /> : <span className="cpc-ltr">{c.name.trim().slice(0, 1).toUpperCase() || '•'}</span>}
                <b className="cpc-n">{countOf(c)}</b>
              </span>
              <span className="cpc-nm">{c.name}</span>
            </button>
          ))}
          {circQ.trim() && !circles.some((c) => c.name.toLowerCase().includes(circQ.trim().toLowerCase())) && <p className="cpc-none">No circle called “{circQ.trim()}”.</p>}
        </div>
        <button type="button" className="cpc-new" onClick={() => setDialog({})}><Icon name="plus" size={16} strokeWidth={2.5} />New circle</button>
      </section>
      </div>
      <div className="tl-main">
      {manage && <ManageCircles circles={circles} countOf={countOf}
        onClose={() => setManage(false)}
        onNew={() => { setManage(false); setDialog({}); }}
        onEdit={(c) => { setManage(false); setDialog({ circle: c }); }}
        onDelete={(c) => { if (window.confirm(`Delete the circle “${c.name}”? Your photos stay untouched.`)) { actions.deleteCircle(c.id); if (circleId === c.id) setCircleId('all'); } }} />}
      {dialog && <CircleDialog circle={dialog.circle} onClose={() => setDialog(null)} onSaved={(id) => setCircleId(id)} />}

      <nav className="year-rail" aria-label="Years">{links}</nav>
      {years.length === 0 && <p className="year-empty">{circle ? 'Nothing in this circle yet — edit it to add events or days.' : 'Nothing archived yet.'}</p>}
      {years.map((y) => <YearSection key={y.year} data={y} narrow={narrow} authorFor={authorFor} onlyFor={onlyFor} />)}
      </div>
      </div>
    </div>
  );
}