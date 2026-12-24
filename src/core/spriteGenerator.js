'use client';
/* Client-side progressive video sprite sheet generator + IndexedDB cache.
   - Zero server CPU load: generates 5x5 (25-frame) JPEG sprite grids at 2s intervals in browser
   - Checks IndexedDB cache first (instant revisit) -> Server saved sprites -> Progressive generation
   - Strictly keeps Private Vault videos in memory only (never persisted to IndexedDB or server) */

import { buildSpriteIndex } from './videoSprites.mjs';
import { shouldGenerateInBrowser } from './mediaPolicy.mjs';

const DB_NAME = 'nest-video-sprites-v1';
const STORE_NAME = 'sprites';
const MAX_CACHED_VIDEOS = 40;

// In-memory cache for current tab session (also holds vaulted video sprites temporarily)
const memCache = new Map(); // cacheKey -> { index, objectUrls: string[], complete: boolean }

function openSpriteDB() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('ts', 'ts');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readIdbSprites(cacheKey) {
  const db = await openSpriteDB();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(cacheKey);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeIdbSprites(cacheKey, meta, blobs) {
  const db = await openSpriteDB();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put({ id: cacheKey, ts: Date.now(), meta, blobs });
    // Evict oldest entries if exceeding MAX_CACHED_VIDEOS
    const idx = store.index('ts');
    const allReq = idx.getAllKeys();
    allReq.onsuccess = () => {
      const keys = allReq.result || [];
      if (keys.length > MAX_CACHED_VIDEOS) {
        const remove = keys.slice(0, keys.length - MAX_CACHED_VIDEOS);
        for (const k of remove) store.delete(k);
      }
    };
  } catch {
    // Ignore storage quota errors gracefully
  }
}

function hydrateFromBlobs(meta, blobs) {
  const urls = blobs.map((b) => (b ? URL.createObjectURL(b) : null));
  const sheets = meta.sheets.map((s, i) => ({ ...s, url: urls[i] || null }));
  return { index: { ...meta, sheets }, objectUrls: urls.filter(Boolean) };
}

function seekVideo(video, timeSec, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    let done = false;
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
      clearTimeout(timer);
    };
    const onSeeked = () => { if (done) return; done = true; cleanup(); resolve(); };
    const onError = () => { if (done) return; done = true; cleanup(); reject(new Error('seek-failed')); };
    const onAbort = () => { if (done) return; done = true; cleanup(); reject(new DOMException('Aborted', 'AbortError')); };
    const timer = setTimeout(() => { if (done) return; done = true; cleanup(); reject(new Error('seek-timeout')); }, 12000);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    signal?.addEventListener('abort', onAbort);
    try {
      video.currentTime = timeSec;
    } catch (e) {
      done = true;
      cleanup();
      reject(e);
    }
  });
}

function loadVideoMetadata(video, src, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
    let done = false;
    const cleanup = () => {
      video.removeEventListener('loadedmetadata', onMeta);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
      clearTimeout(timer);
    };
    const onMeta = () => { if (done) return; done = true; cleanup(); resolve(); };
    const onError = () => { if (done) return; done = true; cleanup(); reject(new Error('meta-failed')); };
    const onAbort = () => { if (done) return; done = true; cleanup(); reject(new DOMException('Aborted', 'AbortError')); };
    const timer = setTimeout(() => { if (done) return; done = true; cleanup(); reject(new Error('meta-timeout')); }, 15000);
    video.addEventListener('loadedmetadata', onMeta);
    video.addEventListener('error', onError);
    signal?.addEventListener('abort', onAbort);
    video.src = src;
    video.load();
  });
}

function canvasToJpeg(canvas, quality = 0.72) {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/jpeg', quality));
}

/* Asks the server for this video's sheets AND whether the Video previews switch is ON.
   Returns { index, enabled, building }: index is the sheets (or { mode: 'poster' }) when they exist;
   enabled is true / false, or null when the server could not be asked; building is true while the server is actively rebuilding rotated sprites. */
async function fetchServerSprites(photoId, version, signal) {
  if (!photoId) return { index: null, enabled: null, building: false, browserAllowed: false };
  try {
    const q = version ? `?v=${encodeURIComponent(version)}` : '';
    const res = await fetch(`/api/media/${encodeURIComponent(photoId)}/sprites${q}`, { signal, cache: 'no-store' });
    if (!res.ok) return { index: null, enabled: null, building: false, browserAllowed: false };
    const data = await res.json();
    if (data?.ready && data.mode === 'poster') return { index: { mode: 'poster', reason: data.reason || 'short' }, enabled: true, building: false, browserAllowed: false };
    if (data?.ready && data.index?.sheets?.length && data.index?.cues?.length) return { index: data.index, enabled: true, building: false, browserAllowed: false };
    return {
      index: null,
      enabled: typeof data?.enabled === 'boolean' ? data.enabled : null,
      building: Boolean(data?.building),
      browserAllowed: Boolean(data?.browserAllowed),
    };
  } catch {
    return { index: null, enabled: null, building: false, browserAllowed: false };
  }
}

