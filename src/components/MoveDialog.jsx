'use client';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import { useLibrary } from '../core/store';
import { fmtDate, plural, todayISO } from '../core/utils';

/* "Add to…" dialog: file lobby photos into an existing event, a random day, or a brand-new event. */
export default function MoveDialog({ ids, onClose, onDone }) {
  const { events, albums, photoMap, actions } = useLibrary();
  const [mode, setMode] = useState(events.length ? 'event' : 'day');
  const [albumId, setAlbumId] = useState(events[0]?.id || '');
  const [date, setDate] = useState(todayISO());
  const [title, setTitle] = useState('');
  const [closing, setClosing] = useState(false);
  const closeRef = useRef(null);
  const requestClose = () => { if (closing) return; setClosing(true); setTimeout(onClose, 200); };
  closeRef.current = requestClose;

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, []);

  const thumbs = ids.slice(0, 5).map((id) => photoMap.get(id)).filter(Boolean);
  const existingDay = albums.find((a) => a.type === 'day' && a.date === date);
  const canSubmit = ids.length > 0 && (mode === 'event' ? !!albumId : mode === 'day' ? !!date : title.trim() && date);

  const submit = (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    const dest = mode === 'event' ? { kind: 'event', albumId } : mode === 'day' ? { kind: 'day', date } : { kind: 'new', title: title.trim(), date };
    const res = actions.filePhotos(ids, dest);
    onDone?.(res);
    requestClose();
  };

  const modes = [
    { id: 'event', label: 'Event', icon: 'folder' },
    { id: 'day', label: 'Random day', icon: 'calendar' },
    { id: 'new', label: 'New event', icon: 'sparkle' },
  ];

  return createPortal(
    <div className={`modal ${closing ? 'closing' : ''}`} role="dialog" aria-modal="true" aria-labelledby="mv-title">
      <div className="lb-scrim" onClick={requestClose} />
      <div className="modal-card sm">
        <div className="modal-head">
          <h2 id="mv-title">Add {plural(ids.length, 'photo')} to…</h2>
          <button type="button" className="icon-btn" onClick={requestClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <form className="modal-form" onSubmit={submit}>
          <div className="modal-body">
            <div className="mv-thumbs" aria-hidden="true">
              {thumbs.map((p) => <span key={p.id} className="mv-thumb"><PhotoImg photo={p} /></span>)}
              {ids.length > thumbs.length && <span className="mv-thumb mv-more">+{ids.length - thumbs.length}</span>}
            </div>

            <div className="seg mv-seg" role="radiogroup" aria-label="Destination">
              {modes.map((m) => (
                <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} className={mode === m.id ? 'on' : ''} onClick={() => setMode(m.id)}>
                  <Icon name={m.icon} size={15} />{m.label}
                </button>
              ))}
            </div>

            <div className="mv-fields" key={mode}>
              {mode === 'event' && (
                events.length ? (
                  <label className="lbl">Which event?
                    <select className="field" value={albumId} onChange={(e) => setAlbumId(e.target.value)}>
                      {events.map((a) => <option key={a.id} value={a.id}>{a.title} · {fmtDate(a.date)}</option>)}
                    </select>
                  </label>
                ) : <p className="hint">No events yet. Pick “New event” to start one.</p>
              )}
              {mode === 'day' && (
                <>
                  <label className="lbl">Which day?<input className="field" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
                  <p className="hint">{existingDay ? `Joins “${existingDay.title}” on ${fmtDate(date)}.` : `Starts a random day on ${date ? fmtDate(date) : 'that date'}.`}</p>
                </>
              )}
              {mode === 'new' && (
                <div className="row2">
                  <label className="lbl">Event name<input className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Goa trip" autoFocus /></label>
                  <label className="lbl">Date<input className="field" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
                </div>
              )}
            </div>
          </div>
          <div className="modal-foot">
            <button type="button" className="btn btn-ghost" onClick={requestClose}>Cancel</button>
            <button type="submit" className="btn btn-orange" disabled={!canSubmit}>Add {plural(ids.length, 'photo')}</button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
