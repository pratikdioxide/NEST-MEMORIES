'use client';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import { useLibrary } from '../core/store';
import { fmtDate, plural } from '../core/utils';
import { resizeImage } from '../core/profiles';

/* The first five are the original theme colours (existing circles keep theirs); the rest are new solids, then ready-made gradients. */
const SOLIDS = ['var(--terra)', 'var(--sky)', 'var(--rose)', 'var(--ochre)', 'var(--sage)',
  '#ef4444', '#f97316', '#f59e0b', '#84cc16', '#10b981', '#14b8a6', '#06b6d4', '#3b82f6', '#6366f1', '#8b5cf6', '#d946ef', '#ec4899', '#78716c'];
const GRADS = [['#f97316', '#ec4899'], ['#06b6d4', '#3b82f6'], ['#10b981', '#3b82f6'], ['#8b5cf6', '#ec4899'],
  ['#f59e0b', '#ef4444'], ['#84cc16', '#14b8a6'], ['#6366f1', '#06b6d4'], ['#f43f5e', '#f59e0b']];
export const CIRCLE_COLORS = [...SOLIDS, ...GRADS.map((g) => g[0])]; // one solid per tint; gradients use their first colour as the solid

/* CSS variables for a circle: --c is its solid colour (rings, highlights), --g its fill (solid or gradient).
   A custom colour ("#a" or "#a,#b") wins over the preset `tint`. */
export function circleVars(c) {
  const col = c?.color;
  if (col) {
    const [a, b] = col.split(',');
    return { '--c': a, '--g': b ? `linear-gradient(135deg, ${a}, ${b})` : a };
  }
  const i = (c?.tint ?? 0) % CIRCLE_COLORS.length;
  const g = i >= SOLIDS.length ? GRADS[i - SOLIDS.length] : null;
  return { '--c': CIRCLE_COLORS[i], '--g': g ? `linear-gradient(135deg, ${g[0]}, ${g[1]})` : CIRCLE_COLORS[i] };
}

