'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import Icon from '../../components/Icon';
import Collage from '../../components/Collage';
import CircleDialog, { CIRCLE_COLORS } from '../../components/CircleDialog';
import { useLibrary } from '../../core/store';
import { useUI } from '../../core/ui';
import { MONTHS, fmtRange, plural } from '../../core/utils';

/* One "post" on the train line: an event or a random day. */
function Post({ album, side, index, author }) {
  const { byAlbum, commentCount } = useLibrary();
  const { openViewer } = useUI();
  const [copied, setCopied] = useState(false);
  const list = byAlbum.get(album.id) || [];
  const cover = list.find((p) => p.id === album.cover) || list[0];
  const lead = cover ? [cover, ...list.filter((p) => p.id !== cover.id)] : list;
  const ids = list.map((p) => p.id);
  const isEvent = album.type === 'event';
  const comments = commentCount.get('album:' + album.id) || 0;

  const share = async () => {
    const url = `${window.location.origin}/albums/${album.id}`;
    try {
      if (navigator.share) await navigator.share({ title: album.title, url });
      else { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    } catch (e) {}
  };

  return (
    <article className={`tl-card ${side}`} style={{ '--i': Math.min(index, 6) }}>
      <span className="tl-dot" aria-hidden="true" />
      <span className={`tl-kind ${isEvent ? 'ev' : 'dy'}`}><Icon name={isEvent ? 'sparkle' : 'calendar'} size={12} strokeWidth={2.4} />{isEvent ? 'Event' : 'Random'}</span>
      <header className="tl-head">
        <span className="avatar">{author.initial}</span>
        <span className="tl-who">
          <span className="tl-name"><strong>{author.name}</strong><span className="tl-you">YOU</span></span>
          <small>@{author.handle} · {fmtRange(album.date, album.endDate)}</small>
        </span>
      </header>

      <Link href={`/albums/${album.id}`} className="tl-title">{album.title}</Link>
      {album.description && <p className="tl-desc">{album.description}</p>}

      <div className="tl-media">
        {lead.length
          ? <Collage photos={lead} total={list.length} onPick={(i) => openViewer(ids, ids.indexOf(lead[i].id), { albumId: album.id })} />
          : <span className="tl-empty">No photos yet</span>}
      </div>

      <footer className="tl-actions">
        <Link href={`/albums/${album.id}#comments`} className="tl-pill"><Icon name="chat" size={15} />{comments ? plural(comments, 'comment') : 'Add a comment'}</Link>
        <button type="button" className="tl-pill" onClick={share}><Icon name={copied ? 'check' : 'share'} size={15} />{copied ? 'Link copied' : 'Share'}</button>
        <Link href={`/albums/${album.id}`} className="tl-open">Open<Icon name="external" size={14} strokeWidth={2.2} /></Link>
      </footer>
    </article>
  );
}

const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function MonthGroup({ month, items, narrow, author }) {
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
            {left.map((a) => <Post key={a.id} album={a} side="l" index={items.indexOf(a)} author={author} />)}
          </div>
        )}
        <div className="tl-col r">
          {!narrow && <div className="tl-spacer" aria-hidden="true" />}
          {right.map((a) => <Post key={a.id} album={a} side="r" index={items.indexOf(a)} author={author} />)}
        </div>
      </div>
    </div>
  );
}

function YearSection({ data, narrow, author }) {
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
        <MonthGroup key={month.key} month={month} items={list} narrow={narrow} author={author} />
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

  return (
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
              <li key={c.id} className="circ-man-row" style={{ '--c': CIRCLE_COLORS[c.tint % CIRCLE_COLORS.length] }}>
                <i aria-hidden="true" />
                <span className="circ-man-name">{c.name}</span>
                <small>{countOf(c)}</small>
                <button type="button" className="icon-btn tiny" onClick={() => onEdit(c)} aria-label={`Edit ${c.name}`} title="Edit"><Icon name="edit" size={14} /></button>
                <button type="button" className="icon-btn tiny" onClick={() => onDelete(c)} aria-label={`Delete ${c.name}`} title="Delete"><Icon name="trash" size={14} /></button>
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
    </div>
  );
}

