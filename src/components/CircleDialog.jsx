'use client';
import { useEffect, useMemo, useState } from 'react';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import { useLibrary } from '../core/store';
import { fmtDate, plural } from '../core/utils';
import { resizeImage } from '../core/profiles';

export const CIRCLE_COLORS = ['var(--terra)', 'var(--sky)', 'var(--rose)', 'var(--ochre)', 'var(--sage)'];

/* Create or edit a circle: a name, a colour and a hand-picked set of events / random days. */
export default function CircleDialog({ circle, onClose, onSaved }) {
  const { albums, byAlbum, actions } = useLibrary();
  const coverOf = (a) => { const l = byAlbum.get(a.id) || []; return l.find((p) => p.id === a.cover) || l[0] || null; };
  const [name, setName] = useState(circle?.name || '');
  const [tint, setTint] = useState(circle?.tint ?? 0);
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
    if (circle) { actions.updateCircle(circle.id, { name: name.trim(), tint, albumIds: ids, icon }); onSaved(circle.id); }
    else onSaved(actions.addCircle(name.trim(), ids, tint, icon));
    close();
  };

  return (
    <div className={`modal ${closing ? 'closing' : ''}`} role="dialog" aria-modal="true" aria-labelledby="circ-title">
      <div className="lb-scrim" onClick={close} />
      <div className="modal-card circ-card">
        <div className="modal-head">
          <h2 id="circ-title">{circle ? 'Edit circle' : 'New circle'}</h2>
          <button type="button" className="icon-btn" onClick={close} aria-label="Close"><Icon name="close" /></button>
        </div>
        <div className="modal-body">
          <div className="circ-icon-row">
            <span className="circ-icon-prev" style={{ '--c': CIRCLE_COLORS[tint % CIRCLE_COLORS.length] }} aria-hidden="true">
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
            <div className="lbl" style={{ marginTop: 6 }}>Colour
              <div className="circ-colors">
                {CIRCLE_COLORS.map((c, i) => (
                  <button key={c} type="button" className={tint === i ? 'on' : ''} style={{ '--c': c }} onClick={() => setTint(i)} aria-label={`Colour ${i + 1}`} aria-pressed={tint === i} />
                ))}
              </div>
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
    </div>
  );
}