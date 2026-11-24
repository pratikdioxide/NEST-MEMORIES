'use client';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Icon from '../../components/Icon';
import Collage from '../../components/Collage';
import Windowed from '../../components/Windowed';
import CircleDialog, { circleVars } from '../../components/CircleDialog';
import { splitCircles } from '../../core/circleColors';
import CircleLookDialog from '../../components/CircleLookDialog';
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
function Post({ album, side, index, authorFor, only, narrow }) {
  const author = authorFor(album);
  const { byAlbum, commentCount } = useLibrary();
  const { openViewer } = useUI();
  const full = byAlbum.get(album.id) || [];
  const list = only ? full.filter((p) => only.has(p.id)) : full; // in a circle, a post shows just the photos that are in it
  const cover = list.find((p) => p.id === album.cover) || list[0];
  const lead = cover ? [cover, ...list.filter((p) => p.id !== cover.id)] : list;
  const ids = list.map((p) => p.id);
  const isEvent = album.type === 'event';
  const when = fmtRange(album.date, album.endDate); // "24 Nov 2026" / "24–26 Nov 2026"
  const day = !album.endDate || album.endDate === album.date ? new Date(`${album.date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short' }) : '';
  const kindTag = <span className={`tl-kind ${isEvent ? 'ev' : 'dy'} ${narrow ? '' : 'chip'}`}><span className="tl-kico"><Icon name={isEvent ? 'sparkle' : 'calendar'} size={narrow ? 12 : 11} strokeWidth={2.4} /></span>{isEvent ? 'Event' : 'Random'}</span>;
  const comments = commentCount.get('album:' + album.id) || 0;
  const videos = list.filter((p) => p.kind === 'video').length;
  const images = list.length - videos;

  return (
    <article className={`tl-card ${side}`} style={{ '--i': Math.min(index, 6) }}>
      <span className="tl-dot" aria-hidden="true" />
      {narrow && kindTag}
      {!narrow && <time className="tl-vdate" dateTime={album.date}>{when}</time>}
      <header className={`tl-head ${narrow ? '' : 'pc'}`}>
        <UserCircle user={author.id} size="md" />
        <span className="tl-who">
          <span className="tl-name"><strong>{author.name}</strong>{author.you && <span className="tl-you">YOU</span>}</span>
          <small>@{author.handle}{narrow ? ` · ${when}` : ''}</small>
        </span>
        {!narrow && kindTag}
      </header>

      <Link prefetch={false} href={`/albums/${album.id}`} className="tl-title">{album.title}</Link>
      {album.description && <p className="tl-desc">{album.description}</p>}

      <div className="tl-media">
        {lead.length
          ? <Windowed estimate={250} margin={900}><Collage photos={lead} total={list.length} onPick={(i) => openViewer(ids, ids.indexOf(lead[i].id), { albumId: album.id })} /></Windowed>
          : <span className="tl-empty">No photos yet</span>}
      </div>

      <footer className="tl-actions">
        {!narrow && <time className="tl-when" dateTime={album.date}><Icon name="calendar" size={14} strokeWidth={2.2} />{day ? `${day}, ` : ''}{when}</time>}
        <Link prefetch={false} href={`/albums/${album.id}#comments`} className="tl-pill" title={comments ? plural(comments, 'comment') : 'Add a comment'} aria-label={comments ? plural(comments, 'comment') : 'Add a comment'}><Icon name="chat" size={15} />{comments}</Link>
        {images > 0 && <span className="tl-pill tl-count" title={plural(images, 'photo')} aria-label={plural(images, 'photo')}><Icon name="image" size={15} />{images}</span>}
        {videos > 0 && <span className="tl-pill tl-count tl-vid" title={plural(videos, 'video')} aria-label={plural(videos, 'video')}><Icon name="play" size={13} />{videos}</span>}
        <Link prefetch={false} href={`/albums/${album.id}`} className="tl-open">Open<Icon name="external" size={14} strokeWidth={2.2} /></Link>
      </footer>
    </article>
  );
}

