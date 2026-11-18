'use client';
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Pencil, Trash2, X } from 'lucide-react';
import { fullUrl, thumbUrl, type MediaItem } from '@/lib/media';
import { fmtDate, fmtSize } from '@/lib/format';

type Props = {
  items: MediaItem[];
  index: number;
  admin: boolean;
  onIndex: (i: number) => void;
  onClose: () => void;
  onChanged?: (item: MediaItem) => void;
  onDeleted?: (id: number) => void;
};

const TELEGRAM_CAP = 20 * 1024 * 1024;

export default function Viewer({ items, index, admin, onIndex, onClose, onChanged, onDeleted }: Props) {
  const item = items[index];
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [caption, setCaption] = useState('');
  const [date, setDate] = useState('');
  const [msg, setMsg] = useState('');
  const touch = useRef<number | null>(null);

  const go = (d: number) => {
    const n = index + d;
    if (n >= 0 && n < items.length) onIndex(n);
  };

  useEffect(() => { setLoaded(false); setEditing(false); setMsg(''); }, [item?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editing) return;
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  });

  // preload the neighbours so swiping feels instant
  useEffect(() => {
    [items[index + 1], items[index - 1]].forEach((n) => {
      if (n && n.kind === 'photo') new Image().src = fullUrl(n.id);
    });
  }, [index, items]);

  if (!item) return null;
  const tooBig = !!item.size && item.size > TELEGRAM_CAP;

  async function save() {
    setMsg('');
    const body: Record<string, unknown> = { ids: [item.id], caption: caption.trim() || null };
    if (date && date !== item.takenAt.slice(0, 10)) body.takenAt = `${date}T12:00:00.000Z`;
    const res = await fetch('/api/media', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) return setMsg((await res.json().catch(() => ({}))).error || 'Could not save.');
    onChanged?.({ ...item, caption: caption.trim() || null, takenAt: body.takenAt ? String(body.takenAt) : item.takenAt });
    setEditing(false);
  }
  async function remove() {
    if (!confirm('Delete this from Nest and from the Telegram channel? This cannot be undone.')) return;
    const res = await fetch('/api/media', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: [item.id] }) });
    if (!res.ok) return setMsg((await res.json().catch(() => ({}))).error || 'Could not delete.');
    onDeleted?.(item.id);
  }

  return (
    <div className="viewer" role="dialog" aria-modal="true" aria-label="Photo viewer">
      <div className="v-top">
        <button className="v-ic" onClick={onClose} aria-label="Close"><X size={20} /></button>
        <span style={{ fontSize: 14 }}>{index + 1} / {items.length}</span>
        <div className="row">
          <a className="v-ic" href={`${fullUrl(item.id)}&download=1`} aria-label="Download original" title="Download original"><Download size={19} /></a>
          {admin && <button className="v-ic" aria-label="Edit" title="Edit caption or date" onClick={() => { setCaption(item.caption || ''); setDate(item.takenAt.slice(0, 10)); setEditing((v) => !v); }}><Pencil size={18} /></button>}
          {admin && <button className="v-ic" aria-label="Delete" title="Delete" onClick={remove}><Trash2 size={18} /></button>}
        </div>
      </div>

      <div className="v-stage"
        onTouchStart={(e) => { touch.current = e.touches[0].clientX; }}
        onTouchEnd={(e) => {
          if (touch.current == null) return;
          const dx = e.changedTouches[0].clientX - touch.current;
          touch.current = null;
          if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1);
        }}>
        {index > 0 && <button className="v-arrow l" onClick={() => go(-1)} aria-label="Previous"><ChevronLeft size={24} /></button>}
        {tooBig ? (
          <div className="v-note">This file is over 20 MB, so Telegram cannot send it back to the site.<br />Open it in your Telegram channel.</div>
        ) : item.kind === 'video' ? (
          <video key={item.id} src={fullUrl(item.id)} poster={thumbUrl(item.id)} controls playsInline preload="metadata" />
        ) : (
          <>
            {!loaded && <img src={thumbUrl(item.id)} alt="" style={{ position: 'absolute', filter: 'blur(2px)', opacity: 0.7 }} />}
            <img key={item.id} src={fullUrl(item.id)} alt={item.caption || 'Memory'} onLoad={() => setLoaded(true)} style={{ position: 'relative', opacity: loaded ? 1 : 0, transition: 'opacity .2s' }} />
          </>
        )}
        {index < items.length - 1 && <button className="v-arrow r" onClick={() => go(1)} aria-label="Next"><ChevronRight size={24} /></button>}
      </div>

      <div className="v-bot">
        {editing ? (
          <div className="row" style={{ width: '100%' }}>
            <input className="field" style={{ flex: 1, minWidth: 180, color: '#243B5A' }} value={caption} maxLength={1000} placeholder="Caption" onChange={(e) => setCaption(e.target.value)} />
            <input className="field" type="date" style={{ width: 160, color: '#243B5A' }} value={date} onChange={(e) => setDate(e.target.value)} />
            <button className="btn" onClick={save}>Save</button>
            {msg && <span className="err">{msg}</span>}
          </div>
        ) : (
          <>
            <div>
              <div className="cap">{item.caption || ' '}</div>
              <div style={{ color: '#b9cde8', fontSize: 13 }}>{fmtDate(item.takenAt)}{item.size ? ` · ${fmtSize(item.size)}` : ''}</div>
            </div>
            {msg && <span className="err">{msg}</span>}
          </>
        )}
      </div>
    </div>
  );
}