export default function TimelinePage() {
  const { years: allYears, profile, circles, actions } = useLibrary();
  const [active, setActive] = useState(null);
  const [narrow, setNarrow] = useState(false);
  const [circleId, setCircleId] = useState('all');
  const [dialog, setDialog] = useState(null); // null | { circle? }
  const [manage, setManage] = useState(false);

  const circle = circles.find((c) => c.id === circleId) || null;
  useEffect(() => { if (circleId !== 'all' && !circle) setCircleId('all'); }, [circleId, circle]);

  // Only the posts inside the selected circle; "All" shows everything.
  const years = useMemo(() => {
    if (!circle) return allYears;
    const ids = new Set(circle.albumIds);
    return allYears
      .map((y) => ({ ...y, events: y.events.filter((a) => ids.has(a.id)), dayAlbums: y.dayAlbums.filter((a) => ids.has(a.id)) }))
      .filter((y) => y.events.length + y.dayAlbums.length > 0);
  }, [allYears, circle]);
  const countOf = (c) => allYears.reduce((n, y) => n + [...y.events, ...y.dayAlbums].filter((a) => c.albumIds.includes(a.id)).length, 0);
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

  const name = profile?.name?.trim() || 'Pratik';
  const author = { name, initial: name.slice(0, 1).toUpperCase(), handle: name.toLowerCase().replace(/\s+/g, '') };

  const links = years.map((y) => <a key={y.year} href={`#y${y.year}`} className={active === y.year ? 'on' : ''} aria-label={`Jump to ${y.year}`}>{y.year}</a>);

  return (
    <div className="tl">
      <header className="ap-head">
        <div>
          <p className="eyebrow">The story so far</p>
          <h1>Timeline</h1>
          <p>Every event and random day, riding one line — newest first.</p>
        </div>
        <div className="row-wrap" style={{ gap: 8 }}>
          <Link href="/photos" className="btn btn-ghost btn-sm"><Icon name="grid" size={15} />All photos</Link>
          <Link href="/events" className="btn btn-primary btn-sm">Events<Icon name="arrow" size={15} strokeWidth={2.2} /></Link>
        </div>
      </header>

      <div className="tl-body">
      <div className="circ-side">
      <div className="circ-bar" role="tablist" aria-label="Circles">
        <div className="circ-head">
          <span>Circles</span>
          <button type="button" className="icon-btn tiny" onClick={() => setManage(true)} aria-label="Edit circles" title="Edit circles"><Icon name="edit" size={14} /></button>
        </div>
        <button type="button" role="tab" aria-selected={circleId === 'all'} className={`circ-chip ${circleId === 'all' ? 'on' : ''}`} style={{ '--c': 'var(--terra)' }} onClick={() => setCircleId('all')}>
          <i />All<b>{totalAll}</b>
        </button>
        {circles.map((c) => (
          <button key={c.id} type="button" role="tab" aria-selected={circleId === c.id} className={`circ-chip ${circleId === c.id ? 'on' : ''}`} style={{ '--c': CIRCLE_COLORS[c.tint % CIRCLE_COLORS.length] }} onClick={() => setCircleId(c.id)}>
            <i />{c.name}<b>{countOf(c)}</b>
          </button>
        ))}
        <button type="button" className="circ-chip circ-new" onClick={() => setDialog({})}><Icon name="plus" size={14} strokeWidth={2.6} />New circle</button>
      </div>
      <div className="circ-addcard">
        <button type="button" className="circ-add" onClick={() => setDialog({})}><Icon name="plus" size={18} strokeWidth={2.4} />New circle</button>
      </div>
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
      {years.map((y) => <YearSection key={y.year} data={y} narrow={narrow} author={author} />)}
      </div>
      </div>
    </div>
  );
}