const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function MonthGroup({ month, items, offset = 0, narrow, authorFor, onlyFor }) {
  const { byAlbum } = useLibrary();
  const memories = items.reduce((n, a) => n + (byAlbum.get(a.id) || []).length, 0);
  // Alternate sides across the WHOLE timeline (`offset` = posts before this month), so a month with one post doesn't always land on the left.
  // The right column starts lower than the left so the two sides interlock.
  const firstLeft = offset % 2 === 0; // which column holds this month's first post
  const left = narrow ? [] : items.filter((_, i) => (offset + i) % 2 === 0);
  const right = narrow ? items : items.filter((_, i) => (offset + i) % 2 === 1);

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
            {!firstLeft && left.length > 0 && right.length > 0 && <div className="tl-spacer" aria-hidden="true" />}
            {left.map((a) => <Post key={a.id} album={a} side="l" index={items.indexOf(a)} authorFor={authorFor} only={onlyFor(a)} narrow={narrow} />)}
          </div>
        )}
        <div className="tl-col r">
          {!narrow && firstLeft && left.length > 0 && right.length > 0 && <div className="tl-spacer" aria-hidden="true" />}
          {right.map((a) => <Post key={a.id} album={a} side="r" index={items.indexOf(a)} authorFor={authorFor} only={onlyFor(a)} narrow={narrow} />)}
        </div>
      </div>
    </div>
  );
}

function YearSection({ data, base = 0, narrow, authorFor, onlyFor }) {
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
  const secRef = useRef(null);
  const svgRef = useRef(null);
  const pathRef = useRef(null);

  /* PC: one winding line that passes through every card's dot, in time order (mobile keeps the plain dashed line). */
  useEffect(() => {
    const sec = secRef.current, svg = svgRef.current, path = pathRef.current;
    if (!sec || !svg || !path) return undefined;
    if (narrow) { path.setAttribute('d', ''); return undefined; }
    const draw = () => {
      const ctm = svg.getScreenCTM();
      if (!ctm) return;
      const inv = ctm.inverse();
      const to = (x, y) => { const q = new DOMPoint(x, y).matrixTransform(inv); return [q.x, q.y]; };
      const box = svg.getBoundingClientRect();
      const [w, h] = to(box.right, box.bottom);
      const dots = [...sec.querySelectorAll('.tl-dot')].map((d) => { const r = d.getBoundingClientRect(); return to(r.left + r.width / 2, r.top + r.height / 2); }).sort((a, b) => a[1] - b[1]);
      if (!dots.length) { path.setAttribute('d', ''); return; }
      const pts = [[w / 2, 70], ...dots, [w / 2, h - 6]];
      let d = `M${pts[0][0]} ${pts[0][1]}`;
      for (let i = 1; i < pts.length; i += 1) {
        const [x1, y1] = pts[i - 1], [x2, y2] = pts[i], m = (y2 - y1) / 2;
        d += ` C${x1} ${y1 + m} ${x2} ${y2 - m} ${x2} ${y2}`;
      }
      path.setAttribute('d', d);
    };
    draw();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(draw) : null;
    ro?.observe(sec);
    window.addEventListener('resize', draw);
    const t = setTimeout(draw, 400); // after images / fonts settle
    return () => { ro?.disconnect(); window.removeEventListener('resize', draw); clearTimeout(t); };
  }, [narrow, items]);

  return (
    <section ref={secRef} id={`y${data.year}`} data-year={data.year} className={`tl-sec ${narrow ? 'narrow' : ''}`}>
      <svg ref={svgRef} className="tl-wind" aria-hidden="true"><path ref={pathRef} /></svg>
      <div className="tl-badge">
        <strong>{data.year}</strong>
        <small>{plural(memories, 'memory', 'memories')}</small>
      </div>
      {months.map(({ month, list }, mi) => (
        <MonthGroup key={month.key} month={month} items={list} offset={base + months.slice(0, mi).reduce((n, m) => n + m.list.length, 0)} narrow={narrow} authorFor={authorFor} onlyFor={onlyFor} />
      ))}
    </section>
  );
}

