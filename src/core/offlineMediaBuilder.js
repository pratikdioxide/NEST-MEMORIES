'use client';
/* Exact client-side preview & 5x5 sprite builder used strictly when Render worker is detected OFF.
   Matches the exact server specs:
   - Preview thumbnail: max 960px long side, never upscaled, aspect preserved, crisp JPEG (video seeks ~1.2s / 0.4s / 0s).
   - Video hover sprites: exact buildSpriteBlobsInBrowser() (2s interval, 5x5 grid, JPEG 0.72).
   Uploads directly to Backblaze B2 via presigned URLs (zero bytes through Vercel), then commits keys to Neon DB. */
import { buildSpriteBlobsInBrowser } from './spriteGenerator';

const THUMB_MAX_SIDE = 960;

function fitSize(w, h) {
  const maxSide = Math.max(w, h);
  if (!maxSide || maxSide <= THUMB_MAX_SIDE) return { w: Math.max(2, Math.round(w)), h: Math.max(2, Math.round(h)) };
  const scale = THUMB_MAX_SIDE / maxSide;
  return {
    w: Math.max(2, Math.round((w * scale) / 2) * 2),
    h: Math.max(2, Math.round((h * scale) / 2) * 2),
  };
}

function canvasToJpeg(canvas, maxBytes = 1.5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const tryQuality = (qualities, idx) => {
      canvas.toBlob(
        (blob) => {
          if (!blob) return reject(new Error('Could not encode JPEG thumbnail.'));
          if (blob.size <= maxBytes || idx >= qualities.length - 1) return resolve(blob);
          tryQuality(qualities, idx + 1);
        },
        'image/jpeg',
        qualities[idx]
      );
    };
    tryQuality([0.88, 0.78, 0.68], 0);
  });
}

function loadImage(src, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const done = (err, val) => {
      signal?.removeEventListener('abort', onAbort);
      clearTimeout(timer);
      if (err) reject(err);
      else resolve(val);
    };
    const onAbort = () => {
      img.src = '';
      done(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => done(new Error('Image load timed out')), 25000);
    img.onload = () => done(null, img);
    img.onerror = () => done(new Error('Could not read image from Backblaze B2 (check CORS rule).'));
    signal?.addEventListener('abort', onAbort);
    img.src = src;
  });
}

async function makeImageThumbBlob(src, signal) {
  const img = await loadImage(src, signal);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) throw new Error('Image has invalid dimensions.');
  const out = fitSize(w, h);
  const canvas = document.createElement('canvas');
  canvas.width = out.w;
  canvas.height = out.h;
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, out.w, out.h);
  ctx.drawImage(img, 0, 0, out.w, out.h);
  return canvasToJpeg(canvas, 1.5 * 1024 * 1024);
}

async function makeVideoThumbBlob(src, durationHint, signal) {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.crossOrigin = 'anonymous';
  try {
    await new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
      const cleanup = () => {
        v.removeEventListener('loadedmetadata', onMeta);
        v.removeEventListener('error', onErr);
        signal?.removeEventListener('abort', onAbort);
        clearTimeout(t);
      };
      const onMeta = () => { cleanup(); resolve(); };
      const onErr = () => { cleanup(); reject(new Error('Could not load video from Backblaze B2 (check CORS rule).')); };
      const onAbort = () => { cleanup(); reject(new DOMException('Aborted', 'AbortError')); };
      const t = setTimeout(() => { cleanup(); reject(new Error('Video metadata timed out.')); }, 20000);
      v.addEventListener('loadedmetadata', onMeta);
      v.addEventListener('error', onErr);
      signal?.addEventListener('abort', onAbort);
      v.src = src;
      v.load();
    });

    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Number(durationHint) || 0;
    const seekAt = dur > 4 ? 1.2 : dur > 1 ? 0.4 : 0;
    await new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
      const cleanup = () => {
        v.removeEventListener('seeked', onSeek);
        v.removeEventListener('error', onErr);
        signal?.removeEventListener('abort', onAbort);
        clearTimeout(t);
      };
      const onSeek = () => { cleanup(); resolve(); };
      const onErr = () => { cleanup(); reject(new Error('Video seek failed.')); };
      const onAbort = () => { cleanup(); reject(new DOMException('Aborted', 'AbortError')); };
      const t = setTimeout(() => { cleanup(); resolve(); }, 10000);
      v.addEventListener('seeked', onSeek);
      v.addEventListener('error', onErr);
      signal?.addEventListener('abort', onAbort);
      try { v.currentTime = seekAt; } catch { cleanup(); resolve(); }
    });
    await new Promise((r) => requestAnimationFrame(r));

    const w = v.videoWidth || 0;
    const h = v.videoHeight || 0;
    if (!w || !h) throw new Error('Video has invalid dimensions.');
    const out = fitSize(w, h);
    const canvas = document.createElement('canvas');
    canvas.width = out.w;
    canvas.height = out.h;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, out.w, out.h);
    ctx.drawImage(v, 0, 0, out.w, out.h);
    return canvasToJpeg(canvas, 2 * 1024 * 1024);
  } finally {
    v.pause();
    v.removeAttribute('src');
    v.load();
  }
}

