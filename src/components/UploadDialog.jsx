'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Icon from './Icon';
import { useLibrary } from '../core/store';
import { useUI } from '../core/ui';
import { fmtDate, todayISO } from '../core/utils';
import { MAX_BYTES, isImage, isVideo, uploadMedia } from '../core/media';

export default function UploadDialog() {
  const { upload, closeUpload } = useUI();
  const { events, actions } = useLibrary();
  const router = useRouter();
  const input = useRef(null);
  const [files, setFiles] = useState([]);
  const [kind, setKind] = useState(upload.albumId ? 'event' : upload.dest || 'day');
  const [albumId, setAlbumId] = useState(upload.albumId || events[0]?.id || '');
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(todayISO());
  const [busy, setBusy] = useState(0);
  const [pct, setPct] = useState(0);
  const [msg, setMsg] = useState('');
  const [over, setOver] = useState(false);
  const [closing, setClosing] = useState(false);
  const requestClose = () => { if (closing || busy) return; setClosing(true); setTimeout(closeUpload, 200); };
  const closeRef = useRef(null);
  closeRef.current = requestClose;

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [closeUpload]);
  useEffect(() => () => files.forEach((f) => URL.revokeObjectURL(f.url)), []); // eslint-disable-line

  const addFiles = (list) => {
    const all = [...list].filter((f) => isImage(f) || isVideo(f));
    if (!all.length) { setMsg('Only photos and videos can be added.'); return; }
    const imgs = all.filter((f) => f.size <= MAX_BYTES);
    setMsg(imgs.length < all.length ? 'Telegram takes files up to 2 GB, so the bigger ones were skipped.' : '');
    if (!imgs.length) return;
    setFiles((cur) => [...cur, ...imgs.map((file, i) => ({ id: Date.now() + '-' + i, file, url: URL.createObjectURL(file) }))].slice(0, 60));
  };
  const addRef = useRef(null);
  addRef.current = addFiles;

  // Ctrl/Cmd+V anywhere while the dialog is open: paste copied images or screenshots.
  useEffect(() => {
    const onPaste = (e) => {
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') && !(e.clipboardData?.files?.length)) return;
      const items = [...(e.clipboardData?.items || [])];
      const pics = items.filter((it) => it.kind === 'file' && it.type.startsWith('image/')).map((it) => it.getAsFile()).filter(Boolean);
      if (!pics.length) return;
      e.preventDefault();
      addRef.current(pics);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  const remove = (id) => setFiles((cur) => cur.filter((f) => { if (f.id === id) URL.revokeObjectURL(f.url); return f.id !== id; }));

  const canSubmit = files.length > 0 && !busy && (kind !== 'event' || albumId) && (kind !== 'new' || title.trim()) && (kind === 'lobby' || date);

  const submit = async () => {
    setMsg('');
    const out = [];
    let lastErr = '';
    for (let i = 0; i < files.length; i++) {
      setBusy(i + 1);
      setPct(0);
      try { out.push(await uploadMedia(files[i].file, setPct)); } catch (e) { lastErr = e.message || 'Upload failed.'; }
    }
    setBusy(0);
    setPct(0);
    if (!out.length) { setMsg(lastErr || 'None of those files could be uploaded. Try again.'); return; }
    const dest = kind === 'event' ? { kind, albumId } : kind === 'new' ? { kind, title: title.trim(), date } : kind === 'day' ? { kind, date } : { kind };
    const { albumId: id } = actions.uploadPhotos(out, dest);
    router.push(id ? `/albums/${id}` : '/lobby');
    requestClose();
  };

  const options = [
    { id: 'event', label: 'Existing event', icon: 'folder' },
    { id: 'new', label: 'New event', icon: 'sparkle' },
    { id: 'day', label: 'Random upload day', icon: 'calendar' },
    { id: 'lobby', label: 'Lobby', icon: 'lobby' },
  ];

  return (
    <div className={`modal ${closing ? 'closing' : ''}`} role="dialog" aria-modal="true" aria-labelledby="up-title">
      <div className="lb-scrim" onClick={requestClose} />
      <div className={`modal-card ${over ? 'drag-over' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); }}
        onDrop={(e) => { e.preventDefault(); setOver(false); addFiles(e.dataTransfer.files); }}>
        <div className="modal-head">
          <h2 id="up-title">Add photos &amp; videos</h2>
          <button type="button" className="icon-btn" onClick={requestClose} aria-label="Close"><Icon name="close" /></button>
        </div>

        <div className="modal-body">
          <div className={`drop ${over ? 'over' : ''}`}>
            <Icon name="upload" size={30} />
            <p><strong>Drag &amp; drop photos or videos here</strong>, paste with <kbd>Ctrl</kbd> + <kbd>V</kbd>, or</p>
            <button type="button" className="btn btn-sky btn-sm" onClick={() => input.current?.click()}>Pick from device</button>
            <input ref={input} type="file" accept="image/*,video/*" multiple hidden onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} />
          </div>

          {files.length > 0 && (
            <ul className="up-previews" aria-label="Selected photos">
              {files.map((f) => (
                <li key={f.id}>
                  {isVideo(f.file)
                    ? <video src={f.url} muted playsInline preload="metadata" />
                    : /* eslint-disable-next-line @next/next/no-img-element */ <img src={f.url} alt="" />}
                  <button type="button" onClick={() => remove(f.id)} aria-label="Remove photo"><Icon name="close" size={12} strokeWidth={3} /></button>
                </li>
              ))}
            </ul>
          )}

          <fieldset className="dest">
            <legend>Where should they go?</legend>
            <div className="dest-grid">
              {options.map((o) => (
                <label key={o.id} className={`dest-opt ${kind === o.id ? 'on' : ''}`}>
                  <input type="radio" name="dest" checked={kind === o.id} onChange={() => setKind(o.id)} />
                  <Icon name={o.icon} size={18} />{o.label}
                </label>
              ))}
            </div>

            {kind === 'event' && (
              <label className="lbl">Event
                <select className="field" value={albumId} onChange={(e) => setAlbumId(e.target.value)}>
                  {events.map((a) => <option key={a.id} value={a.id}>{a.title} · {fmtDate(a.date)}</option>)}
                </select>
              </label>
            )}
            {kind === 'new' && (
              <div className="row2">
                <label className="lbl">Event name<input className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Goa trip" /></label>
                <label className="lbl">Date<input className="field" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
              </div>
            )}
            {kind === 'day' && (
              <label className="lbl">Day<input className="field" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
            )}
            {kind === 'lobby' && <p className="hint">They will wait in the lobby until you move them into an event.</p>}
          </fieldset>
          {msg && <p className="form-msg" role="alert">{msg}</p>}
        </div>

        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={requestClose} disabled={Boolean(busy)}>Cancel</button>
          <button type="button" className="btn btn-orange" disabled={!canSubmit} onClick={submit}>
            {busy ? `Uploading ${busy} of ${files.length} · ${pct}%` : files.length ? `Add ${files.length} ${files.length === 1 ? 'file' : 'files'}` : 'Add photos'}
          </button>
        </div>
      </div>
    </div>
  );
}
