'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Icon from './Icon';
import PhotoGrid from './PhotoGrid';
import CircleLookDialog from './CircleLookDialog';
import { CircleAvatar } from './CirclePicker';
import IconFromPhotos from './IconFromPhotos';
import PersonSkeleton from './skeletons/PersonSkeleton';
import { NestIllustration } from './Illustrations';
import { FaceCrop, PersonAvatar } from './FaceCrop';
import { useLibrary } from '../core/store';
import { useFaces } from '../core/faces';
import { useUI } from '../core/ui';
import { circleVars, isPerson } from '../core/circleColors';
import { plural } from '../core/utils';

/* A person (a group of faces) or a plain circle, as a full page: the pictures shown whole (like an album, a little smaller),
   and everything you can do to fix it. `pid`: the person.  `circleId`: a circle with no face group (just shows its pictures). */
export default function PersonPage({ pid, circleId }) {
  const router = useRouter();
  const lib = useLibrary();
  const { photos: all, photoMap, photoCircles, circles, ready } = lib;
  const faces = useFaces();
  const { openViewer } = useUI();
  const group = pid ? faces.byPerson.get(pid) : null;
  const circle = group ? group.circle : circles.find((c) => c.id === circleId) || null;
  const named = Boolean(circle);
  const actions = faces.actions;

  const [name, setName] = useState(group && !group.circle ? group.name || '' : '');
  const [mode, setMode] = useState(''); // '' | 'merge' | 'cover' | 'look'
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState('');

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

  if (!ready || (pid && !faces.loaded)) return <PersonSkeleton />;
  if (!group && !circle) {
    return (
      <div className="empty-page">
        <NestIllustration className="empty-art" />
        <h1>We couldn’t find that person</h1>
        <p>They may have been merged, hidden or removed.</p>
        <Link href="/circles" className="btn btn-primary">Go to circles</Link>
      </div>
    );
  }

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
  const doMerge = async (target) => { if (!group || busy) return; setBusy(true); try { await actions.mergePeople(group.id, target.id); router.replace(`/circles/p/${encodeURIComponent(target.id)}`); } finally { setBusy(false); setMode(''); } };
  const doLink = async (c) => { if (!group || busy) return; setBusy(true); try { await actions.linkPerson(group.id, c.id); } finally { setBusy(false); } };
  const cover = group?.cover || null;
  const ids = shown.map((p) => p.id);

  return (
    <div className="album pp-page">
      <div className="album-top">
        <Link href="/circles" className="back"><Icon name="left" size={16} strokeWidth={2.4} />Circles</Link>
      </div>

      <header className="pp-head">
        {group ? <PersonAvatar className="pd-av pp-av" g={group} photoMap={photoMap} /> : <span className="pd-av pd-av-c pp-av" style={circleVars(circle)}>{circle.icon ? <img src={circle.icon} alt="" /> : <i />}</span>}
        <div className="pp-info">
          {renaming && named
            ? <input className="field pd-rename" autoFocus value={draft} maxLength={24} onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { actions.renamePerson(group.id, draft); setRenaming(false); } if (e.key === 'Escape') { e.stopPropagation(); setRenaming(false); } }}
                onBlur={() => setRenaming(false)} aria-label="Name" />
            : <h1>{named ? circle.name : 'Who is this?'}</h1>}
          <p className="hint">{plural(shown.length, 'photo')}{group && named && group.suggest.length ? ` · ${group.suggest.length} to confirm` : ''}</p>
        </div>
      </header>

      {group && !named && (
        <section className="pd-name pp-block">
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
        <div className="pd-tools pp-tools">
          {named && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setDraft(circle.name); setRenaming(true); }} disabled={circle.builtin}><Icon name="edit" size={15} />Rename</button>}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode(mode === 'cover' ? '' : 'cover')}><Icon name="user" size={15} />Change picture</button>
          {named && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode('look')}><Icon name="sparkle" size={15} />Colour &amp; image</button>}
          {others.length > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode(mode === 'merge' ? '' : 'merge')}><Icon name="layers" size={15} />Same as…</button>}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { actions.hidePerson(group.id, true); router.push('/circles'); }}><Icon name="eyeoff" size={15} />Hide</button>
        </div>
      )}

      {group && mode === 'cover' && named && !circle.builtin && (
        <section className="pd-panel pp-block">
          <IconFromPhotos circle={circle} defaultOpen onPick={(icon) => { lib.actions.updateCircle(circle.id, { icon }); setMode(''); }} />
        </section>
      )}

      {group && mode === 'cover' && !(named && !circle.builtin) && (
        <section className="pd-panel pp-block">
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
        <section className="pd-panel pp-block">
          <p className="hint">{named ? `${circle.name} is the same person as…` : 'This is the same person as…'} Their faces and circles are joined into the one you pick.</p>
          <div className="pd-people">
            {others.map((g) => (
              <button key={g.id} type="button" className="pd-person" disabled={busy} onClick={() => doMerge(g)}>
                <PersonAvatar g={g} photoMap={photoMap} /><span>{g.named ? g.name : 'Unnamed'}</span><b>{g.count}</b>
              </button>
            ))}
          </div>
        </section>
      )}

      {group && group.suggest.length > 0 && named && (
        <section className="pd-panel pp-block">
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

      <div className="album-section-head">
        <h2>Photos</h2>
        <span style={{ color: 'var(--muted)', fontSize: 13 }}>{shown.length ? plural(shown.length, 'photo') : ''}</span>
      </div>

      {shown.length ? (
        <PhotoGrid
          compact
          photos={shown}
          onOpen={(n) => openViewer(ids, n, { title: named ? circle.name : '' })}
          extra={(p) => {
            const f = faceByPhoto.get(p.id);
            if (!f) return null;
            const flip = (e) => { e.preventDefault(); e.stopPropagation(); actions.rejectFaces([f.id]); };
            return <span role="button" tabIndex={0} className="pd-not" title="Not this person" aria-label="Not this person" onClick={flip} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') flip(e); }}><Icon name="close" size={13} strokeWidth={2.6} /></span>;
          }}
        />
      ) : <p className="hint">No photos yet.</p>}

      {mode === 'look' && circle && <CircleLookDialog circle={circle} onClose={() => setMode('')} />}
    </div>
  );
}
