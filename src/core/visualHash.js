'use client';
import { FINE_H, FINE_W, HASH_H, HASH_W, grayGridFromRGBA, isHash, makeFingerprint } from './similarity.mjs';

/* Browser side of the duplicate "deep scan": loads each preview (thumbnail) once, shrinks it on a canvas and turns it into an 80-character fingerprint (64-bit coarse + 256-bit fine).
   Fingerprints are cached on this device (id + edit version), so every photo is only ever scanned one time. Nothing is uploaded. */

const CACHE_KEY = 'nest:dup-hash:v2';
const SAMPLE = 4; // draw at 4x the fine grid first, then box-average, so big thumbnails do not alias

export function readHashCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
    const m = new Map();
    for (const [k, v] of Object.entries(raw || {})) if (isHash(v)) m.set(k, v);
    return m;
  } catch {
    return new Map();
  }
}

export function writeHashCache(map) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(map)));
  } catch { /* storage full: the scan still works, it just will not be remembered */ }
}

/* Cache key: changes when a photo is edited (its picture changed). */
export const hashKey = (p) => `${p.id}:${p.ev || 0}`;

function loadImage(src, timeout = 20000) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const t = setTimeout(() => { img.src = ''; reject(new Error('timeout')); }, timeout);
    img.onload = () => { clearTimeout(t); resolve(img); };
    img.onerror = () => { clearTimeout(t); reject(new Error('load')); };
    img.decoding = 'async';
    img.src = src;
  });
}

export async function fingerprintOf(src) {
  const img = await loadImage(src);
  const W = FINE_W * SAMPLE;
  const H = FINE_H * SAMPLE;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, W, H);
  const { data } = ctx.getImageData(0, 0, W, H);
  return makeFingerprint(grayGridFromRGBA(data, W, H, HASH_W, HASH_H), grayGridFromRGBA(data, W, H, FINE_W, FINE_H));
}

/* Scans `photos` (only ones with a preview and not yet in `cache`), a few at a time.
   onProgress(done, total) after each; stops early if signal is aborted. Returns the updated cache Map (also saved to this device). */
export async function scanFingerprints(photos, cache, { concurrency = 6, onProgress, signal } = {}) {
  const todo = photos.filter((p) => (p.thumb || p.kind !== 'video') && !cache.has(hashKey(p)));
  const total = todo.length;
  let done = 0;
  let next = 0;
  const worker = async () => {
    while (next < todo.length && !signal?.aborted) {
      const p = todo[next];
      next += 1;
      try {
        cache.set(hashKey(p), await fingerprintOf(p.thumb || p.src));
      } catch { /* unreadable preview: skip it, it just will not be matched visually */ }
      done += 1;
      onProgress?.(done, total);
      if (done % 150 === 0) writeHashCache(cache);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));
  writeHashCache(cache);
  return cache;
}
