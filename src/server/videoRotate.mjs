/* Pure ffmpeg server-side video rotation engine (no database, no Telegram), so it can be unit-tested standalone.
   - Reads existing video dimensions, duration, and rotation metadata (displaymatrix / legacy rotate tag).
   - For MP4 / MOV / M4V containers: applies fast lossless display-rotation metadata copy (zero quality loss, sub-second).
   - For non-MP4 containers (WebM, MKV, AVI, etc.) or if stream copy fails: falls back to clean libx264 transpose re-encode.
   - Generates a fresh rotated poster thumbnail via thumbBuild.mjs so thumbnails match immediately. */
import fs from 'fs';
import path from 'path';
import { runFfmpeg } from './spriteBuild.mjs';
import { makeThumb } from './thumbBuild.mjs';

const COPY_EXTS = new Set(['.mp4', '.mov', '.m4v']);
const COPY_MIMES = new Set(['video/mp4', 'video/quicktime', 'video/x-m4v']);

/* Normalizes user-requested clockwise degrees into 0, 90, 180, or 270. */
export function normalizeRotateDegrees(deg) {
  const n = Number(deg);
  if (!Number.isFinite(n)) return 0;
  const snapped = Math.round(n / 90) * 90;
  if (Math.abs(n - snapped) > 0.01) return 0;
  return ((snapped % 360) + 360) % 360;
}

/* Parses coded width, height, duration, and existing clockwise display rotation from `ffmpeg -i` stderr. */
export function parseVideoMeta(stderr = '') {
  const s = String(stderr || '');
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s);
  const v = /Video:.*?,\s*(\d{2,5})x(\d{2,5})/.exec(s);

  // FFmpeg 7+ reports `displaymatrix: rotation of -90.00 degrees` (CCW angle, so CW = -angle).
  // Older files/outputs may also contain metadata `rotate : 90` (CW angle).
  let existingCw = 0;
  const dm = /displaymatrix:\s*rotation of\s*([+-]?\d+(?:\.\d+)?)\s*degrees/i.exec(s);
  if (dm) {
    existingCw = normalizeRotateDegrees(-Number(dm[1]));
  } else {
    const rm = /^\s*rotate\s*:\s*([+-]?\d+)/im.exec(s);
    if (rm) existingCw = normalizeRotateDegrees(Number(rm[1]));
  }

  const rawW = v ? Number(v[1]) : 0;
  const rawH = v ? Number(v[2]) : 0;
  const swapped = existingCw === 90 || existingCw === 270;

  return {
    duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    rawW,
    rawH,
    existingCw,
    displayW: swapped ? rawH : rawW,
    displayH: swapped ? rawW : rawH,
  };
}

/* Computes target rotation angle, ffmpeg `-display_rotation` argument (CCW), and resulting display dimensions. */
export function computeRotationPlan({ existingCw = 0, deltaCw = 0, rawW = 0, rawH = 0 }) {
  const base = normalizeRotateDegrees(existingCw);
  const delta = normalizeRotateDegrees(deltaCw);
  const targetCw = (base + delta) % 360;
  // FFmpeg `-display_rotation` expects CCW degrees: +90 CW => -90, +270 CW => 90, +180 => 180, 0 => 0
  const displayRotationArg = targetCw === 90 ? -90 : targetCw === 270 ? 90 : targetCw === 180 ? 180 : 0;
  const swapped = targetCw === 90 || targetCw === 270;
  return {
    targetCw,
    displayRotationArg,
    displayW: swapped ? rawH : rawW,
    displayH: swapped ? rawW : rawH,
  };
}

function canStreamCopy(mime, name) {
  const m = String(mime || '').toLowerCase().split(';')[0].trim();
  const ext = path.extname(String(name || '')).toLowerCase();
  return COPY_MIMES.has(m) || COPY_EXTS.has(ext);
}

function transposeFilterFor(deltaCw) {
  if (deltaCw === 90) return 'transpose=1';
  if (deltaCw === 270) return 'transpose=2';
  if (deltaCw === 180) return 'hflip,vflip';
  return '';
}

