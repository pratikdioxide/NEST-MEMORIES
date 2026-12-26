'use client';
import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import ImageEditor from './ImageEditor';
import { USERS } from '../core/users';
import { plural } from '../core/utils';
import { MAX_BYTES, isImage, isVideo, isZip, uploadMany } from '../core/media';
import { expandMediaFiles, formatZipStatsNote } from '../core/zipExtract.mjs';
import { SOURCE_LABEL, detectTakenAt, makeTaken, quickGuess } from '../core/photoDate';

/* The secret uploader on the login page (E x3 = Pratik, S x3 = Ashish). No account, no password:
   pick / drag & drop / paste (Ctrl+V) photos and videos, the date taken is read from each file automatically, and everything is
   sent straight to that person's Lobby. */
export default function GuestUploadDialog({ who, onClose }) {
  const name = USERS[who]?.name || '';
  const input = useRef(null);
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(0);
  const [editId, setEditId] = useState(null); // the picture open in the editor
  const [fst, setFst] = useState([]); // per file: wait | live | done | fail
  const [fpct, setFpct] = useState([]); // per file: 0-100
  const [over, setOver] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(0);
  const [zipState, setZipState] = useState(null);
  const zipAbortRef = useRef(null);
  const filesCountRef = useRef(0);
  filesCountRef.current = files.length;
  const filesRef = useRef(files);
  filesRef.current = files;

  const requestClose = () => { if (closing || busy || zipState) return; setClosing(true); setTimeout(onClose, 200); };
  const closeRef = useRef(null);
  closeRef.current = requestClose;

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, []);
  useEffect(() => () => {
    zipAbortRef.current?.abort();
    filesRef.current.forEach((f) => URL.revokeObjectURL(f.url));
  }, []);

  const stopZip = () => { zipAbortRef.current?.abort(); };

  const appendOneFile = (file) => {
    const guess = quickGuess(file);
    const id = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const entry = { id, file, url: URL.createObjectURL(file), ...guess, auto: guess, detecting: true, edited: false, caption: '' };
    setFiles((cur) => {
      if (cur.length >= 60) {
        URL.revokeObjectURL(entry.url);
        return cur;
      }
      const next = [...cur, entry];
      filesCountRef.current = next.length;
      return next;
    });
    detectTakenAt(file).then((r) => setFiles((cur) => cur.map((f) => (f.id !== id ? f : { ...f, detecting: false, auto: r, ...(f.edited ? {} : r) }))));
  };

  const addFiles = async (list) => {
    if (busy || done || zipState) return;
    const raw = [...(list || [])].filter(Boolean);
    if (!raw.length) return;
    const hasZip = raw.some((f) => isZip(f));
    const hasAnyCandidate = hasZip || raw.some((f) => isImage(f) || isVideo(f));
    if (!hasAnyCandidate) { setError('Only photos, videos, and .zip archives can be added.'); return; }
    setError('');

    const controller = new AbortController();
    zipAbortRef.current = controller;
    if (hasZip) setZipState({ zipName: raw.find((f) => isZip(f))?.name || 'archive.zip', zipIndex: 1, zipCount: raw.filter((f) => isZip(f)).length, done: 0, total: 0, currentName: 'Reading archive…' });

    try {
      const stats = await expandMediaFiles(raw, {
        isDirectMedia: (f) => isImage(f) || isVideo(f),
        maxFiles: 60,
        existingCount: filesCountRef.current,
        maxBytes: MAX_BYTES,
        signal: controller.signal,
        onProgress: (p) => setZipState(p),
        onFile: (file) => appendOneFile(file),
      });
      const note = formatZipStatsNote(stats, 60);
      if (stats.cancelled) {
        setError(stats.extracted ? `Extraction stopped. Kept ${plural(stats.extracted, 'file')} already extracted.` : 'Extraction stopped.');
      } else if (note) {
        setError(note);
      } else if (!stats.extracted && !stats.direct) {
        setError(hasZip ? 'No photos or videos were found inside this .zip file.' : 'Only photos, videos, and .zip archives can be added.');
      }
    } catch (e) {
      setError(e?.message || 'Could not read those files.');
    } finally {
      if (zipAbortRef.current === controller) zipAbortRef.current = null;
      setZipState(null);
    }
  };
  const addRef = useRef(null);
  addRef.current = addFiles;

  // Ctrl/Cmd + V anywhere while the dialog is open: copied images, screenshots or .zip files
  useEffect(() => {
    const onPaste = (e) => {
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') && !(e.clipboardData?.files?.length)) return;
      const pics = [...(e.clipboardData?.items || [])].filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter((f) => f && (isImage(f) || isVideo(f) || isZip(f)));
      if (!pics.length) return;
      e.preventDefault();
      addRef.current(pics);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  const applyEdit = (id, file) => { // the edited picture replaces the chosen file, so it is the one that gets uploaded
    setFiles((cur) => cur.map((f) => { if (f.id !== id) return f; URL.revokeObjectURL(f.url); return { ...f, file, url: URL.createObjectURL(file), pictureEdited: true }; }));
    setEditId(null);
  };
  const remove = (id) => setFiles((cur) => cur.filter((f) => { if (f.id === id) URL.revokeObjectURL(f.url); return f.id !== id; }));
  const setWhen = (id, patch) => setFiles((cur) => cur.map((f) => (f.id === id ? { ...f, ...patch, edited: true, source: 'manual' } : f)));
  const resetWhen = (id) => setFiles((cur) => cur.map((f) => (f.id === id ? { ...f, date: f.auto.date, time: f.auto.time, source: f.auto.source, edited: false } : f)));

  const detecting = files.some((f) => f.detecting);
  const canSubmit = files.length > 0 && !busy && !zipState && !detecting && !done && files.every((f) => f.date);

  const submit = async () => {
    setError('');
    setBusy(files.length);
    setFst(files.map(() => 'wait'));
    setFpct(files.map(() => 0));
    const res = await uploadMany(files.map((f) => f.file), {
      as: who,
      onState: (i, st) => setFst((c) => c.map((x, k) => (k === i ? st : x))),
      onPct: (i, p) => setFpct((c) => (c[i] === p ? c : c.map((x, k) => (k === i ? p : x)))),
    });
    const out = [];
    let lastErr = '';
    res.forEach((r, i) => {
      if (r.ok) out.push({ ...r.value, takenAt: makeTaken(files[i].date, files[i].time), caption: files[i].caption.trim() });
      else lastErr = r.error;
    });
    if (!out.length) { setBusy(0); setFst([]); setFpct([]); setError(lastErr || 'None of those files could be uploaded. Try again.'); return; }
    try {
      const res = await fetch('/api/guest-upload', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ as: who, items: out }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save them. Try again.');
      setBusy(0);
      setFst([]);
      setFpct([]);
      setDone(data.count || out.length);
      setTimeout(() => { setClosing(true); setTimeout(onClose, 200); }, 2200);
    } catch (e) {
      setBusy(0);
      setFst([]);
      setFpct([]);
      setError(e.message || 'Could not save them. Try again.');
    }
  };

  const mb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const totalSize = files.reduce((a, f) => a + f.file.size, 0);
  const stateOf = (i) => (busy ? fst[i] || 'wait' : '');
  const finished = fst.filter((x) => x === 'done' || x === 'fail').length;
  const overall = busy && files.length ? Math.min(100, Math.round(files.reduce((a, _, i) => a + (fst[i] === 'done' || fst[i] === 'fail' ? 100 : fpct[i] || 0), 0) / files.length)) : 0;

  return (
    <div className={`modal ${closing ? 'closing' : ''}`} role="dialog" aria-modal="true" aria-labelledby="gup-title"
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); }}
      onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); }}>
      <div className="lb-scrim" onClick={requestClose} />
      <div className={`modal-card up-card up-guest ${over ? 'drag-over' : ''}`}>
        <div className="modal-head">
          <div>
            <h2 id="gup-title">Add to {name}’s lobby</h2>
            <p className="up-sub">{files.length ? `${plural(files.length, 'file')} · ${mb(totalSize)}` : 'They go straight to the lobby, with the date they were taken.'}</p>
          </div>
          <button type="button" className="icon-btn" onClick={requestClose} aria-label="Close" disabled={Boolean(busy || zipState)}><Icon name="close" /></button>
        </div>

        <div className="modal-body up-body up-solo">
          {done > 0 ? (
            <div className="gup-done" role="status">
              <span className="gup-done-tick"><Icon name="check" size={30} strokeWidth={3} /></span>
              <strong>{plural(done, 'file')} sent</strong>
              <span>Waiting in {name}’s lobby.</span>
            </div>
          ) : (
            <section className="up-main" aria-label="Files">
              <div className={`drop ${over ? 'over' : ''} ${files.length ? 'compact' : ''}`}>
                <Icon name="upload" size={files.length ? 24 : 30} />
                <p>
                  <strong className="drop-pc">Drag &amp; drop photos, videos, or .zip here</strong>
                  <strong className="drop-m">Add photos, videos, or .zip</strong>
                  <span className="drop-pc">, paste with <kbd>Ctrl</kbd> + <kbd>V</kbd>, or</span>
                </p>
                <button type="button" className="btn btn-sky btn-sm" onClick={() => input.current?.click()} disabled={Boolean(busy || zipState)}>{files.length ? 'Add more' : 'Pick from device'}</button>
                <input ref={input} type="file" accept="image/*,video/*,.zip,application/zip,application/x-zip-compressed" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
              </div>

              {zipState && (
                <div className="up-zip-bar" role="status" aria-live="polite">
                  <div className="up-zip-top">
                    <span>
                      Extracting <strong>{zipState.zipName}</strong>
                      {zipState.total > 0 ? ` · ${zipState.done} of ${zipState.total}` : ''}
                      {zipState.currentName ? ` (${zipState.currentName})` : ''}
                    </span>
                    <button type="button" className="btn btn-ghost btn-xs" onClick={stopZip}>Stop</button>
                  </div>
                  <div className="up-zip-track">
                    <span style={{ width: `${zipState.total > 0 ? Math.min(100, Math.round((zipState.done / zipState.total) * 100)) : 8}%` }} />
                  </div>
                </div>
              )}

              {error && <p className="gup-err" role="alert">{error}</p>}

              {files.length > 0 && (
                <>
                  <p className="hint up-hint">{detecting ? 'Reading the dates from your photos…' : 'The date taken was found from each photo or video. Change any of them if it is wrong.'}</p>
                  <ul className="up-files" aria-label="Selected photos and videos">
                    {files.map((f, i) => (
                      <li key={f.id} className={`up-file ${stateOf(i) ? `is-${stateOf(i)}` : ''}`}>
                        <span className="up-thumb">
                          {isVideo(f.file)
                            ? <video src={`${f.url}#t=0.1`} muted playsInline preload="metadata" />
                            : /* eslint-disable-next-line @next/next/no-img-element */ <img src={f.url} alt="" />}
                        {!isVideo(f.file) && <button type="button" className="up-edit" disabled={Boolean(busy)} onClick={() => setEditId(f.id)} aria-label={`Edit ${f.file.name}`}><Icon name="crop" size={14} strokeWidth={2.4} /></button>}
                        </span>
                        <span className="up-info">
                          <span className="up-name" title={f.file.name}>{f.file.name}</span>
                          <span className={`up-src ${f.source === 'exif' || f.source === 'video' || f.source === 'name' ? 'is-found' : ''}`}>
                            {stateOf(i) === 'done' ? 'Done' : stateOf(i) === 'fail' ? 'Failed' : stateOf(i) === 'live' ? `Uploading ${fpct[i] || 0}%` : stateOf(i) === 'wait' ? 'Waiting' : f.detecting ? 'Looking for the date…' : `${f.pictureEdited ? 'Edited · ' : ''}${SOURCE_LABEL[f.source]}`}
                            {!busy && f.edited && <button type="button" onClick={() => resetWhen(f.id)}>Undo</button>}
                          </span>
                        </span>
                        <span className="up-when">
                          <input className="field" type="date" value={f.date} disabled={Boolean(busy)} onChange={(e) => setWhen(f.id, { date: e.target.value })} aria-label={`Date for ${f.file.name}`} />
                          <input className="field" type="time" value={f.time} disabled={Boolean(busy)} onChange={(e) => setWhen(f.id, { time: e.target.value || '12:00' })} aria-label={`Time for ${f.file.name}`} />
                        </span>
                        <button type="button" className="up-rm" disabled={Boolean(busy)} onClick={() => remove(f.id)} aria-label={`Remove ${f.file.name}`}><Icon name="close" size={13} strokeWidth={3} /></button>
                        {stateOf(i) === 'live' && <span className="up-fbar" style={{ width: `${fpct[i] || 0}%` }} aria-hidden="true" />}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          )}
        </div>

        {!done && (
          <div className="modal-foot up-foot">
            {busy > 0 && (
              <div className="up-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={overall} aria-label="Upload progress">
                <span style={{ width: `${overall}%` }} />
              </div>
            )}
            <button type="button" className="btn btn-ghost" onClick={requestClose} disabled={Boolean(busy || zipState)}>Cancel</button>
            <button type="button" className="btn btn-orange" disabled={!canSubmit} onClick={submit}>
              {busy ? `Uploading ${Math.min(files.length, finished + 1)} of ${files.length} · ${overall}%` : zipState ? 'Extracting ZIP…' : files.length ? `Send ${files.length} ${files.length === 1 ? 'file' : 'files'} to ${name}` : 'Send'}
            </button>
          </div>
        )}
      </div>
      {editId && (() => { const f = files.find((x) => x.id === editId); return f ? <ImageEditor source={f.file} name={f.file.name} onCancel={() => setEditId(null)} onSave={(file) => applyEdit(f.id, file)} /> : null; })()}
    </div>
  );
}