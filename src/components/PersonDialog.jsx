'use client';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import CircleLookDialog from './CircleLookDialog';
import { CircleAvatar } from './CirclePicker';
import { useLibrary } from '../core/store';
import { useFaces } from '../core/faces';
import { useUI } from '../core/ui';
import { cropRect } from '../core/faceMath.mjs';
import { circleVars, isPerson } from '../core/circleColors';
import { plural } from '../core/utils';

/* One face cut out of its photo (the photo's own preview, moved and zoomed with CSS: nothing extra is stored). */
export function FaceCrop({ photo, box, className = '' }) {
  const [dim, setDim] = useState(null);
  if (!photo || !box) return <span className={`fc ${className}`} aria-hidden="true" />;
  const W = dim?.w || photo.w || 1; const H = dim?.h || photo.h || 1;
  const r = cropRect(box, W, H);
  return (
    <span className={`fc ${className}`} aria-hidden="true">
      <img src={photo.thumb || photo.src} alt="" draggable={false} loading="lazy"
        onLoad={(e) => { const { naturalWidth: w, naturalHeight: h } = e.currentTarget; if (w && h && (w !== W || h !== H)) setDim({ w, h }); }}
        style={{ width: `${(W / r.side) * 100}%`, left: `${(-r.x / r.side) * 100}%`, top: `${(-r.y / r.side) * 100}%` }} />
    </span>
  );
}

/* A person (a group of faces) or a plain circle: its pictures, and everything you can do to fix it.
   `pid`: the person.  `circleId`: a circle with no face group (just shows its pictures).  `onOpen(pid)`: jump to another person. */
