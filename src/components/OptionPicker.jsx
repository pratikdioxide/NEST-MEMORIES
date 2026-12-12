'use client';
import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import { fmtRange, plural } from '../core/utils';

/* Options for an event picker: grouped by year (newest first as given), with the date range and how many photos each event holds. */
export function eventOptions(events, photos = []) {
  const counts = new Map();
  const byId = new Map();
  for (const p of photos) {
    byId.set(p.id, p);
    if (p.albumId) counts.set(p.albumId, (counts.get(p.albumId) || 0) + 1);
  }
  return events.map((a) => {
    const n = counts.get(a.id) || 0;
    return {
      id: a.id,
      title: a.title,
      sub: `${fmtRange(a.date, a.endDate)} · ${plural(n, 'photo')}`,
      group: String(a.date || '').slice(0, 4) || 'Undated',
      cover: byId.get(a.cover) || null,
      search: `${a.title} ${a.date || ''}`,
    };
  });
}

function Cover({ photo }) {
  return (
    <span className="opk-cv" aria-hidden="true">
      {photo ? <PhotoImg photo={photo} badge="none" alt="" /> : <Icon name="image" size={18} />}
    </span>
  );
}

/* A dropdown that replaces the browser's plain <select>. It opens in the page (never clipped by the dialog), has a search box when
   the list is long, groups, a check on the chosen row, and works fully by keyboard (arrows, Home / End, Enter, Escape, type to search).
   options: [{ id, title, sub?, group?, search?, cover? }]. `cover` is a photo: a small picture is shown beside the row.
   On a wide screen (PC) the rows sit two to a line; on a phone one to a line. */
export default function OptionPicker({ label, value, onChange, options, placeholder = 'Choose…', searchPlaceholder = 'Search…', searchFrom = 8 }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const root = useRef(null);
  const list = useRef(null);
  const input = useRef(null);
  const uid = useId();
  const searchable = options.length >= searchFrom;
  const picked = options.find((o) => o.id === value) || null;
  const hasCovers = options.some((o) => 'cover' in o);

  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return options;
    return options.filter((o) => {
      const hay = `${o.title} ${o.sub || ''} ${o.group || ''} ${o.search || ''}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [options, q]);

  const close = () => { setOpen(false); setQ(''); };
  const choose = (o) => { if (o) onChange(o.id); close(); };

  const openIt = () => {
    const i = shown.findIndex((o) => o.id === value);
    setActive(i >= 0 ? i : 0);
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (!root.current?.contains(e.target)) close(); };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  useEffect(() => { // focus the search box (or the list) when it opens; bring the chosen row into view
    if (!open) return;
    if (searchable) input.current?.focus({ preventScroll: true }); else list.current?.focus({ preventScroll: true });
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
    root.current?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => { setActive(0); }, [q]);
  useEffect(() => { list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); root.current?.querySelector('.opk-btn')?.focus(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(shown.length - 1, i + 1)); }
    else if (e.key === 'ArrowRight' && !q) { e.preventDefault(); setActive((i) => Math.min(shown.length - 1, i + 1)); }
    else if (e.key === 'ArrowLeft' && !q) { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Home' && !q) { e.preventDefault(); setActive(0); }
    else if (e.key === 'End' && !q) { e.preventDefault(); setActive(Math.max(0, shown.length - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(shown[active]); }
    else if (e.key === 'Tab') close();
    else if (!searchable && e.key.length === 1 && /\S/.test(e.key)) { // no search box: typing jumps to the first row starting with that letter
      const k = e.key.toLowerCase();
      const i = shown.findIndex((o, idx) => idx > active && o.title.toLowerCase().startsWith(k));
      const j = i >= 0 ? i : shown.findIndex((o) => o.title.toLowerCase().startsWith(k));
      if (j >= 0) setActive(j);
    }
  };

  let lastGroup = null;
  return (
    <div className={`opk ${open ? 'is-open' : ''}`} ref={root}>
      <button type="button" className="opk-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={label}
        onClick={() => (open ? close() : openIt())}
        onKeyDown={(e) => { if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); openIt(); } }}>
        <span className="opk-val">
          {picked ? <>{hasCovers && <Cover photo={picked.cover} />}<span className="opk-tx"><b>{picked.title}</b>{picked.sub && <small>{picked.sub}</small>}</span></> : <span className="opk-ph">{placeholder}</span>}
        </span>
        <Icon name="down" size={16} strokeWidth={2.4} className="opk-chev" />
      </button>
      {open && (
        <div className="opk-panel" onKeyDown={onKey}>
          {searchable && (
            <div className="opk-search">
              <Icon name="search" size={15} strokeWidth={2.3} />
              <input ref={input} type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchPlaceholder}
                aria-label={searchPlaceholder} aria-controls={`${uid}-list`} aria-activedescendant={shown[active] ? `${uid}-${shown[active].id}` : undefined}
                autoComplete="off" spellCheck={false} />
              {q && <button type="button" className="opk-clear" aria-label="Clear search" onClick={() => { setQ(''); input.current?.focus(); }}><Icon name="close" size={14} strokeWidth={2.6} /></button>}
            </div>
          )}
          <ul id={`${uid}-list`} className="opk-list" role="listbox" aria-label={label} tabIndex={searchable ? -1 : 0} ref={list}
            aria-activedescendant={!searchable && shown[active] ? `${uid}-${shown[active].id}` : undefined}>
            {shown.length === 0 && <li className="opk-none" role="presentation">Nothing matches “{q.trim()}”.</li>}
            {shown.map((o, i) => {
              const head = o.group && o.group !== lastGroup ? <li key={`g-${o.group}`} className="opk-grp" role="presentation">{o.group}</li> : null;
              lastGroup = o.group || null;
              return (
                <Fragment key={o.id}>
                  {head}
                  <li id={`${uid}-${o.id}`} role="option" aria-selected={o.id === value} data-active={i === active}
                    className={`opk-opt ${o.id === value ? 'on' : ''} ${i === active ? 'act' : ''}`}
                    onPointerMove={() => i !== active && setActive(i)} onClick={() => choose(o)}>
                    {hasCovers && <Cover photo={o.cover} />}
                    <span className="opk-tx"><b>{o.title}</b>{o.sub && <small>{o.sub}</small>}</span>
                    {o.id === value && <Icon name="check" size={16} strokeWidth={3} className="opk-ck" />}
                  </li>
                </Fragment>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}