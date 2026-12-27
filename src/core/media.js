/* Browser side of uploads:
   - Rule: media <= 500 MB does NOT generate preview images or video posters in the browser (Render builds them).
   - Only files > 500 MB fall back to browser-side preview/poster generation.
   - Prefers direct Backblaze B2 presigned PUT uploads (zero bytes through Vercel/Render); falls back to /api/media/upload when B2 is not configured. */
import { isAllowedUploadMime, MAX_UPLOAD_BYTES, shouldGenerateInBrowser } from './mediaPolicy.mjs';
import { isZipFile, mimeFromMediaName } from './zipExtract.mjs';

export const MAX_BYTES = MAX_UPLOAD_BYTES; // 2 GB (Telegram's limit per file)
export const isZip = isZipFile;
export const isVideo = (f) => (f?.type || '').startsWith('video/') || /\.(mp4|m4v|mov|webm|mkv|3gp|avi)$/i.test(f?.name || '');
export const isImage = (f) => (f?.type || '').startsWith('image/') || /\.(jpe?g|png|gif|webp|avif|heic|heif|bmp|tiff?)$/i.test(f?.name || '');

/* Normalize empty or non-standard browser MIME types (e.g. .mkv as application/x-matroska, .heic as '') using filename extension. */
export function resolveUploadMime(file, video = false) {
  const raw = String(file?.type || '').trim().toLowerCase().split(';')[0];
  if (isAllowedUploadMime(raw) && raw !== 'application/octet-stream') return raw;
  const byName = mimeFromMediaName(file?.name || '');
  if (byName && isAllowedUploadMime(byName)) return byName;
  return video ? 'video/mp4' : 'image/jpeg';
}

const toBlob = (canvas, type, q) => new Promise((res) => canvas.toBlob((b) => res(b), type, q));

function drawScaled(source, sw, sh, max) {
  const scale = Math.min(1, max / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(source, 0, 0, w, h);
  return { canvas: c, w, h };
}

async function loadImage(file) {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  } finally { URL.revokeObjectURL(url); }
}

/* Read image dimensions cleanly. Preview thumbnail is skipped for <= 500 MB so Render builds it. */
export async function prepareImage(file) {
  const mime = resolveUploadMime(file, false);
  const makeInBrowser = shouldGenerateInBrowser(file.size);
  try {
    const img = await loadImage(file);
    const w = img.naturalWidth, h = img.naturalHeight;
    const thumb = makeInBrowser
      ? await toBlob(drawScaled(img, w, h, 320).canvas, 'image/jpeg', 0.72)
      : null;
    return { main: file, mime, name: file.name, w, h, thumb };
  } catch (e) {
    return { main: file, mime, name: file.name, w: 1600, h: 1200, thumb: null };
  }
}

/* A poster frame, the size and the length of a video, read in the browser. Used only for > 500 MB videos. */
export function grabPoster(src, timeout = 15000) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'auto'; v.muted = true; v.playsInline = true;
    let done = false;
    const finish = (val) => { if (done) return; done = true; clearTimeout(timer); v.removeAttribute('src'); v.load(); resolve(val); };
    const timer = setTimeout(() => finish(null), timeout);
    v.onerror = () => finish(null);
    v.onloadedmetadata = () => { v.currentTime = Number.isFinite(v.duration) && v.duration > 0 ? Math.min(1, v.duration / 2) : 0.1; };
    v.onseeked = async () => {
      try {
        const W = v.videoWidth, H = v.videoHeight;
        if (!W || !H) return finish(null);
        const thumb = await toBlob(drawScaled(v, W, H, 640).canvas, 'image/jpeg', 0.74);
        finish(thumb ? { w: W, h: H, duration: Number.isFinite(v.duration) ? v.duration : null, thumb } : null);
      } catch (e) { finish(null); }
    };
    v.src = src;
  });
}