/* PC: the circles panel is a floating pop-up (no blur, no dimming). It opens from the round Circles button, can be dragged anywhere,
   and when the page scrolls it shrinks back into that button. */
const POP_W = 228;
function flyTo(el, btn, opening, done) {
  if (!el || !btn || typeof el.animate !== 'function') { done?.(); return; }
  const a = el.getBoundingClientRect(), b = btn.getBoundingClientRect();
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + a.height / 2);
  const small = { transform: `translate(${dx}px, ${dy}px) scale(0.1)`, opacity: 0 };
  const big = { transform: 'translate(0px, 0px) scale(1)', opacity: 1 };
  const anim = el.animate(opening ? [small, big] : [big, small], { duration: opening ? 360 : 340, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'both' });
  anim.onfinish = () => {
    if (!opening && typeof btn.animate === 'function') btn.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.2)' }, { transform: 'scale(1)' }], { duration: 280, easing: 'ease-out' });
    done?.();
  };
}

function CirclesPopup({ btnRef, views, onEdit, onClose, children }) {
  const ref = useRef(null);
  const drag = useRef(null);
  const closing = useRef(false);
  const clampX = (x) => Math.min(Math.max(8, x), window.innerWidth - POP_W - 8);
  const clampY = (y) => Math.min(Math.max(8, y), window.innerHeight - 64);
  const [pos, setPos] = useState(() => {
    const r = document.querySelector('.tl')?.getBoundingClientRect(); // where the old panel used to sit: right column, under the header
    return { x: clampX(r ? r.right - 44 - POP_W : window.innerWidth - POP_W - 80), y: 142 };
  });
  const [dragging, setDragging] = useState(false);

  useLayoutEffect(() => { flyTo(ref.current, btnRef.current, true); }, []); // eslint-disable-line

  const close = () => {
    if (closing.current) return;
    closing.current = true;
    flyTo(ref.current, btnRef.current, false, onClose);
  };

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && close();
    let base = window.scrollY, t;
    const onScroll = () => { if (Math.abs(window.scrollY - base) > 60) close(); };
    const rebase = () => { base = window.scrollY; };
    t = setTimeout(rebase, 500); // ignore the small jump when a circle is picked and the list re-flows
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, { passive: true });
    const keep = () => { clearTimeout(t); t = setTimeout(rebase, 500); };
    window.addEventListener('nest-circle-pick', keep);
    return () => { clearTimeout(t); window.removeEventListener('keydown', onKey); window.removeEventListener('scroll', onScroll); window.removeEventListener('nest-circle-pick', keep); };
  }, []); // eslint-disable-line

  const down = (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const move = (e) => { if (drag.current) setPos({ x: clampX(e.clientX - drag.current.dx), y: clampY(e.clientY - drag.current.dy) }); };
  const up = () => { drag.current = null; setDragging(false); };

  return createPortal(
    <section ref={ref} className={`cpc cpc-pop ${dragging ? 'dragging' : ''}`} style={{ left: pos.x, top: pos.y }} role="dialog" aria-label="Circles">
      <header className="cpc-head cpc-drag" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} title="Drag to move">
        <div>
          <h3>Circles</h3>
          <p>{plural(views, 'view')}</p>
        </div>
        <span className="cpc-head-btns">
          <button type="button" className="cpc-edit" onClick={onEdit} aria-label="Edit circles" title="Edit circles"><Icon name="edit" size={15} /></button>
          <button type="button" className="cpc-edit" onClick={close} aria-label="Close" title="Close"><Icon name="close" size={15} /></button>
        </span>
      </header>
      {children}
    </section>,
    document.body
  );
}