/* Create or edit a circle: a name, a colour and a hand-picked set of events / random days. */
export default function CircleDialog({ circle, onClose, onSaved }) {
  const { albums, byAlbum, actions } = useLibrary();
  const coverOf = (a) => { const l = byAlbum.get(a.id) || []; return l.find((p) => p.id === a.cover) || l[0] || null; };
  const [name, setName] = useState(circle?.name || '');
  const [tint, setTint] = useState(circle?.tint ?? 0);
  const initCustom = (circle?.color || '').split(',');
  const [customOn, setCustomOn] = useState(!!circle?.color);
  const [ca, setCa] = useState(initCustom[0] || '#6366f1');
  const [cb, setCb] = useState(initCustom[1] || '#ec4899');
  const [cgrad, setCgrad] = useState(initCustom.length > 1);
  const color = customOn ? (cgrad ? `${ca},${cb}` : ca) : '';
  const vars = circleVars({ tint, color });
  const [icon, setIcon] = useState(circle?.icon || '');
  const [iconErr, setIconErr] = useState('');
  const [picked, setPicked] = useState(() => new Set(circle?.albumIds || []));
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');
  const [closing, setClosing] = useState(false);
  const close = () => { if (closing) return; setClosing(true); setTimeout(onClose, 180); };

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }); // eslint-disable-line

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return [...albums]
      .filter((a) => (filter === 'all' || (filter === 'event' ? a.type === 'event' : a.type === 'day')) && (!t || a.title.toLowerCase().includes(t)))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [albums, q, filter]);

  const pickIcon = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { setIconErr('Please choose an image file.'); return; }
    try { setIcon(await resizeImage(file, 160)); setIconErr(''); }
    catch (err) { setIconErr('Could not read that image. Try a JPG or PNG.'); }
  };
  const toggle = (id) => setPicked((cur) => { const n = new Set(cur); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const can = name.trim() && picked.size > 0;

  const save = () => {
    if (!can) return;
    const ids = albums.filter((a) => picked.has(a.id)).map((a) => a.id);
    if (circle) { actions.updateCircle(circle.id, { name: name.trim(), tint, albumIds: ids, icon, color }); onSaved(circle.id); }
    else onSaved(actions.addCircle(name.trim(), ids, tint, icon, color));
    close();
  };

  return createPortal(
    <div className={`modal ${closing ? 'closing' : ''}`} role="dialog" aria-modal="true" aria-labelledby="circ-title">
      <div className="lb-scrim" onClick={close} />
      <div className="modal-card circ-card">
        <div className="modal-head">
          <h2 id="circ-title">{circle ? 'Edit circle' : 'New circle'}</h2>
          <button type="button" className="icon-btn" onClick={close} aria-label="Close"><Icon name="close" /></button>
        </div>
        <div className="modal-body">
          <div className="circ-icon-row">
            <span className={`circ-icon-prev ${icon ? 'has-img' : ''}`} style={vars} aria-hidden="true">
              {icon ? <img src={icon} alt="" draggable={false} /> : (name.trim().slice(0, 1).toUpperCase() || <Icon name="image" size={20} />)}
            </span>
            <span className="circ-icon-ctl">
              <strong>Circle icon</strong>
              <span className="circ-icon-btns">
                <label className="btn btn-ghost btn-sm circ-icon-up">
                  <input type="file" accept="image/*" onChange={pickIcon} hidden />
                  {icon ? 'Change icon' : 'Upload icon'}
                </label>
                {icon && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setIcon('')}>Remove</button>}
              </span>
              {iconErr && <small className="circ-icon-err">{iconErr}</small>}
            </span>
          </div>
          <div className="circ-top">
            <label className="lbl" style={{ marginTop: 6, flex: 1 }}>Circle name
              <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Trips, Friends, Family…" maxLength={24} autoFocus />
            </label>
            <div className="lbl" style={{ marginTop: 6 }}>Colour {icon ? <small className="circ-ring-note">· used as the icon’s border</small> : null}
              <div className="circ-colors">
                {CIRCLE_COLORS.map((c, i) => (
                  <button key={i} type="button" className={!customOn && tint === i ? 'on' : ''} style={circleVars({ tint: i })} onClick={() => { setTint(i); setCustomOn(false); }} aria-label={`Colour ${i + 1}`} aria-pressed={!customOn && tint === i} />
                ))}
                <button type="button" className={`circ-custom ${customOn ? 'on' : ''}`} style={customOn ? circleVars({ color }) : undefined} onClick={() => setCustomOn(true)} aria-label="Custom colour or gradient" aria-pressed={customOn} title="Custom colour / gradient"><Icon name="plus" size={13} strokeWidth={3} /></button>
              </div>
              {customOn && (
                <div className="circ-custom-panel">
                  <input type="color" value={ca} onChange={(e) => setCa(e.target.value)} aria-label="First colour" />
                  {cgrad && <input type="color" value={cb} onChange={(e) => setCb(e.target.value)} aria-label="Second colour" />}
                  <label className="circ-grad-toggle"><input type="checkbox" checked={cgrad} onChange={(e) => setCgrad(e.target.checked)} /> Gradient</label>
                  <span className="circ-custom-prev" style={{ background: vars['--g'] }} aria-hidden="true" />
                </div>
              )}
            </div>
          </div>

          <div className="circ-tools">
            <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search events and days" />
            <div className="seg" role="group" aria-label="Show">
              {[['all', 'All'], ['event', 'Events'], ['day', 'Random']].map(([k, l]) => (
                <button key={k} type="button" className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{l}</button>
              ))}
            </div>
          </div>

          {picked.size > 0 && (
            <div className="circ-strip" aria-label="Chosen so far">
              {albums.filter((a) => picked.has(a.id)).slice(0, 12).map((a) => { const c = coverOf(a); return <span key={a.id} className="circ-mini" title={a.title}>{c ? <PhotoImg photo={c} /> : null}</span>; })}
              {picked.size > 12 && <span className="circ-mini more">+{picked.size - 12}</span>}
            </div>
          )}
          <ul className="circ-list">
            {list.map((a) => (
              <li key={a.id}>
                <label className={`circ-row ${picked.has(a.id) ? 'on' : ''}`}>
                  <input type="checkbox" checked={picked.has(a.id)} onChange={() => toggle(a.id)} />
                  <span className="circ-check"><Icon name="check" size={13} strokeWidth={3} /></span>
                  <span className="circ-thumb" aria-hidden="true">{coverOf(a) ? <PhotoImg photo={coverOf(a)} /> : <Icon name="image" size={16} />}</span>
                  <span className="circ-title">{a.title}</span>
                  <small>{fmtDate(a.date)}</small>
                  <span className={`tl-kind static ${a.type === 'event' ? 'ev' : 'dy'}`}>{a.type === 'event' ? 'Event' : 'Random'}</span>
                </label>
              </li>
            ))}
            {list.length === 0 && <li className="year-empty">Nothing matches.</li>}
          </ul>
        </div>
        <div className="modal-foot spread">
          <span className="hint" style={{ margin: 0 }}>{plural(picked.size, 'item')} selected</span>
          <span style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-ghost" onClick={close}>Cancel</button>
            <button type="button" className="btn btn-orange" disabled={!can} onClick={save}>{circle ? 'Save circle' : 'Create circle'}</button>
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
}
