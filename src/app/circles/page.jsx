'use client';
import { useEffect, useMemo, useState } from 'react';
import Icon from '../../components/Icon';
import PersonDialog, { FaceCrop } from '../../components/PersonDialog';
import { CircleAvatar } from '../../components/CirclePicker';
import { useLibrary } from '../../core/store';
import { useFaces } from '../../core/faces';
import { useUI } from '../../core/ui';
import { isPerson } from '../../core/circleColors';
import { fmtDate, plural } from '../../core/utils';

const SHOW_SUGGESTIONS = 24;

function Bubble({ g, photoMap, onOpen, ask }) {
  return (
    <button type="button" className={`pc-bubble ${ask ? 'ask' : ''}`} onClick={() => onOpen(g.id)}>
      <FaceCrop className="pc-face" photo={photoMap.get(g.cover?.p)} box={g.cover?.b} />
      <strong>{ask ? 'Who is this?' : g.name}</strong>
      <small>{plural(g.count, 'photo')}{g.suggest.length ? ` · ${g.suggest.length} new` : ''}</small>
    </button>
  );
}

export default function CirclesPage() {
  const lib = useLibrary();
  const faces = useFaces();
  const { openViewer } = useUI();
  const [open, setOpen] = useState(null);       // { pid } or { circleId }
  const [showHidden, setShowHidden] = useState(false);
  const { actions } = faces;

  // while this page is open, scanning runs at full speed (elsewhere it waits until the site is quiet)
  useEffect(() => { actions.setActive(true); return () => actions.setActive(false); }, [actions.setActive]); // eslint-disable-line react-hooks/exhaustive-deps

  const loading = !lib.ready || !faces.loaded;
  const { photoMap, photoCircles, circles } = lib;

  /* circles that are not a group of faces (made by hand: trips, family…) with how many photos they hold */
  const linked = useMemo(() => new Set(faces.named.map((g) => g.circle?.id)), [faces.named]);
  const plain = useMemo(() => {
    const counts = new Map();
    for (const p of lib.photos) for (const id of photoCircles.get(p.id) || []) counts.set(id, (counts.get(id) || 0) + 1);
    return circles.filter((c) => !linked.has(c.id)).map((c) => ({ c, n: counts.get(c.id) || 0 }));
  }, [lib.photos, photoCircles, circles, linked]);

  const pct = faces.eligibleCount ? Math.round((faces.scannedCount / faces.eligibleCount) * 100) : 0;
  const { enabled, progress } = faces;
  const sug = faces.suggestions;

  return (
    <div className="all-photos pc-page">
      <header className="ap-head ap-hero">
        <div>
          <p className="eyebrow">People &amp; groups</p>
          <h1>Circles</h1>
          <p>Faces are grouped for you. Name a person once and their circle fills itself, after you confirm.</p>
        </div>
      </header>

      {/* ---- scan ---- */}
      <section className="pc-scan" aria-live="polite">
        {!enabled ? (
          <>
            <div className="pc-scan-t"><Icon name="sparkle" size={20} /><div><strong>Find people automatically</strong>
              <p>Your browser looks for faces in your {plural(faces.eligibleCount, 'photo')} and videos, groups the same person together, then asks you who they are. Pictures never leave your site; only small face fingerprints are saved. The first run downloads about 12 MB once.</p></div></div>
            <button type="button" className="btn btn-orange" disabled={loading} onClick={actions.start}>Start scanning</button>
          </>
        ) : (
          <>
            <div className="pc-scan-t"><Icon name={progress.running ? 'refresh' : 'check'} size={20} className={progress.running ? 'pc-spin' : ''} />
              <div>
                <strong>{progress.loadingModels ? 'Getting the face models ready…' : progress.running ? `Scanning… ${faces.scannedCount} of ${faces.eligibleCount} photos` : faces.scannedCount >= faces.eligibleCount ? 'All photos scanned' : `Scanned ${faces.scannedCount} of ${faces.eligibleCount} photos`}</strong>
                <p>{progress.error || (progress.running ? 'Keep this page open. You can pause any time.' : 'New photos and videos are scanned on their own, and you will be asked to confirm each match.')}</p>
              </div>
            </div>
            <div className="pc-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><i style={{ width: `${pct}%` }} /></div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={actions.pause}>{progress.running ? 'Pause' : 'Turn off'}</button>
          </>
        )}
        {progress.error && !enabled && <p className="hint">{progress.error}</p>}
      </section>

      {loading ? (
        <div className="pc-grid" role="status" aria-busy="true" aria-label="Loading">{Array.from({ length: 8 }, (_, i) => <span key={i} className="pc-bubble sk" />)}</div>
      ) : (
        <>
          {sug.length > 0 && (
            <section className="pc-sec" aria-label="New faces to confirm">
              <div className="pc-sec-h"><h2>Recent</h2><span>Is this the right person?</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => actions.confirmFaces(sug.map((s) => s.face.id))}>Yes to all ({sug.length})</button></div>
              <div className="pc-sug">
                {sug.slice(0, SHOW_SUGGESTIONS).map(({ face, person }) => {
                  const ph = photoMap.get(face.p);
                  return (
                    <div key={face.id} className="pc-sug-c">
                      <button type="button" className="pc-sug-face" onClick={() => ph && openViewer([ph.id], 0)} aria-label="Open photo"><FaceCrop photo={ph} box={face.b} /></button>
                      <div className="pc-sug-q"><strong>Is this {person.name}?</strong><small>{ph ? fmtDate(String(ph.takenAt).slice(0, 10)) : ''}</small></div>
                      <div className="pc-sug-b">
                        <button type="button" className="btn btn-orange btn-sm" onClick={() => actions.confirmFaces([face.id])}><Icon name="check" size={15} strokeWidth={2.6} />Yes</button>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => actions.rejectFaces([face.id])}>No</button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {sug.length > SHOW_SUGGESTIONS && <p className="hint">{sug.length - SHOW_SUGGESTIONS} more after these.</p>}
            </section>
          )}

          {faces.unnamed.length > 0 && (
            <section className="pc-sec" aria-label="People to name">
              <div className="pc-sec-h"><h2>Who is this?</h2><span>{plural(faces.unnamed.length, 'person', 'people')} found. Tap one to name them.</span></div>
              <div className="pc-grid">{faces.unnamed.map((g) => <Bubble key={g.id} g={g} ask photoMap={photoMap} onOpen={(pid) => setOpen({ pid })} />)}</div>
            </section>
          )}

          {faces.named.length > 0 && (
            <section className="pc-sec" aria-label="People">
              <div className="pc-sec-h"><h2>People</h2><span>{faces.named.length}</span></div>
              <div className="pc-grid">{faces.named.map((g) => <Bubble key={g.id} g={g} photoMap={photoMap} onOpen={(pid) => setOpen({ pid })} />)}</div>
            </section>
          )}

          {plain.length > 0 && (
            <section className="pc-sec" aria-label="Other circles">
              <div className="pc-sec-h"><h2>Other circles</h2><span>Made by hand</span></div>
              <div className="pc-chips">
                {[...plain.filter((x) => isPerson(x.c)), ...plain.filter((x) => !isPerson(x.c))].map(({ c, n }) => (
                  <button key={c.id} type="button" className="cf-chip" onClick={() => setOpen({ circleId: c.id })}><CircleAvatar c={c} /><span className="cf-nm">{c.name}</span><b>{n}</b></button>
                ))}
              </div>
            </section>
          )}

          {faces.few.length > 0 && (
            <details className="pc-sec pc-more">
              <summary>Other faces <em>{faces.few.length}</em><small>Seen only once, so not grouped yet</small></summary>
              <div className="pc-grid">{faces.few.map((g) => <Bubble key={g.id} g={g} ask photoMap={photoMap} onOpen={(pid) => setOpen({ pid })} />)}</div>
            </details>
          )}

          {faces.hidden.length > 0 && (
            <section className="pc-sec">
              <button type="button" className="pc-link" onClick={() => setShowHidden((v) => !v)}>{showHidden ? 'Hide' : 'Show'} hidden faces ({faces.hidden.length})</button>
              {showHidden && (
                <div className="pc-grid">{faces.hidden.map((g) => (
                  <div key={g.id} className="pc-bubble">
                    <FaceCrop className="pc-face" photo={photoMap.get(g.cover?.p)} box={g.cover?.b} />
                    <strong>{g.named ? g.name : 'Hidden'}</strong>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => actions.hidePerson(g.id, false)}>Unhide</button>
                  </div>
                ))}</div>
              )}
            </section>
          )}

          {!faces.named.length && !faces.unnamed.length && !faces.few.length && !sug.length && (
            <p className="pc-empty">{enabled ? (progress.running ? 'Looking for faces… people will appear here as they are found.' : 'No faces found yet.') : 'Press “Start scanning” to find the people in your photos.'}</p>
          )}
        </>
      )}

      {open && <PersonDialog key={open.pid || open.circleId} pid={open.pid} circleId={open.circleId} onClose={() => setOpen(null)} onOpen={(pid) => setOpen({ pid })} />}
    </div>
  );
}
