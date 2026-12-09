'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';

/* Small "i" button: opens a dropdown note on hover (PC) or tap (phone & PC).
   Smart placement keeps the popover inside the viewport (shifts sideways near edges and opens above if there is no room below).
   Stays open when tapped/clicked; closes on a second tap, outside tap, Esc or scroll. */
export default function InfoTip({ label = 'More info', children }) {
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState(null);
  const ref = useRef(null);
  const btn = useRef(null);
  const pop = useRef(null);
  const open = hover || pinned;

  useLayoutEffect(() => {
    if (!open || !btn.current) { setPos(null); return; }
    const r = btn.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const m = 12;
    const w = Math.min(300, vw - m * 2);
    const left = Math.max(m, Math.min(r.left + r.width / 2 - w / 2, vw - w - m));
    const h = pop.current ? pop.current.offsetHeight : 150;
    const below = vh - r.bottom - 8 - m;
    const up = below < h && r.top - 8 - m > below;
    setPos({
      left,
      width: w,
      ...(up ? { bottom: vh - r.top + 8 } : { top: r.bottom + 8 }),
      arrow: Math.max(14, Math.min(w - 14, r.left + r.width / 2 - left)),
      up,
    });
  }, [open, children]);

  useEffect(() => {
    if (!open) return undefined;
    const close = () => { setPinned(false); setHover(false); };
    window.addEventListener('scroll', close, { capture: true, passive: true });
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, { capture: true });
      window.removeEventListener('resize', close);
    };
  }, [open]);

  useEffect(() => {
    if (!pinned) return undefined;
    const onDown = (e) => { if (!ref.current?.contains(e.target)) { setPinned(false); setHover(false); } };
    const onKey = (e) => { if (e.key === 'Escape') { setPinned(false); setHover(false); } };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pinned]);

  const onEnter = (e) => {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    setHover(true);
  };
  const onLeave = (e) => {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    setHover(false);
  };
  const onToggle = () => {
    if (pinned) {
      setPinned(false);
      setHover(false);
    } else {
      setPinned(true);
    }
  };

  return (
    <span className="pc-info" ref={ref} onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <button
        ref={btn}
        type="button"
        className={`pc-info-btn ${open ? 'on' : ''}`}
        aria-label={label}
        aria-expanded={open}
        onClick={onToggle}
      >
        <Icon name="info" size={17} />
      </button>
      {open && typeof document !== 'undefined' && createPortal(
        <span
          ref={pop}
          className={`pc-info-pop ${pos?.up ? 'up' : ''}`}
          role="note"
          style={pos ? { left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, '--ar': `${pos.arrow}px` } : { visibility: 'hidden' }}
        >
          {children}
        </span>,
        document.body,
      )}
    </span>
  );
}
