'use client';
import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';

/* A small, themed dropdown (replaces rows of pills). options: [{ value, label, hint? }] */
export default function Dropdown({ value, onChange, options, label, icon, align = 'left', className = '' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  const cur = options.find((o) => o.value === value) || options[0];

  return (
    <div className={`dd ${className}`} ref={ref}>
      <button type="button" className={`dd-btn ${open ? 'open' : ''}`} aria-haspopup="listbox" aria-expanded={open} aria-label={label} onClick={() => setOpen((o) => !o)}>
        {cur?.leading ? cur.leading : icon && <Icon name={icon} size={16} />}
        <strong>{cur?.label}</strong>
        <Icon name="down" size={15} strokeWidth={2.4} className="dd-chev" />
      </button>
      {open && (
        <ul className={`dd-menu ${align === 'right' ? 'right' : ''}`} role="listbox" aria-label={label}>
          {options.map((o) => (
            <li key={String(o.value)} role="presentation">
              <button type="button" role="option" aria-selected={o.value === value} className={`dd-opt ${o.leading ? 'has-lead' : ''} ${o.value === value ? 'on' : ''}`}
                onClick={() => { onChange(o.value); setOpen(false); }}>
                {o.leading}
                <span className="dd-lbl">{o.label}</span>
                {o.hint != null && <small>{o.hint}</small>}
                {o.value === value && <Icon name="check" size={15} strokeWidth={2.6} />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}