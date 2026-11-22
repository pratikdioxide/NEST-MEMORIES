'use client';
import { useState } from 'react';
import Icon from '@/components/Icon';
import PhotoGrid from '@/components/PhotoGrid';
import { NestIllustration } from '@/components/Illustrations';
import { useLibrary } from '@/lib/store';
import { useUI } from '@/lib/ui';
import { fmtDate, plural } from '@/lib/utils';

export default function LobbyPage() {
  const { lobby, sorted, actions } = useLibrary();
  const { openViewer, openUpload } = useUI();
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState(new Set());
  const [target, setTarget] = useState('');

  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const stop = () => { setSelecting(false); setSel(new Set()); };
  const move = () => { if (!target || !sel.size) return; actions.movePhotos([...sel], target); stop(); setTarget(''); };
  const del = () => { if (sel.size && window.confirm(`Delete ${plural(sel.size, 'photo')}?`)) { actions.deletePhotos([...sel]); stop(); } };
  const ids = lobby.map((p) => p.id);

  return (
    <div className="lobby">
      <header className="lobby-head">
        <div>
          <h1>Lobby</h1>
          <p>Photos that don’t belong to an event yet. They wait here until you give them a home.</p>
          <div className="lobby-actions">
            <button type="button" className="btn btn-orange" onClick={() => openUpload({ dest: 'lobby' })}><Icon name="plus" size={18} strokeWidth={2.6} />Add to lobby</button>
            <button type="button" className={`btn ${selecting ? 'btn-sun' : 'btn-ghost'}`} disabled={!lobby.length} onClick={() => (selecting ? stop() : setSelecting(true))}>
              <Icon name={selecting ? 'close' : 'check'} size={18} strokeWidth={2.6} />{selecting ? 'Done selecting' : 'Select'}
            </button>
          </div>
        </div>
        <NestIllustration className="lobby-art" />
      </header>

      {lobby.length === 0 ? (
        <div className="empty-inline"><NestIllustration className="empty-art sm" /><p>The lobby is empty. Everything has a home.</p></div>
      ) : (
        <>
          <p className="count-line">{plural(lobby.length, 'photo')}, newest first. The latest arrived {fmtDate(lobby[0].takenAt)}.</p>
          <PhotoGrid photos={lobby} selecting={selecting} selected={sel} onToggle={toggle} onOpen={(i) => openViewer(ids, i, { title: 'Lobby' })} />
        </>
      )}

      {selecting && (
        <div className="selbar" role="region" aria-label="Selection actions">
          <span className="selbar-count">{sel.size} selected</span>
          <select className="field" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Move to">
            <option value="">Move to…</option>
            {sorted.map((a) => <option key={a.id} value={a.id}>{a.title} · {fmtDate(a.date)}</option>)}
          </select>
          <button type="button" className="btn btn-sky btn-sm" disabled={!target || !sel.size} onClick={move}><Icon name="folder" size={16} />Move</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!sel.size} onClick={del}><Icon name="trash" size={16} />Delete</button>
        </div>
      )}
    </div>
  );
}