/* Lightweight video metadata read (w, h, duration) without decoding a poster frame in the browser. */
function readVideoMeta(src, timeout = 12000) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata'; v.muted = true; v.playsInline = true;
    let done = false;
    const finish = (val) => { if (done) return; done = true; clearTimeout(timer); v.removeAttribute('src'); v.load(); resolve(val); };
    const timer = setTimeout(() => finish(null), timeout);
    v.onerror = () => finish(null);
    v.onloadedmetadata = () => {
      finish({
        w: v.videoWidth || 1280,
        h: v.videoHeight || 720,
        duration: Number.isFinite(v.duration) && v.duration > 0 ? v.duration : null,
        thumb: null,
      });
    };
    v.src = src;
  });
}

/* Sharp 960 px poster frame made in a PC browser for large (> 500 MB) videos that the server skips. */
export function grabSharpPoster(src, { maxSide = 960, quality = 0.88, timeout = 60000, onProgress } = {}) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'auto';
    v.muted = true;
    v.playsInline = true;
    v.crossOrigin = 'use-credentials';
    let done = false;
    const finish = (val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      v.pause();
      v.removeAttribute('src');
      v.load();
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), timeout);
    onProgress?.(15);
    v.onerror = () => finish(null);
    v.onloadedmetadata = () => {
      onProgress?.(40);
      const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
      const target = dur > 4 ? 1.2 : dur > 1 ? 0.4 : 0.05;
      try { v.currentTime = target; } catch { finish(null); }
    };
    v.onseeked = async () => {
      try {
        onProgress?.(70);
        await new Promise((r) => requestAnimationFrame(r));
        const W = v.videoWidth, H = v.videoHeight;
        if (!W || !H) return finish(null);
        const { canvas } = drawScaled(v, W, H, maxSide);
        let thumb = await toBlob(canvas, 'image/jpeg', quality);
        if (thumb && thumb.size > 1.8 * 1024 * 1024) {
          thumb = await toBlob(canvas, 'image/jpeg', 0.76);
        }
        onProgress?.(85);
        finish(thumb ? { w: W, h: H, duration: Number.isFinite(v.duration) ? v.duration : null, thumb } : null);
      } catch {
        finish(null);
      }
    };
    v.src = src;
    v.load();
  });
}

/* Just the length (seconds) of a video, from its metadata. null if the browser can't read it. */
export function readDuration(src, timeout = 20000) {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata'; v.muted = true;
    let done = false;
    const finish = (val) => { if (done) return; done = true; clearTimeout(timer); v.removeAttribute('src'); v.load(); resolve(val); };
    const timer = setTimeout(() => finish(null), timeout);
    v.onerror = () => finish(null);
    v.onloadedmetadata = () => finish(Number.isFinite(v.duration) && v.duration > 0 ? v.duration : null);
    v.src = src;
  });
}

/* Video: stored untouched. Only > 500 MB videos grab a poster frame in the browser; <= 500 MB rely on Render. */
export async function prepareVideo(file) {
  const fallback = { main: file, mime: resolveUploadMime(file, true), name: file.name, w: 1280, h: 720, duration: null, thumb: null };
  const makeInBrowser = shouldGenerateInBrowser(file.size);
  const url = URL.createObjectURL(file);
  try {
    const r = makeInBrowser ? await grabPoster(url, 15000) : await readVideoMeta(url, 12000);
    return r ? { ...fallback, ...r } : fallback;
  } finally { URL.revokeObjectURL(url); }
}

const PART = 24 * 1024 * 1024; // each request carries at most this much (fallback Telegram path)

function putDirectXhr(url, blob, contentType, onPct) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    if (contentType) xhr.setRequestHeader('Content-Type', contentType);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onPct) onPct(Math.min(99, Math.round((e.loaded / e.total) * 100)));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Direct upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error('B2 direct upload blocked by CORS. Open Settings → Storage and click "Enable CORS".'));
    xhr.send(blob);
  });
}

