'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import Icon from '../../components/Icon';
import PhotoImg from '../../components/PhotoImg';
import MoveDialog from '../../components/MoveDialog';
import { NestIllustration } from '../../components/Illustrations';
import { OwnerBadge } from '../../components/UserCircle';
import { useLibrary } from '../../core/store';
import { useUI } from '../../core/ui';
import { fmtDate, plural } from '../../core/utils';

export default function LobbyPage() {
  const { lobby, actions, ready } = useLibrary();
  const { openViewer, openUpload } = useUI();
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState(new Set());
  const [mover, setMover] = useState(null); // array of photo ids being filed
  const [justAdded, setJustAdded] = useState(false);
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
  const allOn = lobby.length > 0 && sel.size === lobby.length;
  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleAll = () => setSel(allOn ? new Set() : new Set(ids));
  const stop = () => { setSelecting(false); setSel(new Set()); };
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
            {selecting && (
              <button type="button" className="btn btn-ghost" onClick={toggleAll}>
                <Icon name="check" size={17} strokeWidth={2.3} />{allOn ? 'Clear selection' : 'Select all'}
              </button>
            )}
          </div>
        </div>
      </header>

      {fresh.length > 0 && !selecting && (
        <div className="justbar" role="status">
          <span className="justbar-label">Just added</span>
          <div className="justbar-thumbs">
            {fresh.map((p) => <span key={p.id} className="justbar-thumb"><PhotoImg photo={p} /></span>)}
          </div>
          <div className="justbar-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setMover(fresh.map((p) => p.id))}>
              <Icon name="folder" size={15} />File these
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
          </div>
          <div className="lobby-grid">
            {lobby.map((p, i) => {
              const on = sel.has(p.id);
              return (
                <div key={p.id} className={`lobby-tile ${on ? 'is-selected' : ''}`}>
                  <button type="button" className="lobby-hit"
                    onClick={() => (selecting ? toggle(p.id) : openViewer(ids, i, { title: 'Lobby' }))}
                    aria-pressed={selecting ? on : undefined}
                    aria-label={selecting ? `Select photo ${i + 1}` : `Open photo ${i + 1}`}>
                    <PhotoImg photo={p} />
                    <span className="lobby-tile-date">{fmtDate(p.takenAt, false)}</span>
                    {selecting && <span className="tile-check">{on && <Icon name="check" size={16} strokeWidth={3.2} />}</span>}
                  </button>
                  <OwnerBadge item={p} compact className="lobby-owner" />
                  {!selecting && (
                    <button type="button" className="lobby-add" onClick={() => setMover([p.id])} aria-label={`Add photo ${i + 1} to an event or random day`} title="Add to an event or random day">
                      <Icon name="folder" size={15} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {selecting && (
        <div className="selbar" role="region" aria-label="Selection actions">
          <span className="selbar-count">{sel.size} selected</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={toggleAll}>{allOn ? 'Clear' : 'Select all'}</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={!sel.size} onClick={() => setMover([...sel])}><Icon name="folder" size={15} />Add to…</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!sel.size} onClick={del}><Icon name="trash" size={15} />Delete</button>
        </div>
      )}

      {mover && (
        <MoveDialog ids={mover} onClose={() => setMover(null)} onDone={() => { stop(); setJustAdded(false); }} />
      )}
    </div>
  );
}