/* Popup that lists every circle: tap the pencil to change its name / image / colour, "Events" to choose what is in it, the bin to delete it. */
function ManageCircles({ circles, countOf, onLook, onEvents, onNew, onDelete, onClose }) {
  const [closing, setClosing] = useState(false);
  const close = () => { if (closing) return; setClosing(true); setTimeout(onClose, 180); };
  const { people, other } = splitCircles(circles);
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
      <div className="modal-card sm cm-card">
        <div className="modal-head">
          <div>
            <h2 id="circ-man-title">Edit circles</h2>
            <p className="cm-sub">{plural(circles.length, 'circle')} · tap one to change its name, image or colour</p>
          </div>
          <button type="button" className="icon-btn" onClick={close} aria-label="Close"><Icon name="close" /></button>
        </div>
        <div className="modal-body">
          {[['People', 'people'], ['Other', 'other']].map(([label, key]) => {
            const list = key === 'people' ? people : other;
            return (
              <section key={key} className="cm-grp">
                <h3 className="cm-grp-h"><span>{label}</span><em>{list.length}</em></h3>
                <ul className="cm-list">
                  {list.map((c) => (
                    <li key={c.id} className="cm-row" style={circleVars(c)}>
                      <button type="button" className="cm-avabtn" onClick={() => onLook(c)} aria-label={`Customise ${c.name}`} title="Change name, image & colour">
                        <span className={`cm-ava ${c.icon ? 'has-img' : ''}`} aria-hidden="true">
                          {c.icon ? <img src={c.icon} alt="" draggable={false} /> : (c.name.trim().slice(0, 1).toUpperCase() || '•')}
                        </span>
                      </button>
                      <div className="cm-right">
                        <button type="button" className="cm-main" onClick={() => onLook(c)} aria-label={`Customise ${c.name}`} title="Change name, image & colour">
                          <span className="cm-info">
                            <strong>{c.name}</strong>
                            <small>{plural(countOf(c), 'post')}</small>
                          </span>
                        </button>
                        <span className="cm-acts">
                          <button type="button" className="cm-btn" onClick={() => onLook(c)} aria-label={`Edit ${c.name}`} title="Edit name, image & colour"><Icon name="edit" size={15} /></button>
                          <button type="button" className="cm-btn" onClick={() => onEvents(c)} aria-label={`Choose events for ${c.name}`} title="Choose events & days"><Icon name="layers" size={15} /></button>
                          {!c.builtin && <button type="button" className="cm-btn del" onClick={() => onDelete(c)} aria-label={`Delete ${c.name}`} title="Delete circle"><Icon name="trash" size={15} /></button>}
                        </span>
                      </div>
                    </li>
                  ))}
                  {list.length === 0 && <li className="cm-empty">{key === 'people' ? 'No people yet. Set a circle’s group to People.' : 'No other circles yet.'}</li>}
                </ul>
              </section>
            );
          })}
        </div>
        <div className="modal-foot spread">
          <span className="hint" style={{ margin: 0 }}>Deleting a circle never deletes photos.</span>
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
  const [wide, setWide] = useState(false); // PC (>= 1100px): circles live in a pop-up
  const [popOpen, setPopOpen] = useState(false);
  const popBtn = useRef(null);
  const [circleId, setCircleId] = useState('all');
  const [dialog, setDialog] = useState(null); // events step: null | { circle? | draft?, back: 'manage' | 'look' | 'create', from }
  const [manage, setManage] = useState(false);
  const [look, setLook] = useState(null); // name / image / colour step: null | { circle } to edit, or { create: true, draft } for a new circle; `from: 'manage'` adds a Back to Edit circles
  const startNew = (kind = 'other', from = null) => setLook({ create: true, draft: { name: '', icon: '', tint: 0, color: '', kind, albumIds: [] }, from });
  const [circOpen, setCircOpen] = useState(false); // mobile: circles dropdown
  const circRef = useRef(null);
  const [circQ, setCircQ] = useState(''); // PC panel: filter when there are many circles
  const [grpOpen, setGrpOpen] = useState({ person: false, other: false }); // PC panel: People / Other start hidden (tiny icons only)
  const pick = (id) => { setCircleId(id); window.dispatchEvent(new Event('nest-circle-pick')); };
  const toggleGrp = (k) => setGrpOpen((o) => ({ ...o, [k]: !o[k] }));

  const circle = circles.find((c) => c.id === circleId) || null;
  const { people: pplAll, other: othAll } = splitCircles(circles);
  const qn = circQ.trim().toLowerCase();
  const pplList = pplAll.filter((c) => c.name.toLowerCase().includes(qn));
  const othList = othAll.filter((c) => c.name.toLowerCase().includes(qn));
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
    const wq = window.matchMedia('(min-width: 1100px)');
    const onW = () => { setWide(wq.matches); if (!wq.matches) setPopOpen(false); };
    onW();
    wq.addEventListener('change', onW);
    return () => { mq.removeEventListener('change', on); wq.removeEventListener('change', onW); };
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
          <button ref={popBtn} type="button" className={`tl-circbtn ${popOpen ? 'on' : ''} ${circle ? 'has' : ''}`} style={circle ? circleVars(circle) : undefined} onClick={() => setPopOpen((o) => !o)} aria-haspopup="dialog" aria-expanded={popOpen} aria-label="Circles" title={circle ? `Circles · ${circle.name}` : 'Circles'}><Icon name="layers" size={18} strokeWidth={2.2} /></button>
        </div>
      </header>

      <div className="tl-body">
      <div className="circ-side" ref={circRef}>
      <div className="circ-mrow">
        <button type="button" className={`circ-toggle ${circOpen ? 'open' : ''}`} aria-haspopup="listbox" aria-expanded={circOpen} onClick={() => setCircOpen((o) => !o)} style={circle ? circleVars(circle) : { '--c': 'var(--terra)' }}>
          <i /><span className="circ-nm">{circle ? circle.name : 'All'}</span><b>{circle ? countOf(circle) : totalAll}</b>
          <Icon name="down" size={16} strokeWidth={2.4} className="circ-chev" />
        </button>
        <button type="button" className="circ-mnew" onClick={() => { setCircOpen(false); startNew(); }}><Icon name="plus" size={16} strokeWidth={2.5} />New</button>
      </div>
      <div className={`circ-bar ${circOpen ? 'open' : ''}`} role="tablist" aria-label="Circles">
        <div className="circ-head">
          <span>Circles</span>
          <button type="button" className="icon-btn tiny" onClick={() => { setCircOpen(false); setManage(true); }} aria-label="Edit circles" title="Edit circles"><Icon name="edit" size={14} /></button>
        </div>
        <button type="button" role="tab" aria-selected={circleId === 'all'} className={`circ-chip ${circleId === 'all' ? 'on' : ''}`} style={{ '--c': 'var(--terra)' }} onClick={() => { setCircleId('all'); setCircOpen(false); }}>
          <i /><span className="circ-nm">All</span><b>{totalAll}</b>
        </button>
        {[['People', pplList], ['Other', othList]].map(([label, list]) => (list.length > 0 || !circQ) && (
          <Fragment key={label}>
            <span className="circ-grp">{label}<em>{list.length}</em></span>
            {list.map((c) => (
              <button key={c.id} type="button" role="tab" aria-selected={circleId === c.id} className={`circ-chip ${circleId === c.id ? 'on' : ''}`} style={circleVars(c)} onClick={() => { setCircleId(c.id); setCircOpen(false); }}>
                {c.icon ? <span className="circ-man-ico" aria-hidden="true"><img src={c.icon} alt="" draggable={false} /></span> : c.builtin ? <span className="circ-av" aria-hidden="true">{c.name.slice(0, 1)}</span> : <i />}<span className="circ-nm">{c.name}</span><b>{countOf(c)}</b>
              </button>
            ))}
          </Fragment>
        ))}
        <button type="button" className="circ-chip circ-new" onClick={() => startNew()}><Icon name="plus" size={14} strokeWidth={2.6} />New circle</button>
      </div>
      <div className="circ-addcard">
        <button type="button" className="circ-add" onClick={() => startNew()}><Icon name="plus" size={18} strokeWidth={2.4} />New circle</button>
      </div>
      </div>
      <div className="tl-main">
      {manage && <ManageCircles circles={circles} countOf={countOf}
        onClose={() => setManage(false)}
        onNew={() => { setManage(false); startNew('other', 'manage'); }}
        onLook={(c) => { setManage(false); setLook({ circle: c, from: 'manage' }); }}
        onEvents={(c) => { setManage(false); setDialog({ circle: c, back: 'manage' }); }}
        onDelete={(c) => { if (window.confirm(`Delete the circle “${c.name}”? Your photos stay untouched.`)) { actions.deleteCircle(c.id); if (circleId === c.id) setCircleId('all'); } }} />}
      {look && <CircleLookDialog
        circle={look.create ? null : (circles.find((c) => c.id === look.circle.id) || look.circle)}
        draft={look.draft}
        onClose={() => setLook(null)}
        onBack={look.from === 'manage' ? () => { setLook(null); setManage(true); } : null}
        onEvents={look.create ? null : () => { const c = circles.find((x) => x.id === look.circle.id) || look.circle; setLook(null); setDialog({ circle: c, back: 'look', from: look.from }); }}
        onNext={(d) => { setLook(null); setDialog({ draft: d, back: 'create', from: look.from }); }} />}
      {dialog && <CircleDialog
        circle={dialog.circle ? (circles.find((c) => c.id === dialog.circle.id) || dialog.circle) : null}
        draft={dialog.draft}
        onClose={() => setDialog(null)}
        onBack={(ids) => {
          const d = dialog; setDialog(null);
          if (d.back === 'manage') setManage(true);
          else if (d.back === 'look') setLook({ circle: d.circle, from: d.from });
          else setLook({ create: true, draft: { ...d.draft, albumIds: ids }, from: d.from });
        }}
        onSaved={(id) => setCircleId(id)} />}

      {wide && popOpen && (
        <CirclesPopup btnRef={popBtn} views={circles.length + 1} onEdit={() => { setPopOpen(false); setManage(true); }} onClose={() => setPopOpen(false)}>
        {circles.length > 6 && (
          <input className="cpc-search" type="search" value={circQ} onChange={(e) => setCircQ(e.target.value)} placeholder="Find a circle" aria-label="Find a circle" />
        )}
        <div className="cpc-body" role="tablist" aria-label="Circles">
          {(() => {
            const me = !circQ.trim() ? (pplList.find((c) => c.builtin) || pplList[0] || null) : null; /* Ashish sits beside "All" */
            return (
              <>
                {!circQ.trim() && (
                  <div className="cpc-grid cpc-all cpc-toprow">
                    <button type="button" role="tab" aria-selected={circleId === 'all'} className={`cpc-tile all ${circleId === 'all' ? 'on' : ''}`} style={{ '--c': 'var(--terra)' }} onClick={() => pick('all')} title="Everything">
                      <span className="cpc-ico all"><Icon name="grid" size={18} strokeWidth={2.1} /><b className="cpc-n">{totalAll}</b></span>
                      <span className="cpc-allt"><strong>All</strong></span>
                    </button>
                    {me && (
                      <button type="button" role="tab" aria-selected={circleId === me.id} className={`cpc-tile all ${circleId === me.id ? 'on' : ''}`} style={circleVars(me)} onClick={() => pick(me.id)} title={`${me.name} · ${plural(countOf(me), 'post')}`}>
                        <span className={`cpc-ico ${me.icon ? 'has-img' : ''}`}>
                          {me.icon ? <img src={me.icon} alt="" draggable={false} /> : <span className="cpc-ltr">{me.name.trim().slice(0, 1).toUpperCase() || '•'}</span>}
                          <b className="cpc-n">{countOf(me)}</b>
                        </span>
                        <span className="cpc-allt"><strong>{me.name}</strong></span>
                      </button>
                    )}
                  </div>
                )}
                {[['People', 'person', me ? pplList.filter((c) => c.id !== me.id) : pplList], ['Other', 'other', othList]].map(([label, kind, list]) => (list.length > 0 || !circQ.trim()) && (
                  <section key={kind} className={`cpc-sec ${grpOpen[kind] || circQ.trim() ? 'open' : 'shut'}`} aria-label={label}>
                    <h4 className="cpc-grp">
                      <button type="button" className="cpc-grp-t" aria-expanded={!!(grpOpen[kind] || circQ.trim())} onClick={() => toggleGrp(kind)} title={grpOpen[kind] ? `Hide ${label}` : `Show ${label}`}>
                        <Icon name="right" size={12} strokeWidth={2.8} className="cpc-chev" /><span>{label}</span><em>{list.length}</em>
                      </button>
                      <button type="button" className="cpc-grp-add" onClick={() => { setPopOpen(false); startNew(kind); }} aria-label={`New ${kind === 'person' ? 'person' : 'other'} circle`} title={`New circle in ${label}`}><Icon name="plus" size={13} strokeWidth={2.8} /></button>
                    </h4>
                    {list.length === 0
                      ? (grpOpen[kind] || circQ.trim()) && <p className="cpc-empty">{kind === 'person' ? 'Add someone with +' : 'Nothing here yet'}</p>
                      : (grpOpen[kind] || circQ.trim())
                        ? (
                          <div className="cpc-grid in">
                            {list.map((c) => (
                              <button key={c.id} type="button" role="tab" aria-selected={circleId === c.id} className={`cpc-tile ${circleId === c.id ? 'on' : ''}`} style={circleVars(c)} onClick={() => pick(c.id)} title={`${c.name} · ${plural(countOf(c), 'post')}`}>
                                <span className={`cpc-ico ${c.icon ? 'has-img' : ''}`}>
                                  {c.icon ? <img src={c.icon} alt="" draggable={false} /> : <span className="cpc-ltr">{c.name.trim().slice(0, 1).toUpperCase() || '•'}</span>}
                                  <b className="cpc-n">{countOf(c)}</b>
                                </span>
                                <span className="cpc-nm">{c.name}</span>
                              </button>
                            ))}
                          </div>
                        )
                        : (
                          <div className="cpc-mini" role="group" aria-label={`${label} (hidden)`}>
                            {list.map((c) => (
                              <button key={c.id} type="button" role="tab" aria-selected={circleId === c.id} className={`cpc-mi ${circleId === c.id ? 'on' : ''}`} style={circleVars(c)} onClick={() => pick(c.id)} title={`${c.name} · ${plural(countOf(c), 'post')}`} aria-label={c.name}>
                                <span className={`cpc-ico ${c.icon ? 'has-img' : ''}`}>
                                  {c.icon ? <img src={c.icon} alt="" draggable={false} /> : <span className="cpc-ltr">{c.name.trim().slice(0, 1).toUpperCase() || '•'}</span>}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                  </section>
                ))}
              </>
            );
          })()}
          {circQ.trim() && pplList.length + othList.length === 0 && <p className="cpc-none">No circle called “{circQ.trim()}”.</p>}
        </div>
        <button type="button" className="cpc-new" onClick={() => { setPopOpen(false); startNew(); }}><Icon name="plus" size={16} strokeWidth={2.5} />New circle</button>
        </CirclesPopup>
      )}
      <nav className="year-rail" aria-label="Years">{links}</nav>
      {years.length === 0 && <p className="year-empty">{circle ? 'Nothing in this circle yet — edit it to add events or days.' : 'Nothing archived yet.'}</p>}
      {years.map((y, yi) => <YearSection key={y.year} data={y} base={years.slice(0, yi).reduce((n, v) => n + v.events.length + v.dayAlbums.length, 0)} narrow={narrow} authorFor={authorFor} onlyFor={onlyFor} />)}
      </div>
      </div>
    </div>
  );
}