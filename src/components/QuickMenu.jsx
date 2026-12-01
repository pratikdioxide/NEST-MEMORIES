'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import { downloadPhotos } from '../core/download';
import { confirmDeletePhotos } from '../core/confirm';
import { useLibrary } from '../core/store';
import { useSession } from '../core/session';
import { ownerOf } from '../core/users';

const HOLD_MS = 380; // how long a finger must stay down
const SLOP = 10; // moving further than this (px) is a scroll, not a hold

/* Hold a photo on a phone (Pinterest style): the screen dims, the photo lifts up and round buttons fan out around your finger.
   Either lift your finger on a button, or lift and tap one. Tapping anywhere else closes it.
   Usage: const qm = useQuickMenu(); <button {...qm.bind(photo, { disabled: selecting })} /> ... {qm.menu && <QuickMenu menu={qm.menu} onClose={qm.close} ... />} */
export function useQuickMenu() {
  const [menu, setMenu] = useState(null); // { photo, rect, x, y, hot }
  const timer = useRef(null);
  const origin = useRef(null);
  const last = useRef(null);
  const fired = useRef(false);
  const cancel = () => { clearTimeout(timer.current); timer.current = null; };
  const close = useCallback(() => setMenu(null), []);
  const isOpen = !!menu;

  // while the menu is open the page must not scroll under the finger
  useEffect(() => {
    if (!isOpen) return undefined;
    const stop = (e) => { if (e.cancelable) e.preventDefault(); };
    document.addEventListener('touchmove', stop, { passive: false });
    document.documentElement.classList.add('qm-open');
    return () => { document.removeEventListener('touchmove', stop); document.documentElement.classList.remove('qm-open'); };
  }, [isOpen]);

  const btnAt = (pt) => (pt ? document.elementFromPoint(pt.x, pt.y)?.closest?.('[data-qm]') : null);

  /* `rectOf(el)` (optional): the box the lifted preview grows from (default: the whole element). Lets a person bubble lift just its round face. */
  const rectFor = (el, rectOf) => { try { return (rectOf && rectOf(el)) || el.getBoundingClientRect(); } catch (err) { return el.getBoundingClientRect(); } };
  const bind = useCallback((photo, { disabled = false, rectOf } = {}) => ({
    onTouchStart: (e) => {
      fired.current = false;
      if (disabled || e.touches.length !== 1) return;
      const t = e.touches[0];
      origin.current = last.current = { x: t.clientX, y: t.clientY };
      const el = e.currentTarget;
      cancel();
      timer.current = setTimeout(() => {
        fired.current = true;
        try { navigator.vibrate?.(14); } catch (err) { /* ignore */ }
        const o = origin.current;
        setMenu({ photo, rect: rectFor(el, rectOf), x: o.x, y: o.y, hot: null });
      }, HOLD_MS);
    },
    onTouchMove: (e) => {
      const t = e.touches[0];
      last.current = { x: t.clientX, y: t.clientY };
      if (!fired.current) {
        if (origin.current && Math.hypot(t.clientX - origin.current.x, t.clientY - origin.current.y) > SLOP) cancel();
        return;
      }
      // finger still down after the menu opened: light up the button under it
      const key = btnAt(last.current)?.getAttribute('data-qm') || null;
      setMenu((m) => (m && m.hot !== key ? { ...m, hot: key } : m));
    },
    onTouchEnd: (e) => {
      cancel();
      if (!fired.current) return;
      if (e.cancelable) e.preventDefault();
      const b = btnAt(last.current);
      if (b) b.click(); // lifted on a button: do it
      setTimeout(() => { fired.current = false; }, 400);
    },
    onTouchCancel: cancel,
    onContextMenu: (e) => { // right-click on a PC opens the same menu as a hold on a phone
      if (disabled) return;
      e.preventDefault();
      if (fired.current) return; // a phone hold already opened it
      cancel();
      setMenu({ photo, rect: rectFor(e.currentTarget, rectOf), x: e.clientX, y: e.clientY, hot: null });
    },
    onClickCapture: (e) => { if (fired.current) { e.preventDefault(); e.stopPropagation(); fired.current = false; } }, // the lift of the finger must not open the photo
  }), []);
  useEffect(() => cancel, []);
  return { menu, close, bind };
}

const BTN = 40; // button size
const GAP = 4; // minimum space between two neighbouring buttons
const EDGE = 2; // minimum space between a button and the photo
const PHOTO_MAX = 130; // the lifted photo is shown at most this big (px), so the ring always has room

