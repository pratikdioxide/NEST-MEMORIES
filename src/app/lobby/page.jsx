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
import { useSession } from '../../core/session';
import { useProfiles } from '../../core/profiles';
import { USER_LIST, ownerOf } from '../../core/users';
import { fmtDate, plural } from '../../core/utils';

export default function LobbyPage() {
  const { lobby, actions, ready, refresh } = useLibrary();
  const me = useSession();
  const { get } = useProfiles();
  const admin = me?.role === 'admin';
  // The admin can share items with the other person; they only see what is shared with them (or what they added).
  const other = USER_LIST.find((u) => u.role !== 'admin') || null;
  const otherName = other ? get(other.id)?.name || other.name : '';
  const editable = (p) => admin || ownerOf(p) === me?.id; // shared-with-you items are view-only
  const { openViewer, openUpload } = useUI();
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState(new Set());
  const [mover, setMover] = useState(null); // array of photo ids being filed
  const [justAdded, setJustAdded] = useState(false);
  const mounted = useRef(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState('');

  // Freshly uploaded photos land at the top of the lobby — surface a quick-action bar for them.
  useEffect(() => {
    if (!ready) return;
    if (!mounted.current) { mounted.current = true; return; }
    setJustAdded(true);
    const t = setTimeout(() => setJustAdded(false), 9000);
    return () => clearTimeout(t);
  }, [lobby.length, ready]);

  // Pull in anything posted straight into the Telegram channel, then reload the library.
  const syncTelegram = async () => {
    if (syncing) return;
    setSyncing(true); setSyncMsg('');
    try {
      const res = await fetch('/api/sync', { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Could not check Telegram.');
      await refresh();
      setSyncMsg(d.added ? `${plural(d.added, 'new item')} from Telegram` : 'Nothing new in Telegram');
    } catch (e) { setSyncMsg(e.message || 'Could not check Telegram.'); }
    setSyncing(false);
    setTimeout(() => setSyncMsg(''), 6000);
  };

  const ids = useMemo(() => lobby.map((p) => p.id), [lobby]);
  const selectable = useMemo(() => lobby.filter(editable), [lobby, admin, me?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const allOn = selectable.length > 0 && sel.size === selectable.length;
  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleAll = () => setSel(allOn ? new Set() : new Set(selectable.map((p) => p.id)));
  const isShared = (p) => Boolean(other && (p.sharedWith || []).includes(other.id));
  const shareSel = (on) => { if (other && sel.size) { actions.sharePhotos([...sel], other.id, on); setSyncMsg(on ? `Shared ${plural(sel.size, 'item')} with ${otherName}` : `Stopped sharing ${plural(sel.size, 'item')}`); setTimeout(() => setSyncMsg(''), 5000); stop(); } };
  const shareOne = (p) => actions.sharePhotos([p.id], other.id, !isShared(p));
  const stop = () => { setSelecting(false); setSel(new Set()); };
  const del = () => { if (sel.size && window.confirm(`Delete ${plural(sel.size, 'photo')}?`)) { actions.deletePhotos([...sel]); stop(); } };

  const fresh = justAdded ? selectable.slice(0, 6) : [];

  return (
    <div className="lobby">
      <header className="lobby-head">
        <div>
          <p className="eyebrow">Waiting room</p>
          <h1>Lobby</h1>
          <p>{admin ? 'Photos and videos that don’t belong to an event yet, including anything you post straight into the Telegram channel. Only you see those until you share them.' : 'Photos that don’t belong to an event yet. They wait here until you give them a home.'}</p>
          <div className="lobby-actions">
            <button type="button" className="btn btn-primary" onClick={() => openUpload({ dest: 'lobby' })}><Icon name="plus" size={17} strokeWidth={2.3} />Add to lobby</button>
            <button type="button" className={`btn ${selecting ? 'btn-sun' : 'btn-ghost'}`} disabled={!selectable.length} onClick={() => (selecting ? stop() : setSelecting(true))}>
              <Icon name={selecting ? 'close' : 'check'} size={17} strokeWidth={2.3} />{selecting ? 'Done selecting' : 'Select'}
            </button>
            {admin && (
              <button type="button" className="btn btn-ghost" onClick={syncTelegram} disabled={syncing} aria-live="polite">
                <Icon name="refresh" size={17} strokeWidth={2.3} />{syncing ? 'Checking…' : 'Check Telegram'}
              </button>
            )}
            {selecting && (
              <button type="button" className="btn btn-ghost" onClick={toggleAll}>
                <Icon name="check" size={17} strokeWidth={2.3} />{allOn ? 'Clear selection' : 'Select all'}
              </button>
            )}
          </div>
          {syncMsg && <p className="lobby-sync" role="status">{syncMsg}</p>}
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
            <h2>{plural(lobby.length, 'item')} waiting<small>Newest arrived {fmtDate(lobby[0].takenAt)}</small></h2>
          </div>
          <div className="lobby-grid">
            {lobby.map((p, i) => {
              const on = sel.has(p.id);
              return (
                <div key={p.id} className={`lobby-tile ${on ? 'is-selected' : ''}`}>
                  <button type="button" className="lobby-hit"
                    onClick={() => (selecting ? (editable(p) && toggle(p.id)) : openViewer(ids, i, { title: 'Lobby' }))}
                    aria-pressed={selecting ? on : undefined}
                    aria-label={selecting ? `Select photo ${i + 1}` : `Open photo ${i + 1}`}>
                    <PhotoImg photo={p} />
                    <span className="lobby-tile-date">{fmtDate(p.takenAt, false)}</span>
                    {selecting && editable(p) && <span className="tile-check">{on && <Icon name="check" size={16} strokeWidth={3.2} />}</span>}
                  </button>
                  <OwnerBadge item={p} compact className="lobby-owner" />
                  {admin && isShared(p) && <span className="lobby-chip" title={`Shared with ${otherName}`}><Icon name="share" size={11} strokeWidth={2.6} />Shared</span>}
                  {!admin && !editable(p) && <span className="lobby-chip" title="Shared with you"><Icon name="share" size={11} strokeWidth={2.6} />Shared with you</span>}
                  {!selecting && admin && other && (
                    <button type="button" className={`lobby-add share ${isShared(p) ? 'on' : ''}`} onClick={() => shareOne(p)} aria-label={isShared(p) ? `Stop sharing photo ${i + 1} with ${otherName}` : `Share photo ${i + 1} with ${otherName}`} title={isShared(p) ? `Shared with ${otherName} (click to stop)` : `Share with ${otherName}`}>
                      <Icon name="share" size={15} />
                    </button>
                  )}
                  {!selecting && editable(p) && (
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
          {admin && other && (
            <>
              <button type="button" className="btn btn-ghost btn-sm" disabled={!sel.size} onClick={() => shareSel(true)}><Icon name="share" size={15} />Share with {otherName}</button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={!sel.size} onClick={() => shareSel(false)}>Unshare</button>
            </>
          )}
          <button type="button" className="btn btn-ghost btn-sm" disabled={!sel.size} onClick={del}><Icon name="trash" size={15} />Delete</button>
        </div>
      )}

      {mover && (
        <MoveDialog ids={mover} onClose={() => setMover(null)} onDone={() => { stop(); setJustAdded(false); }} />
      )}
    </div>
  );
}