async function uploadSpritesToServer(photoId, index, blobs) {
  if (!photoId || !index || !blobs?.length || blobs.length > 12) return;
  try {
    const fd = new FormData();
    const cleanSheets = index.sheets.map(({ url, ...rest }) => rest);
    fd.append('meta', JSON.stringify({ ...index, sheets: cleanSheets }));
    blobs.forEach((blob, i) => {
      if (blob) fd.append(`sheet_${i}`, blob, `nest-sprite-${photoId}-${i}.jpg`);
    });
    await fetch(`/api/media/${encodeURIComponent(photoId)}/sprites`, {
      method: 'POST',
      body: fd,
    });
  } catch {
    // Best-effort server cache; IndexedDB already has the sprites locally
  }
}

/**
 * Load or progressively build 2-second 5x5 sprite sheets for a video.
 * Existing sheets are always used; NEW ones are only built while the Video previews switch is ON.
 * Calls `onUpdate({ index, progress, ready })` as each sheet finishes so hover previews
 * light up progressively without ever blocking playback or overloading the server.
 */
export async function loadOrBuildSprites({ photoId, src, version = 0, durationHint, size = 0, allowBrowser = false, isVaulted = false, signal, onUpdate }) {
  if (!src || typeof document === 'undefined') return null;
  const verSuffix = version ? `:e${version}` : '';
  const cacheKey = photoId ? `v1:${photoId}${verSuffix}` : `url:${src}`;

  // 1. Instant hit from active memory cache
  const memHit = memCache.get(cacheKey);
  if (memHit?.complete && memHit.index) {
    onUpdate?.({ index: memHit.index, progress: 1, ready: true });
    return memHit.index;
  }

  // 2. Non-vaulted: check IndexedDB first (zero network, instant)
  if (!isVaulted && photoId) {
    const idbHit = await readIdbSprites(cacheKey);
    if (signal?.aborted) return null;
    if (idbHit?.meta && Array.isArray(idbHit.blobs) && idbHit.blobs.length) {
      const hydrated = hydrateFromBlobs(idbHit.meta, idbHit.blobs);
      memCache.set(cacheKey, { index: hydrated.index, objectUrls: hydrated.objectUrls, complete: true });
      onUpdate?.({ index: hydrated.index, progress: 1, ready: true });
      return hydrated.index;
    }
  }

  // 3. Existing sheets on the server (made on Render or cached from > 500 MB PC generation), and policy flags
  let enabled = null;
  let serverBrowserAllowed = false;
  if (photoId) {
    let server = await fetchServerSprites(photoId, version, signal);
    if (signal?.aborted) return null;
    // If the server is actively rebuilding rotated sprites right now, wait briefly and pick them up live instead of duplicating work
    for (let attempt = 0; !server.index && server.building && attempt < 12; attempt += 1) {
      await new Promise((r) => setTimeout(r, 2500));
      if (signal?.aborted) return null;
      server = await fetchServerSprites(photoId, version, signal);
      if (signal?.aborted) return null;
    }
    enabled = server.enabled;
    serverBrowserAllowed = Boolean(server.browserAllowed);
    if (server.index) {
      if (!isVaulted) memCache.set(cacheKey, { index: server.index, objectUrls: [], complete: true });
      onUpdate?.({ index: server.index, progress: 1, ready: true });
      return server.index;
    }
  }

  // Rule: previews & sprites for videos <= 500 MB are generated strictly on Render, NOT in the browser.
  // Only videos > 500 MB (or explicit allowBrowser on > 500 MB items) may run browser generation.
  const canRunInBrowser = shouldGenerateInBrowser(size) || serverBrowserAllowed || (allowBrowser && shouldGenerateInBrowser(size));
  if (enabled !== true || !canRunInBrowser) return null;

  // 4. Generate 5x5 (25-frame) sprite sheets progressively in the browser (zero server CPU)
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.crossOrigin = 'use-credentials';

  const blobs = [];
  const createdUrls = [];

  try {
    await loadVideoMetadata(v, src, signal);
    if (signal?.aborted) return null;

    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Number(durationHint) || 0;
    if (dur <= 0 || !v.videoWidth || !v.videoHeight) return null;
    if (dur < 2.2) {
      const posterOnly = { mode: 'poster', reason: 'short', duration: dur };
      if (!isVaulted) memCache.set(cacheKey, { index: posterOnly, objectUrls: [], complete: true });
      onUpdate?.({ index: posterOnly, progress: 1, ready: true });
      return posterOnly;
    }

    const baseIndex = buildSpriteIndex(dur, { videoW: v.videoWidth, videoH: v.videoHeight });
    if (!baseIndex) return null;

    const workingSheets = baseIndex.sheets.map((s) => ({ ...s }));
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;

    let doneFrames = 0;
    for (let s = 0; s < workingSheets.length; s += 1) {
      if (signal?.aborted) return null;
      const sheet = workingSheets[s];
      canvas.width = sheet.width;
      canvas.height = sheet.height;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, sheet.width, sheet.height);

      for (let i = sheet.startIdx; i <= sheet.endIdx; i += 1) {
        if (signal?.aborted) return null;
        const cue = baseIndex.cues[i];
        try {
          await seekVideo(v, cue.captureAt, signal);
          if (signal?.aborted) return null;
          await new Promise((r) => requestAnimationFrame(r));
          if (signal?.aborted) return null;
          ctx.drawImage(v, cue.x, cue.y, baseIndex.tileW, baseIndex.tileH);
        } catch (err) {
          if (err?.name === 'AbortError') return null;
          // Skip unreadable frame gracefully and continue building remaining frames
        }
        doneFrames += 1;
        // Yield briefly to keep main playback & UI 60fps silky-smooth
        await new Promise((r) => setTimeout(r, 12));
      }

      const blob = await canvasToJpeg(canvas, 0.72);
      if (signal?.aborted) return null;
      blobs[s] = blob;
      if (blob) {
        const url = URL.createObjectURL(blob);
        createdUrls.push(url);
        workingSheets[s] = { ...sheet, url };
      }

      const snapshotIndex = { ...baseIndex, sheets: workingSheets.map((x) => ({ ...x })) };
      onUpdate?.({
        index: snapshotIndex,
        progress: Math.min(1, doneFrames / baseIndex.frameCount),
        ready: s === workingSheets.length - 1,
      });
    }

    const finalIndex = { ...baseIndex, sheets: workingSheets };
    // Never keep vaulted sprites cached globally across lock/unlock boundaries
    if (!isVaulted) {
      memCache.set(cacheKey, { index: finalIndex, objectUrls: createdUrls, complete: true });
      if (photoId && blobs.every(Boolean)) {
        const cleanMeta = { ...finalIndex, sheets: finalIndex.sheets.map(({ url, ...rest }) => rest) };
        writeIdbSprites(cacheKey, cleanMeta, blobs);
        // Fire-and-forget server save so other devices get instant thumbnails too
        uploadSpritesToServer(photoId, finalIndex, blobs);
      }
    }
    return finalIndex;
  } catch (err) {
    if (err?.name !== 'AbortError') {
      // Video couldn't decode sprites (e.g. unsupported codec); player still works cleanly
    }
    return null;
  } finally {
    v.pause();
    v.removeAttribute('src');
    v.load();
    if (signal?.aborted || isVaulted) {
      // Only revoke immediately if aborted; for vaulted, caller revokes on unmount
      if (signal?.aborted) {
        for (const u of createdUrls) URL.revokeObjectURL(u);
      }
    }
  }
}