export default function PersonDialog({ pid, circleId, onClose, onOpen }) {
  const lib = useLibrary();
  const { photos: all, photoMap, photoCircles, circles } = lib;
  const faces = useFaces();
  const { viewer, openViewer } = useUI();
  const group = pid ? faces.byPerson.get(pid) : null;
  const circle = group ? group.circle : circles.find((c) => c.id === circleId) || null;
  const named = Boolean(circle);
  const actions = faces.actions;

  const [closing, setClosing] = useState(false);
  const [name, setName] = useState(group && !group.circle ? group.name || '' : '');
  const [mode, setMode] = useState(''); // '' | 'merge' | 'cover' | 'look'
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState('');
  const close = () => { if (closing) return; setClosing(true); setTimeout(onClose, 180); };

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !viewer && !mode) close(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }); // eslint-disable-line

  // the person is gone (merged / hidden): close
  useEffect(() => { if (pid && !group && !closing) onClose(); }, [pid, group, closing, onClose]);

  const shown = useMemo(() => {
    let list = [];
    if (circle) list = all.filter((p) => photoCircles.get(p.id)?.has(circle.id));
    else if (group) list = [...group.photoIds].map((id) => photoMap.get(id)).filter(Boolean);
    return list.sort((a, b) => String(b.takenAt).localeCompare(String(a.takenAt)));
  }, [all, photoCircles, photoMap, circle, group]);
  const faceByPhoto = useMemo(() => {
    const m = new Map();
    for (const f of group?.faces || []) m.set(f.p, f);
    return m;
  }, [group]);

  const others = useMemo(() => [...faces.named, ...faces.unnamed].filter((g) => g.id !== pid), [faces.named, faces.unnamed, pid]);
  const linkable = useMemo(() => circles.filter((c) => !(group && group.circle && c.id === group.circle.id)), [circles, group]);

  const saveName = async () => {
    const t = name.trim();
    if (!t || busy || !group) return;
    setBusy(true);
    try {
      const same = circles.find((c) => c.name.trim().toLowerCase() === t.toLowerCase());
      if (same) await actions.linkPerson(group.id, same.id); // that circle already exists: the person joins it
      else await actions.namePerson(group.id, t);
    } finally { setBusy(false); }
  };
  const doMerge = async (target) => { if (!group || busy) return; setBusy(true); try { await actions.mergePeople(group.id, target.id); onOpen?.(target.id); } finally { setBusy(false); setMode(''); } };
  const doLink = async (c) => { if (!group || busy) return; setBusy(true); try { await actions.linkPerson(group.id, c.id); } finally { setBusy(false); } };
  const cover = group?.cover || null;
  const coverPhoto = cover ? photoMap.get(cover.p) : null;

  if (mode === 'look' && circle) return <CircleLookDialog circle={circle} onClose={() => setMode('')} />;

  return createPortal(
    <div className={`modal ${closing ? 'closing' : ''}`} role="dialog" aria-modal="true" aria-labelledby="pd-title">
      <div className="lb-scrim" onClick={close} />
      <div className="modal-card pd-card">
        <div className="modal-head">
          <div className="pd-who">
            {group ? <FaceCrop className="pd-av" photo={coverPhoto} box={cover?.b} /> : circle ? <span className="pd-av pd-av-c" style={circleVars(circle)}>{circle.icon ? <img src={circle.icon} alt="" /> : <i />}</span> : null}
            <div>
              {renaming && named
                ? <input className="field pd-rename" autoFocus value={draft} maxLength={24} onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { actions.renamePerson(group.id, draft); setRenaming(false); } if (e.key === 'Escape') { e.stopPropagation(); setRenaming(false); } }}
                    onBlur={() => setRenaming(false)} aria-label="Name" />
                : <h2 id="pd-title">{named ? circle.name : 'Who is this?'}</h2>}
              <p className="hint">{plural(shown.length, 'photo')}{group && named && group.suggest.length ? ` · ${group.suggest.length} to confirm` : ''}</p>
            </div>
          </div>
          <button type="button" className="icon-btn" onClick={close} aria-label="Close"><Icon name="close" /></button>
        </div>

        <div className="modal-body pd-body">
          {group && !named && (
            <section className="pd-name">
              <label className="lbl">Name this person
                <input className="field" value={name} maxLength={24} placeholder="Type a name…" autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveName()} />
              </label>
              <button type="button" className="btn btn-orange" disabled={!name.trim() || busy} onClick={saveName}>{busy ? 'Saving…' : 'Make a circle'}</button>
              {linkable.length > 0 && (
                <div className="pd-link">
                  <p className="hint">Or this is someone who already has a circle:</p>
                  <div className="pd-chips">
                    {[...linkable.filter(isPerson), ...linkable.filter((c) => !isPerson(c))].map((c) => (
                      <button key={c.id} type="button" className="cf-chip" disabled={busy} onClick={() => doLink(c)}><CircleAvatar c={c} /><span className="cf-nm">{c.name}</span></button>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {group && (
            <div className="pd-tools">
              {named && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setDraft(circle.name); setRenaming(true); }} disabled={circle.builtin}><Icon name="edit" size={15} />Rename</button>}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode(mode === 'cover' ? '' : 'cover')}><Icon name="user" size={15} />Change picture</button>
              {named && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode('look')}><Icon name="sparkle" size={15} />Colour &amp; image</button>}
              {others.length > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode(mode === 'merge' ? '' : 'merge')}><Icon name="layers" size={15} />Same as…</button>}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { actions.hidePerson(group.id, true); close(); }}><Icon name="eyeoff" size={15} />Hide</button>
            </div>
          )}

          {group && mode === 'cover' && (
            <section className="pd-panel">
              <p className="hint">Pick the face to use as the picture{named ? ' of this circle' : ''}.</p>
              <div className="pd-faces">
                {group.faces.slice(0, 60).map((f) => (
                  <button key={f.id} type="button" className={`pd-face ${cover?.id === f.id ? 'on' : ''}`} onClick={() => { actions.setCover(group.id, f.id); setMode(''); }} aria-label="Use this face">
                    <FaceCrop photo={photoMap.get(f.p)} box={f.b} />
                  </button>
                ))}
              </div>
            </section>
          )}

          {group && mode === 'merge' && (
            <section className="pd-panel">
              <p className="hint">{named ? `${circle.name} is the same person as…` : 'This is the same person as…'} Their faces and circles are joined into the one you pick.</p>
              <div className="pd-people">
                {others.map((g) => (
                  <button key={g.id} type="button" className="pd-person" disabled={busy} onClick={() => doMerge(g)}>
                    <FaceCrop photo={photoMap.get(g.cover?.p)} box={g.cover?.b} /><span>{g.named ? g.name : 'Unnamed'}</span><b>{g.count}</b>
                  </button>
                ))}
              </div>
            </section>
          )}

          {group && group.suggest.length > 0 && named && (
            <section className="pd-panel">
              <p className="hint">Is this {circle.name}?</p>
              <div className="pd-sug">
                {group.suggest.slice(0, 12).map((f) => (
                  <div key={f.id} className="pd-sug-i">
                    <FaceCrop photo={photoMap.get(f.p)} box={f.b} />
                    <span><button type="button" className="icon-btn tiny" onClick={() => actions.confirmFaces([f.id])} aria-label="Yes"><Icon name="check" size={14} strokeWidth={2.6} /></button>
                      <button type="button" className="icon-btn tiny" onClick={() => actions.rejectFaces([f.id])} aria-label="No"><Icon name="close" size={14} strokeWidth={2.6} /></button></span>
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className="pd-grid">
            {shown.map((p, i) => {
              const f = faceByPhoto.get(p.id);
              return (
                <div key={p.id} className="pd-tile">
                  <button type="button" className="pd-open" onClick={() => openViewer(shown.map((x) => x.id), i, { title: named ? circle.name : '' })} aria-label="Open">
                    <PhotoImg photo={p} badge="sm" />
                  </button>
                  {f && <button type="button" className="pd-not" onClick={() => actions.rejectFaces([f.id])} title="Not this person" aria-label="Not this person"><Icon name="close" size={13} strokeWidth={2.6} /></button>}
                </div>
              );
            })}
          </div>
          {!shown.length && <p className="hint">No photos yet.</p>}
        </div>
      </div>
    </div>,
    document.body
  );
}