export function QuickMenu({ menu, onClose, onSelect, onEdit, onMove, canEdit, removeAction }) {
  const { favPhotoIds, actions } = useLibrary();
  const me = useSession();
  const ref = useRef(null);
  const [spots, setSpots] = useState(null);
  const p = menu.photo;
  const custom = !!p.custom; // a person / circle bubble: { custom: true, preview, items, round, label }
  const mine = canEdit ? canEdit(p) : (me?.role === 'admin' || ownerOf(p) === me?.id);
  const fav = !custom && favPhotoIds.has(p.id);

  const items = custom ? p.items : [
    { key: 'fav', label: fav ? 'Unfavourite' : 'Favourite', icon: 'heart', cls: fav ? 'is-fav' : '', run: () => actions.toggleFavPhoto(p.id) },
    onSelect && mine && { key: 'select', label: 'Select', icon: 'check', run: () => onSelect(p) },
    onEdit && mine && { key: 'edit', label: 'Date / circles', icon: 'calendar', run: () => onEdit(p) },
    onMove && mine && { key: 'move', label: 'Move', icon: 'folder', run: () => onMove(p) },
    removeAction && removeAction.can(p) && { key: 'rm', label: removeAction.label, icon: 'close', run: () => removeAction.run(p) },
    { key: 'dl', label: 'Download', icon: 'download', run: () => downloadPhotos([p]) },
    mine && { key: 'del', label: 'Delete', icon: 'trash', cls: 'qm-danger', run: async () => { if (await confirmDeletePhotos(1)) actions.deletePhotos([p.id]); } },
  ].filter(Boolean);
  const n = items.length;

  // One full ring: the buttons sit on a circle around the lifted photo, evenly spaced (360° / count) starting at the top,
  // so 4, 5, 6 or 7 actions always look the same. The ring grows just enough to clear the photo and to keep neighbours apart,
  // and the whole thing slides inside the screen if the photo was near an edge.
  useLayoutEffect(() => {
    const vw = window.innerWidth, vh = window.innerHeight;
    const r = menu.rect;
    const k = Math.min(1, PHOTO_MAX / Math.max(r.width, r.height, 1));
    const dw = r.width * k, dh = r.height * k;
    const apart = n > 1 ? (BTN + GAP) / (2 * Math.sin(Math.PI / n)) : 0; // radius at which neighbours just don't touch
    // the smallest radius at which every button clears the photo by EDGE px (measured to the photo's real edge, so the ring hugs it)
    const hw = dw / 2, hh = dh / 2;
    const fits = (rad) => items.every((_, i) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
      return Math.hypot(Math.max(Math.abs(rad * Math.cos(a)) - hw, 0), Math.max(Math.abs(rad * Math.sin(a)) - hh, 0)) >= BTN / 2 + EDGE;
    });
    let clear = Math.max(hw, hh);
    while (clear < 400 && !fits(clear)) clear += 1;
    const pad = BTN / 2 + 8;
    const top = pad + 34, bottom = pad + 14; // room for the status bar and the gesture bar
    const maxR = Math.max(40, Math.min((vw - 2 * pad) / 2, (vh - top - bottom) / 2));
    const R = Math.min(Math.max(apart, clear), maxR);
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    const cx = clamp(r.left + r.width / 2, pad + R, vw - pad - R);
    const cy = clamp(r.top + r.height / 2, top + R, vh - bottom - R);
    const pts = items.map((_, i) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / n; // first action at the top, then clockwise
      return { x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) };
    });
    setSpots({ pts, cx, cy, dw, dh });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menu.rect, n]);

  // tap anywhere else (or resize) closes it; that tap does nothing else
  useEffect(() => {
    const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
    const onDown = (e) => {
      if (e.target.closest?.('.qm-btn')) return;
      onClose();
      document.addEventListener('click', swallow, true);
      setTimeout(() => document.removeEventListener('click', swallow, true), 450);
    };
    const gone = () => onClose();
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('touchstart', onDown, true);
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', gone);
    return () => {
      document.removeEventListener('touchstart', onDown, true);
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', gone);
    };
  }, [onClose]);

  const act = (fn) => () => { onClose(); fn(); };
  const r = menu.rect;
  const hot = items.find((it) => it.key === menu.hot);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div ref={ref} className="qm-layer" role="menu" aria-label={custom ? (p.label || 'Actions') : 'Photo actions'} onContextMenu={(e) => e.preventDefault()}>
      <div className="qm-dim" />
      <div className={`qm-photo ${custom && p.round ? 'qm-round' : ''}`} style={spots ? { left: spots.cx - spots.dw / 2, top: spots.cy - spots.dh / 2, width: spots.dw, height: spots.dh } : { left: r.left, top: r.top, width: r.width, height: r.height }}>
        {custom ? p.preview : <PhotoImg photo={p} badge="none" />}
      </div>
      {spots && items.map((it, i) => (
        <button key={it.key} type="button" role="menuitem" data-qm={it.key} aria-label={it.label}
          className={`qm-btn ${it.cls || ''} ${menu.hot === it.key ? 'is-hot' : ''}`}
          style={{ left: spots.pts[i].x - BTN / 2, top: spots.pts[i].y - BTN / 2, width: BTN, height: BTN, animationDelay: `${i * 22}ms` }}
          onClick={act(it.run)}>
          <Icon name={it.icon} size={18} strokeWidth={2.2} className={it.key === 'fav' && fav ? 'is-filled' : ''} />
        </button>
      ))}
      {spots && hot && (() => {
        const i = items.indexOf(hot);
        const q = spots.pts[i];
        const below = q.y < 110;
        const lx = Math.max(56, Math.min(q.x, window.innerWidth - 56));
        return <span className={`qm-label ${below ? 'below' : ''}`} style={{ left: lx, top: below ? q.y + BTN / 2 + 8 : q.y - BTN / 2 - 8 }}>{hot.label}</span>;
      })()}
    </div>,
    document.body,
  );
}