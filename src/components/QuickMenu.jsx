'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import { downloadPhotos } from '../core/download';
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

  const bind = useCallback((photo, { disabled = false } = {}) => ({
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
        setMenu({ photo, rect: el.getBoundingClientRect(), x: o.x, y: o.y, hot: null });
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
    onContextMenu: (e) => { if (!disabled) e.preventDefault(); }, // no browser "save image" sheet on a hold
    onClickCapture: (e) => { if (fired.current) { e.preventDefault(); e.stopPropagation(); fired.current = false; } }, // the lift of the finger must not open the photo
  }), []);
  useEffect(() => cancel, []);
  return { menu, close, bind };
}

const R = 86; // distance of the buttons from the finger
const STEP = 40; // degrees between neighbouring buttons
const BTN = 50; // button size

export function QuickMenu({ menu, onClose, onSelect, onEdit, onMove, canEdit }) {
  const { favPhotoIds, actions } = useLibrary();
  const me = useSession();
  const ref = useRef(null);
  const [spots, setSpots] = useState(null);
  const p = menu.photo;
  const mine = canEdit ? canEdit(p) : (me?.role === 'admin' || ownerOf(p) === me?.id);
  const fav = favPhotoIds.has(p.id);

  const items = [
    { key: 'fav', label: fav ? 'Unfavourite' : 'Favourite', icon: 'heart', cls: fav ? 'is-fav' : '', run: () => actions.toggleFavPhoto(p.id) },
    onSelect && mine && { key: 'select', label: 'Select', icon: 'check', run: () => onSelect(p) },
    onEdit && mine && { key: 'edit', label: 'Date / circles', icon: 'calendar', run: () => onEdit(p) },
    onMove && mine && { key: 'move', label: 'Move', icon: 'folder', run: () => onMove(p) },
    { key: 'dl', label: 'Download', icon: 'download', run: () => downloadPhotos([p]) },
    mine && { key: 'del', label: 'Delete', icon: 'trash', cls: 'qm-danger', run: () => { if (window.confirm('Delete this photo?')) actions.deletePhotos([p.id]); } },
  ].filter(Boolean);
  const n = items.length;

  // fan the buttons in an arc around the finger: above it when there is room, else below; always fully on screen
  useLayoutEffect(() => {
    const vw = window.innerWidth, vh = window.innerHeight;
    const r = menu.rect;
    const cx = Math.max(r.left + 12, Math.min(menu.x, r.right - 12));
    const cy = Math.max(r.top + 12, Math.min(menu.y, r.bottom - 12));
    const up = cy - R - BTN / 2 - 60 > 0;
    const total = STEP * (n - 1);
    const pts = items.map((it, i) => {
      const a = ((up ? -90 : 90) + (up ? -total / 2 + STEP * i : total / 2 - STEP * i)) * Math.PI / 180;
      return { x: cx + R * Math.cos(a), y: cy + R * Math.sin(a) };
    });
    const m = BTN / 2 + 10;
    const minX = Math.min(...pts.map((q) => q.x)), maxX = Math.max(...pts.map((q) => q.x));
    let dx = 0;
    if (minX < m) dx = m - minX; else if (maxX > vw - m) dx = vw - m - maxX;
    const minY = Math.min(...pts.map((q) => q.y)), maxY = Math.max(...pts.map((q) => q.y));
    let dy = 0;
    if (minY < m + 30) dy = m + 30 - minY; else if (maxY > vh - m - 20) dy = vh - m - 20 - maxY;
    setSpots({ pts: pts.map((q) => ({ x: q.x + dx, y: q.y + dy })), cx, cy });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menu.rect, menu.x, menu.y, n]);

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
    document.addEventListener('touchstart', onDown, true);
    document.addEventListener('mousedown', onDown, true);
    window.addEventListener('resize', gone);
    return () => {
      document.removeEventListener('touchstart', onDown, true);
      document.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('resize', gone);
    };
  }, [onClose]);

  const act = (fn) => () => { onClose(); fn(); };
  const r = menu.rect;
  const hot = items.find((it) => it.key === menu.hot);
  return (
    <div ref={ref} className="qm-layer" role="menu" aria-label="Photo actions">
      <div className="qm-dim" />
      <div className="qm-photo" style={{ left: r.left, top: r.top, width: r.width, height: r.height }}>
        <PhotoImg photo={p} badge="none" />
      </div>
      {spots && items.map((it, i) => (
        <button key={it.key} type="button" role="menuitem" data-qm={it.key} aria-label={it.label}
          className={`qm-btn ${it.cls || ''} ${menu.hot === it.key ? 'is-hot' : ''}`}
          style={{ left: spots.pts[i].x - BTN / 2, top: spots.pts[i].y - BTN / 2, width: BTN, height: BTN, animationDelay: `${i * 22}ms` }}
          onClick={act(it.run)}>
          <Icon name={it.icon} size={22} strokeWidth={2.2} className={it.key === 'fav' && fav ? 'is-filled' : ''} />
        </button>
      ))}
      {spots && hot && (() => {
        const i = items.indexOf(hot);
        return <span className="qm-label" style={{ left: spots.pts[i].x, top: spots.pts[i].y - BTN / 2 - 8 }}>{hot.label}</span>;
      })()}
    </div>
  );
}