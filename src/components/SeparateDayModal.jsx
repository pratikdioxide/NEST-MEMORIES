'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import { useLibrary } from '../core/store';
import { useUI } from '../core/ui';
import { notify } from '../core/toast';
import { fmtBytes, fmtDate, fmtDur, plural } from '../core/utils';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/* Modal to split selected photos/videos out of a Random day card into a brand-new separate Random card on the exact same date. */
export default function SeparateDayModal({ album, photos = [], initialSelected = [], onClose, onDone }) {
  const { albums, actions } = useLibrary();
  const { viewer, openViewer } = useUI();
  const router = useRouter();
  const [sel, setSel] = useState(() => new Set(initialSelected.filter((id) => photos.some((p) => p.id === id))));
  const [title, setTitle] = useState('');
  const [closing, setClosing] = useState(false);
  const closeRef = useRef(null);
  const viewerOpenRef = useRef(false);
  viewerOpenRef.current = Boolean(viewer);

  const requestClose = () => { if (closing) return; setClosing(true); setTimeout(onClose, 200); };
  closeRef.current = requestClose;

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !viewerOpenRef.current) closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, []);

  const placeholderTitle = useMemo(() => {
    const sameDayCount = albums.filter((a) => a.type === 'day' && a.date === album.date).length;
    const wd = WEEKDAYS[new Date(album.date + 'T00:00:00Z').getUTCDay()] || 'Day';
    const base = sel.size === 1 ? `${wd} single` : `${wd} snaps`;
    return `${base} ${sameDayCount + 1}`;
  }, [albums, album.date, sel.size]);

  const allIds = useMemo(() => photos.map((p) => p.id), [photos]);

  const toggle = (id) => {
    setSel((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const total = photos.length;
  const pickedCount = sel.size;
  const stayCount = total - pickedCount;
  const tooMany = pickedCount >= total;
  const canSubmit = pickedCount > 0 && stayCount > 0;

  const submit = (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    const orderedIds = photos.filter((p) => sel.has(p.id)).map((p) => p.id);
    const res = actions.separateDay(album.id, orderedIds, { title: title.trim() });
    if (res?.albumId) {
      const newName = title.trim() || placeholderTitle;
      notify({
        key: 'sep-day',
        type: 'success',
        title: 'Separated into a new card',
        text: `${plural(orderedIds.length, 'memory', 'memories')} moved to “${newName}” on ${fmtDate(album.date)}.`,
        action: { label: 'Open card', onClick: () => router.push(`/albums/${res.albumId}`) },
      });
      onDone?.(res);
      requestClose();
    }
  };

  return createPortal(
    <div className={`modal ${closing ? 'closing' : ''}`} role="dialog" aria-modal="true" aria-labelledby="sep-title">
      <div className="lb-scrim" onClick={requestClose} />
      <div className="modal-card sep-modal">
        <div className="modal-head">
          <div>
            <h2 id="sep-title">Separate into new card</h2>
            <p className="up-sub">{fmtDate(album.date)} · {album.title} · {plural(total, 'item')}</p>
          </div>
          <button type="button" className="icon-btn" onClick={requestClose} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>

        <form className="modal-form" onSubmit={submit}>
          <div className="modal-body sep-body">
            <label className="lbl sep-name-lbl">
              <span>New card name (optional)</span>
              <input
                className="field"
                value={title}
                maxLength={200}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={placeholderTitle}
              />
            </label>

            <div className="sep-bar">
              <span className="sep-summary">
                {pickedCount === 0
                  ? `Showing all ${plural(total, 'memory', 'memories')}. Tap cards to move them into a separate post.`
                  : tooMany
                    ? 'Leave at least 1 memory in the original card to split it.'
                    : `${plural(stayCount, 'memory', 'memories')} staying · ${plural(pickedCount, 'memory', 'memories')} moving to new card`}
              </span>
              {pickedCount > 0 && (
                <button type="button" className="btn btn-ghost btn-xs" onClick={() => setSel(new Set())}>
                  Clear
                </button>
              )}
            </div>

            <div className="sep-grid-wrap">
              <div className="sep-grid" role="group" aria-label="Select memories to separate">
                {photos.map((p, i) => {
                  const on = sel.has(p.id);
                  const isVid = p.kind === 'video';
                  const dur = isVid && p.duration ? fmtDur(p.duration) : '';
                  const label = (p.caption || '').trim() || p.name || (isVid ? `Video ${i + 1}` : `Photo ${i + 1}`);
                  const onKeyDown = (e) => {
                    if (e.key === ' ' || e.key === 'Enter') {
                      e.preventDefault();
                      toggle(p.id);
                    }
                  };

                  return (
                    <div
                      key={p.id}
                      role="checkbox"
                      tabIndex={0}
                      aria-checked={on}
                      aria-label={`${on ? 'Deselect' : 'Select'} ${label}`}
                      className={`sep-card ${on ? 'is-on' : ''}`}
                      onClick={() => toggle(p.id)}
                      onKeyDown={onKeyDown}
                    >
                      <div className="sep-card-media">
                        <PhotoImg photo={p} badge="sm" />
                        <button
                          type="button"
                          className="sep-preview-btn"
                          aria-label={`Preview ${label}`}
                          title="Open preview"
                          onClick={(e) => {
                            e.stopPropagation();
                            openViewer(allIds, i, { albumId: album.id });
                          }}
                        >
                          <Icon name="eye" size={13} strokeWidth={2.2} />
                        </button>
                        <span className={`sep-chk ${on ? 'on' : ''}`} aria-hidden="true">
                          {on && <Icon name="check" size={12} strokeWidth={3} />}
                        </span>
                      </div>

                      <div className="sep-card-info">
                        <span className="sep-card-name" title={label}>{label}</span>
                        <span className="sep-card-meta">
                          {isVid ? (dur ? `Video · ${dur}` : 'Video') : 'Photo'}
                          {Number(p.size) > 0 ? ` · ${fmtBytes(p.size)}` : ''}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <p className="hint sep-note">
              Both cards will stay on {fmtDate(album.date)} as separate Random posts on your Timeline.
            </p>
          </div>

          <div className="modal-foot">
            <button type="button" className="btn btn-ghost" onClick={requestClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
              <Icon name="split" size={15} />
              <span>{pickedCount > 0 && !tooMany ? `Create card (${pickedCount})` : 'Create separate card'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