/* Tries direct browser -> Backblaze B2 upload via presigned URL (zero bytes through Vercel/Render).
   Returns null when B2 is not configured so callers seamlessly fall back to /api/media/upload. */
async function tryUploadDirectB2({ main, name, mime, video, thumb, as, vault, onPct }) {
  let presign;
  try {
    const r = await fetch('/api/media/b2-presign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        mime,
        size: main.size,
        kind: video ? 'video' : 'image',
        scope: 'media',
        as: as || undefined,
        vault: Boolean(vault),
      }),
    });
    presign = await r.json().catch(() => ({}));
    if (r.status === 401) throw Object.assign(new Error(presign?.error || 'Not signed in.'), { fatal: true });
    if (r.status === 507 || presign?.allFull) {
      throw Object.assign(
        new Error(presign?.error || `All Backblaze B2 accounts are full. Add ${presign?.nextSlotPrefix || 'B2_2_'}* in Vercel & Render env.`),
        { fatal: true, allFull: true }
      );
    }
    if (r.status === 400 && (main.size <= 0 || main.size > MAX_BYTES)) {
      throw Object.assign(new Error(presign?.error || 'File must be between 1 byte and 2 GB.'), { fatal: true });
    }
    if (!presign?.enabled || !presign?.uploadUrl || !presign?.key) return null;
  } catch (e) {
    if (e?.fatal) throw e;
    return null;
  }

  const accountId = presign.accountId || 'b2_1';
  const mainShare = thumb ? 0.92 : 1;
  await putDirectXhr(presign.uploadUrl, main, presign.contentType || mime, (x) => onPct && onPct(x * mainShare));

  let b2ThumbKey = null;
  if (thumb) {
    try {
      const tr = await fetch('/api/media/b2-presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'thumb.jpg',
          mime: 'image/jpeg',
          size: thumb.size,
          kind: 'image',
          scope: 'thumbs',
          accountId,
          as: as || undefined,
          vault: Boolean(vault),
        }),
      });
      const tp = await tr.json().catch(() => ({}));
      if (tp?.enabled && tp?.uploadUrl && tp?.key) {
        await putDirectXhr(tp.uploadUrl, thumb, tp.contentType || 'image/jpeg');
        b2ThumbKey = tp.key;
      }
    } catch (_) {
      // Optional browser thumb for >500 MB failed; main file is already safely in B2
    }
  }
  onPct && onPct(100);
  return { b2Key: presign.key, b2Account: accountId, b2ThumbKey };
}