async function putPresigned({ scope, photoId, sheetIndex, accountId, blob, signal }) {
  const r = await fetch('/api/media/b2-presign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      scope,
      photoId,
      sheetIndex,
      accountId,
      kind: 'image',
      mime: 'image/jpeg',
      size: blob.size,
      name: scope === 'sprites' ? `sheet_${sheetIndex}.jpg` : 'thumb.jpg',
    }),
    signal,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j?.enabled || !j?.uploadUrl || !j?.key) {
    throw new Error(j?.error || 'Could not get Backblaze B2 upload URL.');
  }
  const put = await fetch(j.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': j.contentType || 'image/jpeg' },
    body: blob,
    signal,
  });
  if (!put.ok) throw new Error(`Backblaze B2 upload failed (${put.status}).`);
  return { key: j.key, accountId: j.accountId || accountId };
}

async function commitQueue(payload, signal) {
  const r = await fetch('/api/worker/browser-queue', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(j?.error || j?.reason || 'Could not save metadata.');
    err.status = r.status;
    err.reason = j?.reason || '';
    throw err;
  }
  return j;
}

/**
 * Processes one pending B2 item (exact 960px preview + exact 5x5 sprite sheets for videos)
 * strictly from the browser and saves directly into Backblaze B2 + Neon DB.
 */
export async function processOfflineQueueItem(item, { signal, onStage } = {}) {
  if (!item?.id || !item?.readUrl) throw new Error('Missing item URL.');

  if (item.needsThumb) {
    onStage?.({ stage: 'making preview', pct: 10 });
    const thumbBlob = item.kind === 'video'
      ? await makeVideoThumbBlob(item.readUrl, item.duration, signal)
      : await makeImageThumbBlob(item.readUrl, signal);
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    onStage?.({ stage: 'uploading preview to B2', pct: 70 });
    const up = await putPresigned({
      scope: 'thumbs',
      photoId: item.id,
      accountId: item.b2Account,
      blob: thumbBlob,
      signal,
    });
    await commitQueue({ id: item.id, action: 'save-thumb', b2ThumbKey: up.key, b2Account: up.accountId }, signal);
    onStage?.({ stage: 'preview saved', pct: 100 });
  }

  if (item.kind === 'video' && item.needsSprites) {
    onStage?.({ stage: 'making 5×5 sprite frames', pct: 0 });
    const built = await buildSpriteBlobsInBrowser({
      src: item.readUrl,
      durationHint: item.duration,
      crossOrigin: 'anonymous',
      signal,
      onProgress: (p) => onStage?.({ stage: 'making 5×5 sprite frames', pct: p }),
    });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (!built) throw new Error('Could not decode video frames in this browser.');

    if (built.mode === 'poster') {
      await commitQueue({ id: item.id, action: 'save-poster-only', reason: built.reason || 'short' }, signal);
      onStage?.({ stage: 'short clip (poster only)', pct: 100 });
      return;
    }

    const sheetsWithKeys = [];
    for (let i = 0; i < built.blobs.length; i += 1) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const pct = Math.round(((i + 1) / built.blobs.length) * 100);
      onStage?.({ stage: `uploading sprite ${i + 1}/${built.blobs.length} to B2`, pct });
      const up = await putPresigned({
        scope: 'sprites',
        photoId: item.id,
        sheetIndex: i,
        accountId: item.b2Account,
        blob: built.blobs[i],
        signal,
      });
      const s = built.index.sheets[i];
      sheetsWithKeys.push({ ...s, b2Key: up.key, b2Account: up.accountId });
    }

    await commitQueue(
      {
        id: item.id,
        action: 'save-sprites',
        b2Account: item.b2Account,
        meta: { ...built.index, sheets: sheetsWithKeys },
      },
      signal
    );
    onStage?.({ stage: 'sprites saved', pct: 100 });
  }
}
