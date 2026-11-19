'use client';
import { useRef, useState } from 'react';
import { upload, uploadPresigned } from '@vercel/blob/client';
import { Check, UploadCloud } from 'lucide-react';

type Limits = {
  maxPhotoMB: number; maxVideoMB: number; maxFilesPerBatch: number; uploadConcurrency: number;
  accept: string; imageTypes: string[]; videoTypes: string[];
};
type Job = {
  id: string; file: File; mime: string; state: 'wait' | 'prep' | 'up' | 'save' | 'done' | 'dup' | 'error';
  progress: number; error?: string; preview?: string;
};

let cachedMode: 'token' | 'presigned' | null = null;
async function uploadMode() {
  if (cachedMode) return cachedMode;
  const d = await fetch('/api/upload/token').then((r) => r.json()).catch(() => null);
  if (!d?.ok) throw new Error(d?.error || 'Could not check upload permission. Log in with the admin password.');
  cachedMode = d.mode;
  return cachedMode!;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const withTimeout = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

// Store the camera's wall-clock time as if it were UTC, so the date never shifts between time zones.
const wallClockUtc = (d: Date) =>
  new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()));

function guessMime(f: File) {
  if (f.type) return f.type;
  const ext = f.name.split('.').pop()?.toLowerCase();
  return ({ mov: 'video/quicktime', mp4: 'video/mp4', webm: 'video/webm', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' } as Record<string, string>)[ext || ''] || '';
}

function drawThumb(src: CanvasImageSource, w: number, h: number) {
  const scale = Math.min(1, 320 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

async function prepare(file: File, mime: string, isVideo: boolean) {
  let takenAt = wallClockUtc(new Date(file.lastModified));
  let width = 0, height = 0, duration = 0, thumb = '';
  if (!isVideo) {
    try {
      const exifr = (await import('exifr')).default;
      const t: any = await exifr.parse(file, ['DateTimeOriginal', 'CreateDate']);
      const d = t?.DateTimeOriginal || t?.CreateDate;
      if (d instanceof Date && !isNaN(d.getTime())) takenAt = wallClockUtc(d);
    } catch { /* no EXIF: keep file date */ }
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
      width = bmp.width; height = bmp.height;
      thumb = drawThumb(bmp, width, height);
      bmp.close();
    } catch { /* browser cannot decode it: upload without a thumbnail */ }
  } else {
    const url = URL.createObjectURL(file);
    try {
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'metadata'; v.src = url;
      await withTimeout(new Promise<void>((res, rej) => { v.onloadedmetadata = () => res(); v.onerror = () => rej(new Error('video')); }), 8000);
      width = v.videoWidth; height = v.videoHeight; duration = Math.round(v.duration || 0);
      v.currentTime = Math.min(1, (v.duration || 2) / 2);
      await withTimeout(new Promise<void>((res) => { v.onseeked = () => res(); }), 5000);
      thumb = drawThumb(v, width, height);
    } catch { /* thumbnail is optional */ } finally { URL.revokeObjectURL(url); }
  }
  return { takenAt: takenAt.toISOString(), width, height, duration, thumb };
}

export default function Uploader({ limits, albums }: { limits: Limits; albums: { id: number; name: string }[] }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [albumId, setAlbumId] = useState('');
  const [caption, setCaption] = useState('');
  const [running, setRunning] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const patch = (id: string, p: Partial<Job>) => setJobs((j) => j.map((x) => (x.id === id ? { ...x, ...p } : x)));

  function add(files: FileList | File[]) {
    const list = Array.from(files);
    setJobs((cur) => {
      const next = [...cur];
      for (const f of list) {
        const mime = guessMime(f);
        const isVideo = limits.videoTypes.includes(mime);
        const maxMB = isVideo ? limits.maxVideoMB : limits.maxPhotoMB;
        let error: string | undefined;
        if (![...limits.imageTypes, ...limits.videoTypes].includes(mime)) error = 'Type not supported (use JPG, PNG, WebP, MP4, MOV or WebM).';
        else if (f.size > maxMB * 1048576) error = `Over the ${maxMB} MB limit.`;
        else if (next.filter((j) => j.state !== 'error').length >= limits.maxFilesPerBatch) error = `Only ${limits.maxFilesPerBatch} files per session.`;
        next.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, file: f, mime, state: error ? 'error' : 'wait', progress: 0, error, preview: !isVideo && !error ? URL.createObjectURL(f) : undefined });
      }
      return next;
    });
  }

  async function run(job: Job) {
    try {
      const isVideo = limits.videoTypes.includes(job.mime);
      patch(job.id, { state: 'prep' });
      const meta = await prepare(job.file, job.mime, isVideo);
      patch(job.id, { state: 'up', progress: 0 });
      const safe = job.file.name.replace(/[^\w.\-]/g, '_').slice(-80);
      const mode = await uploadMode();
      const send = mode === 'presigned' ? uploadPresigned : upload;
      const blob = await send(`uploads/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safe}`, job.file, {
        access: 'private', handleUploadUrl: '/api/upload/token', contentType: job.mime,
        multipart: job.file.size > 8 * 1048576,
        onUploadProgress: ({ percentage }) => patch(job.id, { progress: Math.round(percentage) }),
      });
      patch(job.id, { state: 'save', progress: 100 });
      for (let attempt = 0; attempt < 6; attempt++) {
        const res = await fetch('/api/upload/finalize', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ pathname: blob.pathname, name: job.file.name, mime: job.mime, size: job.file.size, caption: caption.trim() || null, albumId: albumId ? Number(albumId) : null, ...meta }),
        });
        const d = await res.json().catch(() => ({}));
        if (res.status === 429) { await sleep(Math.min((d.retryAfter || 20) + 1, 60) * 1000); continue; }
        if (!res.ok) throw new Error(d.error || 'Upload failed.');
        return patch(job.id, { state: d.duplicate ? 'dup' : 'done' });
      }
      throw new Error('Telegram is very busy. Try again in a few minutes.');
    } catch (e: any) {
      let message: string = e?.message || 'Upload failed.';
      if (/client token|presign|Vercel Blob/i.test(message)) {
        // the upload library hides the real reason, so ask the server what is wrong
        const d = await fetch('/api/upload/token').then((r) => r.json()).catch(() => null);
        message = d?.error || 'Could not get upload permission. Log in with the admin password and check the Blob store.';
      }
      patch(job.id, { state: 'error', error: message });
    }
  }

  async function start() {
    setRunning(true);
    const queue = jobs.filter((j) => j.state === 'wait');
    let n = 0;
    const worker = async () => { while (n < queue.length) await run(queue[n++]); };
    await Promise.all(Array.from({ length: Math.min(limits.uploadConcurrency, queue.length) }, worker));
    setRunning(false);
  }

  const waiting = jobs.filter((j) => j.state === 'wait').length;
  const done = jobs.filter((j) => j.state === 'done' || j.state === 'dup').length;
  const label: Record<Job['state'], string> = { wait: 'Waiting', prep: 'Preparing', up: 'Uploading', save: 'Sending to Telegram', done: 'Done', dup: 'Already uploaded', error: 'Failed' };

  return (
    <>
      <div className={`drop${over ? ' over' : ''}`} role="button" tabIndex={0}
        onClick={() => input.current?.click()} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}>
        <UploadCloud size={34} aria-hidden />
        <p style={{ margin: '8px 0 2px', fontWeight: 700 }}>Drop photos and videos here, or tap to choose</p>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          Originals are kept as they are. Up to {limits.maxPhotoMB} MB per photo, {limits.maxVideoMB} MB per video, {limits.maxFilesPerBatch} files at a time.
        </p>
        <input ref={input} type="file" multiple accept={limits.accept} hidden onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ''; }} />
      </div>

      <div className="row" style={{ margin: '14px 0' }}>
        <select className="field" style={{ width: 200 }} value={albumId} onChange={(e) => setAlbumId(e.target.value)} aria-label="Album">
          <option value="">No album (waits in the Lobby)</option>
          {albums.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        <input className="field" style={{ flex: 1, minWidth: 180 }} placeholder="Caption for this batch (optional)" maxLength={1000} value={caption} onChange={(e) => setCaption(e.target.value)} />
        <button className="btn" onClick={start} disabled={running || !waiting}>{running ? 'Uploading...' : `Upload ${waiting || ''} file${waiting === 1 ? '' : 's'}`}</button>
      </div>
      {jobs.length > 0 && <p className="muted" style={{ margin: 0 }}>{done} of {jobs.length} finished. Keep this page open while uploading.</p>}

      <div className="queue">
        {jobs.map((j) => (
          <div key={j.id} className="q-item">
            {j.preview ? <img src={j.preview} alt="" /> : <img alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" />}
            <div className="q-meta">
              <b>{j.file.name}</b>
              <span className="muted" style={{ fontSize: 12 }}>{j.state === 'error' ? j.error : label[j.state]}</span>
              {(j.state === 'up' || j.state === 'save') && <div className="bar"><i style={{ width: `${j.progress}%` }} /></div>}
            </div>
            {(j.state === 'done' || j.state === 'dup') && <Check size={18} color="var(--ok)" aria-label="Done" />}
          </div>
        ))}
      </div>
    </>
  );
}
