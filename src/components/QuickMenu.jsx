'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { downloadPhotos } from '../core/download';
import { useLibrary } from '../core/store';
import { useSession } from '../core/session';
import { ownerOf } from '../core/users';

const HOLD_MS = 450; // how long a finger must stay down
const SLOP = 10; // moving further than this (px) is a scroll, not a hold

/* Hold a photo on a phone and an icon-only menu opens beside it. It stays open after the finger lifts and closes when you tap anywhere else.
   Usage: const qm = useQuickMenu(); <button {...qm.bind(photo, { disabled: selecting })} /> ... {qm.menu && <QuickMenu menu={qm.menu} onClose={qm.close} ... />} */
export function useQuickMenu() {
  const [menu, setMenu] = useState(null); // { photo, rect }
  const timer = useRef(null);
  const origin = useRef(null);
  const fired = useRef(false);
  const cancel = () => { clearTimeout(timer.current); timer.current = null; };
  const close = useCallback(() => setMenu(null), []);
  const bind = useCallback((photo, { disabled = false } = {}) => ({
    onTouchStart: (e) => {
      fired.current = false;
      if (disabled || e.touches.length !== 1) return;
      const t = e.touches[0];
      origin.current = { x: t.clientX, y: t.clientY };
      const el = e.currentTarget;
      cancel();
      timer.current = setTimeout(() => {
        fired.current = true;
        try { navigator.vibrate?.(12); } catch (err) { /* ignore */ }
        setMenu({ photo, rect: el.getBoundingClientRect() });
      }, HOLD_MS);
    },
    onTouchMove: (e) => {
      const t = e.touches[0];
      if (origin.current && Math.hypot(t.clientX - origin.current.x, t.clientY - origin.current.y) > SLOP) cancel();
    },
    onTouchEnd: (e) => { cancel(); if (fired.current) { if (e.cancelable) e.preventDefault(); setTimeout(() => { fired.current = false; }, 400); } },
    onTouchCancel: cancel,
    onContextMenu: (e) => { if (!disabled) e.preventDefault(); }, // no browser "save image" sheet on a hold
    onClickCapture: (e) => { if (fired.current) { e.preventDefault(); e.stopPropagation(); fired.current = false; } }, // the lift of the finger must not open the photo
  }), []);
  useEffect(() => cancel, []);
  return { menu, close, bind };
}

export function QuickMenu({ menu, onClose, onSelect, onEdit, onMove, canEdit }) {
  const { favPhotoIds, actions } = useLibrary();
  const me = useSession();
  const ref = useRef(null);
  const [pos, setPos] = useState(null);
  const p = menu.photo;
  const mine = canEdit ? canEdit(p) : (me?.role === 'admin' || ownerOf(p) === me?.id);
  const fav = favPhotoIds.has(p.id);

  // above the photo when there is room, otherwise below; always inside the screen
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, r = menu.rect, vw = window.innerWidth, vh = window.innerHeight;
    let left = r.left + r.width / 2 - w / 2;
    left = Math.max(8, Math.min(left, vw - w - 8));
    let top = r.top - h - 10;
    if (top < 8) top = Math.min(r.bottom + 10, vh - h - 8);
    if (top < 8) top = 8;
    setPos({ left, top });
  }, [menu]);

  // tap anywhere else (or scroll) closes it; the tap itself does nothing else
  useEffect(() => {
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
    const onDown = (e) => {
      if (ref.current?.contains(e.target)) return;
      onClose();
      document.addEventListener('click', swallow, true);
      setTimeout(() => document.removeEventListener('click', swallow, true), 450);
    };
    const gone = () => onClose();
    document.addEventListener('touchstart', onDown, true);
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('scroll', gone, true);
    window.addEventListener('resize', gone);
    return () => {
      document.removeEventListener('touchstart', onDown, true);
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('scroll', gone, true);
      window.removeEventListener('resize', gone);
    };
  }, [onClose]);

  const act = (fn) => () => { onClose(); fn(); };
  return (
    <div ref={ref} className="qm" role="menu" aria-label="Photo actions" style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: 'hidden' }}>
      <button type="button" role="menuitem" className={`qm-btn ${fav ? 'is-fav' : ''}`} aria-label={fav ? 'Remove from favourites' : 'Add to favourites'} onClick={act(() => actions.toggleFavPhoto(p.id))}>
        <Icon name="heart" size={20} strokeWidth={2.2} className={fav ? 'is-filled' : ''} />
      </button>
      {onSelect && mine && <button type="button" role="menuitem" className="qm-btn" aria-label="Select" onClick={act(() => onSelect(p))}><Icon name="check" size={20} strokeWidth={2.4} /></button>}
      {onEdit && mine && <button type="button" role="menuitem" className="qm-btn" aria-label="Change date or circles" onClick={act(() => onEdit(p))}><Icon name="calendar" size={20} /></button>}
      {onMove && mine && <button type="button" role="menuitem" className="qm-btn" aria-label="Move to an event or day" onClick={act(() => onMove(p))}><Icon name="folder" size={20} /></button>}
      <button type="button" role="menuitem" className="qm-btn" aria-label="Download" onClick={act(() => downloadPhotos([p]))}><Icon name="download" size={20} /></button>
      {mine && <button type="button" role="menuitem" className="qm-btn qm-danger" aria-label="Delete" onClick={act(() => { if (window.confirm('Delete this photo?')) actions.deletePhotos([p.id]); })}><Icon name="trash" size={20} /></button>}
    </div>
  );
}