function outputFileName(name, mime) {
  const base = String(name || 'video').replace(/\.[^.]+$/, '') || 'video';
  if (mime === 'video/quicktime') return `${base}.mov`;
  return `${base}.mp4`;
}

/* Rotates `inputPath` clockwise by `deltaCw` (90 | 180 | 270) into `dir`, and produces a fresh rotated thumbnail.
   Returns { outputPath, thumbPath, size, w, h, duration, mime, name, method }. */
export async function rotateVideoFile({ bin, inputPath, dir, deltaCw, mime = 'video/mp4', name = 'video.mp4', durationHint = 0 }) {
  const delta = normalizeRotateDegrees(deltaCw);
  if (!delta) throw new Error('invalid-rotation');

  const probeRes = await runFfmpeg(bin, ['-i', inputPath], { timeoutMs: 60 * 1000 });
  const meta = parseVideoMeta(probeRes.stderr);
  const duration = meta.duration || Number(durationHint) || 0;
  const plan = computeRotationPlan({
    existingCw: meta.existingCw,
    deltaCw: delta,
    rawW: meta.rawW,
    rawH: meta.rawH,
  });

  const outMp4 = path.join(dir, 'rotated.mp4');
  let method = 'copy';
  let outMime = 'video/mp4';

  // Step 1: Try instant lossless display-rotation remux for MP4 / MOV / M4V
  let copied = false;
  if (canStreamCopy(mime, name)) {
    const copyArgs = [
      '-y',
      '-display_rotation:v:0', String(plan.displayRotationArg),
      '-i', inputPath,
      '-map', '0:v:0',
      '-map', '0:a?',
      '-c', 'copy',
      '-movflags', '+faststart',
      outMp4,
    ];
    const r = await runFfmpeg(bin, copyArgs, { timeoutMs: 4 * 60 * 1000 });
    if (r.code === 0 && fs.existsSync(outMp4) && fs.statSync(outMp4).size > 0) {
      copied = true;
    } else {
      try { fs.unlinkSync(outMp4); } catch (_) {}
    }
  }

  // Step 2: Fallback pixel transcode (handles WebM, MKV, AVI, or MP4 containers whose audio/codec needs re-muxing)
  if (!copied) {
    method = 'transcode';
    const vf = transposeFilterFor(delta);
    // Note: ffmpeg auto-rotates input frames by default before applying -vf, so transpose only applies the incremental `delta`.
    const transArgs = [
      '-y',
      '-i', inputPath,
      '-map', '0:v:0',
      '-map', '0:a?',
      '-vf', vf,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '22',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-movflags', '+faststart',
      outMp4,
    ];
    const r = await runFfmpeg(bin, transArgs, { timeoutMs: 12 * 60 * 1000 });
    if (r.code !== 0 || !fs.existsSync(outMp4) || fs.statSync(outMp4).size === 0) {
      throw new Error(`ffmpeg rotate failed (${r.code}): ${r.stderr.split('\n').slice(-4).join(' ').slice(0, 240)}`);
    }
  }

  // Probe the finished rotated output to record exact final display dimensions & duration
  const finalProbe = await runFfmpeg(bin, ['-i', outMp4], { timeoutMs: 60 * 1000 });
  const finalMeta = parseVideoMeta(finalProbe.stderr);
  const w = finalMeta.displayW || plan.displayW || meta.displayW || 1;
  const h = finalMeta.displayH || plan.displayH || meta.displayH || 1;
  const finalDuration = finalMeta.duration || duration;
  const size = fs.statSync(outMp4).size;

  // Build a fresh rotated poster thumbnail (non-fatal if video has unusual codec)
  let thumbPath = null;
  try {
    thumbPath = await makeThumb({ bin, file: outMp4, dir, duration: finalDuration });
  } catch (e) {
    console.warn('[videoRotate] thumbnail rebuild skipped:', e?.message || e);
  }

  return {
    outputPath: outMp4,
    thumbPath,
    size,
    w,
    h,
    duration: finalDuration,
    mime: outMime,
    name: outputFileName(name, outMime),
    method,
    targetCw: plan.targetCw,
  };
}
