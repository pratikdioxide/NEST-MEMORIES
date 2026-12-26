'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Icon from './Icon';
import { useLibrary } from '../core/store';
import OptionPicker, { eventOptions } from './OptionPicker';
import { useUI } from '../core/ui';
import { fmtDate, plural, todayISO } from '../core/utils';
import { MAX_BYTES, isImage, isVideo, isZip, uploadMany } from '../core/media';
import { expandMediaFiles, formatZipStatsNote } from '../core/zipExtract.mjs';
import { SOURCE_LABEL, detectTakenAt, makeTaken, quickGuess } from '../core/photoDate';
import CirclePicker from './CirclePicker';
import ImageEditor from './ImageEditor';
import { notify } from '../core/toast';

export default function UploadDialog() {
  const { upload, closeUpload } = useUI();
  const { events, photos: libPhotos, circles, actions } = useLibrary();
  const router = useRouter();
  const input = useRef(null);
  const [files, setFiles] = useState([]);
  const [kind, setKind] = useState(upload.albumId ? 'event' : upload.dest || 'day');
  const [albumId, setAlbumId] = useState(upload.albumId || events[0]?.id || '');
  const [title, setTitle] = useState('');
  const [dayName, setDayName] = useState(''); // optional name for the random day(s)
  const [separateDay, setSeparateDay] = useState(false); // create a brand-new separate Random card even if that date already has one
  const [date, setDate] = useState(''); // new event's date; empty = the earliest photo's date
  const [circleSel, setCircleSel] = useState(() => new Set()); // circles besides All (All is always on)
  const [allDate, setAllDate] = useState('');
  const [busy, setBusy] = useState(0);
  const [editId, setEditId] = useState(null); // the picture open in the editor
  const [fst, setFst] = useState([]); // per file: wait | live | done | fail
  const [fpct, setFpct] = useState([]); // per file: 0-100
  const warn = (text, type = 'error') => notify({ key: 'upload', type, title: type === 'error' ? 'Couldn’t add files' : 'Some files skipped', text });
  const [over, setOver] = useState(false);
  const [closing, setClosing] = useState(false);
  const [zipState, setZipState] = useState(null); // { zipName, zipIndex, zipCount, done, total, currentName }
  const zipAbortRef = useRef(null);
  const filesCountRef = useRef(0);
  filesCountRef.current = files.length;
  const filesRef = useRef(files);
  filesRef.current = files;
  const requestClose = () => { if (closing || busy || zipState) return; setClosing(true); setTimeout(closeUpload, 200); };
  const closeRef = useRef(null);
  closeRef.current = requestClose;

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [closeUpload]);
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
    if (busy || zipState) return;
    const raw = [...(list || [])].filter(Boolean);
    if (!raw.length) return;
    const hasZip = raw.some((f) => isZip(f));
    const hasAnyCandidate = hasZip || raw.some((f) => isImage(f) || isVideo(f));
    if (!hasAnyCandidate) { warn('Only photos, videos, and .zip archives can be added.'); return; }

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
        notify({ key: 'upload-zip', type: 'info', title: 'Extraction stopped', text: stats.extracted ? `Kept ${plural(stats.extracted, 'photo/video')} already extracted.` : '' });
      } else if (note) {
        const onlyError = stats.zipErrors.length > 0 && !stats.extracted && !stats.direct;
        warn(note, onlyError ? 'error' : 'info');
      } else if (!stats.extracted && !stats.direct) {
        warn(hasZip ? 'No photos or videos were found inside this .zip file.' : 'Only photos, videos, and .zip archives can be added.');
      }
    } catch (e) {
      warn(e?.message || 'Could not read those files.');
    } finally {
      if (zipAbortRef.current === controller) zipAbortRef.current = null;
      setZipState(null);
    }
  };
  const addRef = useRef(null);
  addRef.current = addFiles;

  // Files dropped or pasted on a page (no dialog open yet) arrive with the dialog and are added straight away.
  useEffect(() => { if (upload.files?.length) addRef.current(upload.files); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Ctrl/Cmd+V anywhere while the dialog is open: paste copied images, screenshots, or .zip files.
  useEffect(() => {
    const onPaste = (e) => {
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') && !(e.clipboardData?.files?.length)) return;
      const items = [...(e.clipboardData?.items || [])];
      const pics = items.filter((it) => it.kind === 'file').map((it) => it.getAsFile()).filter((f) => f && (isImage(f) || isVideo(f) || isZip(f)));
      if (!pics.length) return;
      e.preventDefault();
      addRef.current(pics);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  /* the edited picture replaces the chosen file, so it is the one that gets uploaded (dates and caption stay) */
  const applyEdit = (id, file) => {
    setFiles((cur) => cur.map((f) => { if (f.id !== id) return f; URL.revokeObjectURL(f.url); return { ...f, file, url: URL.createObjectURL(file), pictureEdited: true }; }));
    setEditId(null);
  };
  const remove = (id) => setFiles((cur) => cur.filter((f) => { if (f.id === id) URL.revokeObjectURL(f.url); return f.id !== id; }));

  const setWhen = (id, patch) => setFiles((cur) => cur.map((f) => (f.id === id ? { ...f, ...patch, edited: true, source: 'manual' } : f)));
  const resetWhen = (id) => setFiles((cur) => cur.map((f) => (f.id === id ? { ...f, date: f.auto.date, time: f.auto.time, source: f.auto.source, edited: false } : f)));
  const applyAll = () => { if (allDate) setFiles((cur) => cur.map((f) => ({ ...f, date: allDate, edited: true, source: 'manual' }))); };
  const toggleCircle = (id) => setCircleSel((cur) => { const n = new Set(cur); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const dates = files.map((f) => f.date).filter(Boolean).sort();
  const evDate = date || dates[0] || todayISO(); // a new event starts on the earliest photo's day unless changed
  const dayCount = new Set(dates).size;
  const detecting = files.some((f) => f.detecting);
  const canSubmit = files.length > 0 && !busy && !zipState && !detecting && files.every((f) => f.date) && (kind !== 'event' || albumId) && (kind !== 'new' || (title.trim() && evDate));

  const submit = async () => {
    setBusy(files.length);
    setFst(files.map(() => 'wait'));
    setFpct(files.map(() => 0));
    const res = await uploadMany(files.map((f) => f.file), {
      onState: (i, st) => setFst((c) => c.map((x, k) => (k === i ? st : x))),
      onPct: (i, p) => setFpct((c) => (c[i] === p ? c : c.map((x, k) => (k === i ? p : x)))),
    });
    const out = [];
    let lastErr = '';
    res.forEach((r, i) => {
      if (r.ok) out.push({ ...r.value, takenAt: makeTaken(files[i].date, files[i].time), caption: files[i].caption.trim() });
      else lastErr = r.error;
    });
    setBusy(0);
    setFst([]);
    setFpct([]);
    if (!out.length) { warn(lastErr || 'None of those files could be uploaded. Try again.'); return; }
    const dest = kind === 'event' ? { kind, albumId } : kind === 'new' ? { kind, title: title.trim(), date: evDate } : kind === 'day' ? { kind, title: dayName.trim(), separate: separateDay } : { kind };
    const { albumId: id, albumIds } = actions.uploadPhotos(out, dest, { circleIds: [...circleSel] });
    router.push(id ? `/albums/${id}` : albumIds.length > 1 ? '/photos' : '/lobby');
    requestClose();
  };

  const mb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const totalSize = files.reduce((a, f) => a + f.file.size, 0);
  const stateOf = (i) => (busy ? fst[i] || 'wait' : '');
  const finished = fst.filter((x) => x === 'done' || x === 'fail').length;
  const overall = busy && files.length ? Math.min(100, Math.round(files.reduce((a, _, i) => a + (fst[i] === 'done' || fst[i] === 'fail' ? 100 : fpct[i] || 0), 0) / files.length)) : 0;

  const options = [
    { id: 'day', label: 'Random', icon: 'calendar' },
    { id: 'lobby', label: 'Lobby', icon: 'lobby' },
    { id: 'new', label: 'New event', icon: 'sparkle' },
    { id: 'event', label: 'Existing event', icon: 'folder' },
  ];

  return (
    <div className={`modal ${closing ? 'closing' : ''}`} role="dialog" aria-modal="true" aria-labelledby="up-title">
      <div className="lb-scrim" onClick={requestClose} />
      <div className={`modal-card up-card ${over ? 'drag-over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); }}
        onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); }}>
        <div className="modal-head">
          <div>
            <h2 id="up-title">Add photos &amp; videos</h2>
            <p className="up-sub">{files.length ? `${plural(files.length, 'file')} · ${mb(totalSize)}` : 'Choose files, then pick where they go.'}</p>
          </div>
          <button type="button" className="icon-btn" onClick={requestClose} aria-label="Close"><Icon name="close" /></button>
        </div>

        <div className="modal-body up-body">
          <section className="up-main" aria-label="Files">
            <h3 className="up-step"><span>1</span>Choose files</h3>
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

            {files.length > 0 && (
              <>
                <div className="up-bulk">
                  <label className="lbl">Same day for all
                    <input className="field" type="date" value={allDate} onChange={(e) => setAllDate(e.target.value)} />
                  </label>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={!allDate || Boolean(busy)} onClick={applyAll}><Icon name="calendar" size={15} />Apply to all</button>
                </div>
                <p className="hint up-hint">{detecting ? 'Reading the dates from your photos…' : 'The date taken was found from each photo or video. Change any of them if it is wrong; they show on that date everywhere.'}</p>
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
                      <input className="field up-cap" value={f.caption} maxLength={2000} placeholder="Caption (optional)" aria-label={`Caption for ${f.file.name}`} disabled={Boolean(busy)}
                        onChange={(e) => setFiles((cur) => cur.map((x) => (x.id === f.id ? { ...x, caption: e.target.value } : x)))} />
                      {stateOf(i) === 'live' && <span className="up-fbar" style={{ width: `${fpct[i] || 0}%` }} aria-hidden="true" />}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <aside className="up-side" aria-label="Where to add them">
            <h3 className="up-step"><span>2</span>Where should they go?</h3>
          <fieldset className="dest" disabled={Boolean(busy)}>
            <legend className="sr-only">Where should they go?</legend>
            <div className="dest-grid">
              {options.map((o) => (
                <label key={o.id} className={`dest-opt ${kind === o.id ? 'on' : ''}`}>
                  <input type="radio" name="dest" checked={kind === o.id} onChange={() => setKind(o.id)} />
                  <Icon name={o.icon} size={18} />{o.label}
                </label>
              ))}
            </div>

            {kind === 'event' && (
              <div className="lbl"><span>Event</span>
                <OptionPicker label="Event" value={albumId} onChange={setAlbumId} options={eventOptions(events, libPhotos)} placeholder="Choose an event" searchPlaceholder="Search events…" />
              </div>
            )}
            {kind === 'new' && (
              <div className="row2">
                <label className="lbl">Event name<input className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Goa trip" /></label>
                <label className="lbl">Event date<input className="field" type="date" value={evDate} onChange={(e) => setDate(e.target.value)} /></label>
              </div>
            )}
            {kind === 'day' && (
              <>
                <label className="lbl">Day name (optional)
                  <input className="field" value={dayName} maxLength={200} onChange={(e) => setDayName(e.target.value)} placeholder="e.g. Sunday at the lake" />
                </label>
                <label className="up-sep-check">
                  <input type="checkbox" checked={separateDay} onChange={(e) => setSeparateDay(e.target.checked)} />
                  <span>
                    <strong>Create as separate timeline card</strong>
                    <small>Keep these on their own card even if that day already has one.</small>
                  </span>
                </label>
              </>
            )}
            {kind === 'day' && files.length > 0 && (
              <p className="hint">{(dayCount > 1 ? `Each photo goes to the day it was taken: ${plural(dayCount, 'day')} (${fmtDate(dates[0])} to ${fmtDate(dates[dates.length - 1])}).` : `${separateDay ? 'Creates a separate card on' : 'They go to'} ${fmtDate(dates[0])}.`)}</p>
            )}
            {kind === 'event' && albumId && (() => {
              const al = events.find((a) => a.id === albumId);
              const out = al ? dates.filter((d) => d < al.date || d > (al.endDate || al.date)).length : 0;
              return out ? <p className="hint">{plural(out, 'file')} {out === 1 ? 'was' : 'were'} taken outside this event’s dates ({fmtDate(al.date)}{al.endDate ? ` to ${fmtDate(al.endDate)}` : ''}), so {out === 1 ? 'it' : 'they'} will show on the event’s dates everywhere.</p> : null;
            })()}
            {kind === 'new' && dates.length > 0 && (date ? dates.some((d) => d !== date) : false) && (
              <p className="hint">Photos taken on another day will show on {fmtDate(date)}, the event’s date. Clear the date to keep each photo’s own day.</p>
            )}
            {kind === 'lobby' && <p className="hint">They will wait in the lobby until you move them into an event.</p>}
          </fieldset>

          <CirclePicker circles={circles} on={circleSel} onToggle={toggleCircle}
            note={false} />
          </aside>
        </div>

        <div className="modal-foot up-foot">
          {busy > 0 && (
            <div className="up-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={overall} aria-label="Upload progress">
              <span style={{ width: `${overall}%` }} />
            </div>
          )}
          <button type="button" className="btn btn-ghost" onClick={requestClose} disabled={Boolean(busy || zipState)}>Cancel</button>
          <button type="button" className="btn btn-orange" disabled={!canSubmit} onClick={submit}>
            {busy ? `Uploading ${Math.min(files.length, finished + 1)} of ${files.length} · ${overall}%` : zipState ? 'Extracting ZIP…' : files.length ? `Add ${files.length} ${files.length === 1 ? 'file' : 'files'}` : 'Add photos'}
          </button>
        </div>
      </div>
      {editId && (() => { const f = files.find((x) => x.id === editId); return f ? <ImageEditor source={f.file} name={f.file.name} onCancel={() => setEditId(null)} onSave={(file) => applyEdit(f.id, file)} /> : null; })()}
    </div>
  );
}