export function revokeVaultSpriteUrls(index) {
  if (!index?.sheets) return;
  for (const s of index.sheets) {
    if (typeof s.url === 'string' && s.url.startsWith('blob:')) {
      URL.revokeObjectURL(s.url);
    }
  }
}

/**
 * Generates exact 5x5 JPEG sprite sheets (2s interval, quality 0.72) directly from a video URL
 * without saving to server yet — used by the admin offline queue when Render is OFF.
 * Returns { mode: 'poster', reason: 'short' } | { mode: 'sheets', index, blobs } | null.
 */
export async function buildSpriteBlobsInBrowser({ src, durationHint = 0, crossOrigin = 'anonymous', signal, onProgress }) {
  if (!src || typeof document === 'undefined') return null;
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.crossOrigin = crossOrigin;
  try {
    await loadVideoMetadata(v, src, signal);
    if (signal?.aborted) return null;

    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Number(durationHint) || 0;
    if (dur <= 0 || !v.videoWidth || !v.videoHeight) return null;
    if (dur < 2.2) return { mode: 'poster', reason: 'short', duration: dur };

    const baseIndex = buildSpriteIndex(dur, { videoW: v.videoWidth, videoH: v.videoHeight });
    if (!baseIndex) return null;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;

    const blobs = [];
    let doneFrames = 0;
    for (let s = 0; s < baseIndex.sheets.length; s += 1) {
      if (signal?.aborted) return null;
      const sheet = baseIndex.sheets[s];
      canvas.width = sheet.width;
      canvas.height = sheet.height;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, sheet.width, sheet.height);

      for (let i = sheet.startIdx; i <= sheet.endIdx; i += 1) {
        if (signal?.aborted) return null;
        const cue = baseIndex.cues[i];
        try {
          await seekVideo(v, cue.captureAt, signal);
          if (signal?.aborted) return null;
          await new Promise((r) => requestAnimationFrame(r));
          if (signal?.aborted) return null;
          ctx.drawImage(v, cue.x, cue.y, baseIndex.tileW, baseIndex.tileH);
        } catch (err) {
          if (err?.name === 'AbortError') return null;
        }
        doneFrames += 1;
        onProgress?.(Math.min(100, Math.round((doneFrames / baseIndex.frameCount) * 100)));
        await new Promise((r) => setTimeout(r, 12));
      }

      const blob = await canvasToJpeg(canvas, 0.72);
      if (signal?.aborted) return null;
      if (!blob) return null;
      blobs.push(blob);
    }

    return { mode: 'sheets', index: baseIndex, blobs };
  } catch (err) {
    if (err?.name === 'AbortError') return null;
    throw err;
  } finally {
    v.pause();
    v.removeAttribute('src');
    v.load();
  }
}