/* Fallback path: sends bytes in 24 MB parts to /api/media/upload -> Telegram. */
async function sendBlob(blob, name, mime, onPct, extra = '') {
  const uploadId = Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  let up = 0, tg = 0;
  const report = () => onPct && onPct(Math.min(99, Math.round(up * 0.5 + tg * 0.5)));
  const poll = blob.size > 2 * 1024 * 1024
    ? setInterval(async () => {
        try { const r = await fetch(`/api/media/progress/${uploadId}`, { cache: 'no-store' }); const d = await r.json(); tg = d.pct || 0; report(); } catch (e) {}
      }, 900)
    : null;

  const putPart = (slice, offset, last, onBytes) => new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/media/upload?uploadId=${uploadId}&name=${encodeURIComponent(name)}&offset=${offset}&last=${last ? 1 : 0}${extra}`);
    xhr.setRequestHeader('Content-Type', mime || 'application/octet-stream');
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onBytes(e.loaded); };
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch (e) {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(Object.assign(new Error(data.error || `Upload failed (${xhr.status})`), { fatal: xhr.status >= 400 && xhr.status < 500 }));
    };
    xhr.onerror = () => reject(new Error('No connection while uploading.'));
    xhr.send(slice);
  });

  try {
    const total = blob.size;
    let offset = 0;
    let result = {};
    do {
      const end = Math.min(total, offset + PART);
      const last = end >= total;
      let attempt = 0;
      for (;;) {
        try {
          result = await putPart(blob.slice(offset, end), offset, last, (loaded) => { up = ((offset + loaded) / total) * 100; report(); });
          break;
        } catch (e) {
          if (e.fatal || ++attempt >= 3) throw e;
          await new Promise((r) => setTimeout(r, 800 * attempt)); // brief pause, then retry this part
        }
      }
      up = (end / total) * 100; report();
      offset = end;
    } while (offset < total);
    if (!result.msgId) throw new Error('Upload failed.');
    onPct && onPct(100);
    return result;
  } finally {
    if (poll) clearInterval(poll);
  }
}

/* Prepares and uploads one file. Uses direct Backblaze B2 when enabled; falls back to Telegram server upload otherwise. */
export async function uploadMedia(file, onPct, opts = {}) {
  const video = isVideo(file);
  const preferB2 = opts.preferB2 !== false;
  const asQ = opts.as ? `&as=${encodeURIComponent(opts.as)}` : ''; // secret login-page upload: no session, goes to this person's lobby
  const p = video ? await prepareVideo(file) : await prepareImage(file);

  if (preferB2) {
    const direct = await tryUploadDirectB2({
      main: p.main,
      name: p.name,
      mime: p.mime,
      video,
      thumb: p.thumb,
      as: opts.as,
      vault: Boolean(opts.vault),
      onPct,
    });
    if (direct?.b2Key) {
      return {
        tgMsgId: 0,
        thumbMsgId: null,
        b2Key: direct.b2Key,
        b2Account: direct.b2Account || 'b2_1',
        b2ThumbKey: direct.b2ThumbKey || null,
        kind: video ? 'video' : 'image',
        mime: p.mime,
        name: p.name,
        size: p.main.size,
        w: p.w,
        h: p.h,
        duration: p.duration ?? null,
      };
    }
  }

  const mainShare = p.thumb ? 0.92 : 1;
  const extra = (video ? `&video=1&w=${p.w || 0}&h=${p.h || 0}&dur=${p.duration || 0}` : '') + asQ;
  const thumbJob = p.thumb ? sendBlob(p.thumb, 'preview.jpg', 'image/jpeg', undefined, asQ).then((r) => r.msgId).catch(() => null) : Promise.resolve(null);
  let uploaded;
  try {
    uploaded = await sendBlob(p.main, p.name, p.mime, (x) => onPct && onPct(x * mainShare), extra);
  } catch (e) { thumbJob.catch(() => {}); throw e; }
  const thumbMsgId = await thumbJob;
  onPct && onPct(100);
  return { tgMsgId: uploaded.msgId, thumbMsgId, kind: video ? 'video' : 'image', mime: p.mime, name: p.name, size: p.main.size, w: p.w, h: p.h, duration: p.duration ?? null };
}

/* Uploads several files at once (default 3 at a time). Results come back in the same order as `files`. */
export async function uploadMany(files, { limit = 3, as, vault, preferB2, onState, onPct } = {}) {
  const res = new Array(files.length);
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const i = next++;
      onState && onState(i, 'live');
      try {
        res[i] = {
          ok: true,
          value: await uploadMedia(files[i], (x) => onPct && onPct(i, Math.round(x)), {
            ...(as ? { as } : {}),
            ...(vault ? { vault: true } : {}),
            ...(preferB2 === false ? { preferB2: false } : {}),
          }),
        };
        onState && onState(i, 'done');
      } catch (e) {
        res[i] = { ok: false, error: (e && e.message) || 'Upload failed.' };
        onState && onState(i, 'fail');
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, files.length) }, worker));
  return res;
}

/* Uploads a preview image on its own (used to give an existing > 500 MB video the poster it was missing). Returns the message id. */
export const uploadThumb = (blob) => sendBlob(blob, 'preview.jpg', 'image/jpeg').then((r) => r.msgId);