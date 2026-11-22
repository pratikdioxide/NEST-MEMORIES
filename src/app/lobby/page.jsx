'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Icon from '@/components/Icon';
import PhotoImg from '@/components/PhotoImg';
import { NestIllustration } from '@/components/Illustrations';
import { useLibrary } from '@/lib/store';
import { useUI } from '@/lib/ui';
import { fmtDate, plural } from '@/lib/utils';

export default function LobbyPage() {
  const { lobby, sorted, actions, ready } = useLibrary();
  const { openViewer, openUpload } = useUI();
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState(new Set());
  const [target, setTarget] = useState('');
  const [dense, setDense] = useState(true);
  const [justAdded, setJustAdded] = useState(false);
  const [quickTarget, setQuickTarget] = useState('');
  const mounted = useRef(false);

  // Freshly uploaded photos land at the top of the lobby — surface a quick-action bar for them.
  useEffect(() => {
    if (!ready) return;
    if (!mounted.current) { mounted.current = true; return; }
    setJustAdded(true);
    const t = setTimeout(() => setJustAdded(false), 9000);
    return () => clearTimeout(t);
  }, [lobby.length, ready]);

  const ids = useMemo(() => lobby.map((p) => p.id), [lobby]);
  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const stop = () => { setSelecting(false); setSel(new Set()); };
  const move = (albumId) => { if (!albumId || !sel.size) return; actions.movePhotos([...sel], albumId); stop(); setTarget(''); };
  const del = () => { if (sel.size && window.confirm(`Delete ${plural(sel.size, 'photo')}?`)) { actions.deletePhotos([...sel]); stop(); } };

  const fresh = justAdded ? lobby.slice(0, 6) : [];

  return (
    <div className="lobby">
      <header className="lobby-head">
        <div>
          <p className="eyebrow">Waiting room</p>
          <h1>Lobby</h1>
          <p>Photos that don’t belong to an event yet. They wait here until you give them a home.</p>
          <div className="lobby-actions">
            <button type="button" className="btn btn-primary" onClick={() => openUpload({ dest: 'lobby' })}><Icon name="plus" size={17} strokeWidth={2.3} />Add to lobby</button>
            <button type="button" className={`btn ${selecting ? 'btn-sun' : 'btn-ghost'}`} disabled={!lobby.length} onClick={() => (selecting ? stop() : setSelecting(true))}>
              <Icon name={selecting ? 'close' : 'check'} size={17} strokeWidth={2.3} />{selecting ? 'Done selecting' : 'Select'}
            </button>
          </div>
        </div>
      </header>

      {fresh.length > 0 && (
        <div className="justbar" role="status">
          <span className="justbar-label">Just added</span>
          <div className="justbar-thumbs">
            {fresh.map((p) => <span key={p.id} className="justbar-thumb"><PhotoImg photo={p} /></span>)}
          </div>
          <div className="justbar-actions">
            <select className="field justbar-select" value={quickTarget} onChange={(e) => setQuickTarget(e.target.value)} aria-label="Move just-added photos to an event">
              <option value="">File into…</option>
              {sorted.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
            </select>
            <button type="button" className="btn btn-primary btn-sm" disabled={!quickTarget} onClick={() => { actions.movePhotos(fresh.map((p) => p.id), quickTarget); setQuickTarget(''); setJustAdded(false); }}>
              <Icon name="folder" size={15} />Move
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => openUpload({ dest: 'lobby' })}><Icon name="plus" size={15} />More</button>
            <Link href="/events" className="btn btn-quiet btn-sm">Events<Icon name="arrow" size={15} strokeWidth={2.2} /></Link>
          </div>
        </div>
      )}

      {lobby.length === 0 ? (
        <div className="empty-inline"><NestIllustration className="empty-art sm" /><p>The lobby is empty. Everything has a home.</p></div>
      ) : (
        <>
          <div className="lobby-toolbar">
            <h2>{plural(lobby.length, 'photo')} waiting<small>Newest arrived {fmtDate(lobby[0].takenAt)}</small></h2>
            <div className="seg" role="radiogroup" aria-label="Grid density">
              <button type="button" role="radio" aria-checked={dense} className={dense ? 'on' : ''} onClick={() => setDense(true)}>Small</button>
              <button type="button" role="radio" aria-checked={!dense} className={!dense ? 'on' : ''} onClick={() => setDense(false)}>Large</button>
            </div>
          </div>
          <div className={dense ? 'lobby-grid' : 'lobby-grid large'}>
            {lobby.map((p, i) => {
              const on = sel.has(p.id);
              return (
                <button key={p.id} type="button" className={`lobby-tile ${on ? 'is-selected' : ''}`}
                  onClick={() => (selecting ? toggle(p.id) : openViewer(ids, i, { title: 'Lobby' }))}
                  aria-pressed={selecting ? on : undefined}
                  aria-label={selecting ? `Select photo ${i + 1}` : `Open photo ${i + 1}`}>
                  <PhotoImg photo={p} />
                  <span className="lobby-tile-date">{fmtDate(p.takenAt, false)}</span>
                  {selecting && <span className="tile-check">{on && <Icon name="check" size={16} strokeWidth={3.2} />}</span>}
                </button>
              );
            })}
          </div>
        </>
      )}

      {selecting && (
        <div className="selbar" role="region" aria-label="Selection actions">
          <span className="selbar-count">{sel.size} selected</span>
          <select className="field" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Move to">
            <option value="">Move to…</option>
            {sorted.map((a) => <option key={a.id} value={a.id}>{a.title} · {fmtDate(a.date)}</option>)}
          </select>
          <button type="button" className="btn btn-primary btn-sm" disabled={!target || !sel.size} onClick={() => move(target)}><Icon name="folder" size={15} />Move</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!sel.size} onClick={del}><Icon name="trash" size={15} />Delete</button>
        </div>
      )}
    </div>
  );
}
