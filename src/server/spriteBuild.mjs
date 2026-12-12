/* Pure ffmpeg part of the server-side sprite generator (no database, no Telegram), so it can be tested alone.
   Same layout as the browser generator: 1 frame per `interval` s, 5x5 grid per JPEG sheet, geometry from core/videoSprites.mjs. */
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { buildSpriteIndex, SPRITE_COLS, SPRITE_ROWS } from '../core/videoSprites.mjs';

export const MAX_SHEET_BYTES = 512 * 1024;
export const MIN_SPRITE_DURATION = 2.2; // clips shorter than this use their poster image preview instead of a sprite sheet

export function isTooShortForSprites(duration) {
  const d = Number(duration);
  return Number.isFinite(d) && d > 0 && d < MIN_SPRITE_DURATION;
}

/* Runs ffmpeg with low settings (1 thread, no stdin). Resolves with { code, stderr } (stderr is capped). */
export function runFfmpeg(bin, args, { timeoutMs = 20 * 60 * 1000 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, ['-hide_banner', '-nostdin', '-threads', '1', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; if (err.length > 20000) err = err.slice(-10000); });
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch (_) {} }, timeoutMs);
    p.on('error', (e) => { clearTimeout(t); reject(e); });
    p.on('close', (code) => { clearTimeout(t); resolve({ code, stderr: err }); });
  });
}

/* ffmpeg has no ffprobe here, so read length and size from `ffmpeg -i` (exit code 1 is normal, it has no output file). */
export async function probe(bin, file) {
  const { stderr } = await runFfmpeg(bin, ['-i', file], { timeoutMs: 60000 });
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr);
  const v = /Video:.*?,\s*(\d{2,5})x(\d{2,5})/.exec(stderr);
  return {
    duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    w: v ? Number(v[1]) : 0,
    h: v ? Number(v[2]) : 0,
  };
}

/* Makes every sheet of one video. Returns { index, files: [jpg path per sheet] } or { mode: 'poster', reason: 'short', duration }
   for very short clips where a multi-frame sprite sheet isn't useful; files live in `dir` (the caller deletes it). */
export async function buildSheets({ bin, file, dir, duration, w, h }) {
  if (isTooShortForSprites(duration)) {
    return { mode: 'poster', reason: 'short', duration: Number(duration) || 0, index: null, files: [] };
  }
  const index = buildSpriteIndex(duration, { videoW: w, videoH: h });
  if (!index) throw new Error('no-duration');
  if (index.frameCount <= 1) {
    return { mode: 'poster', reason: 'short', duration: Number(duration) || 0, index: null, files: [] };
  }
  const { tileW, tileH, interval, sheets } = index;
  const full = SPRITE_COLS * SPRITE_ROWS;
  const pattern = path.join(dir, 'raw_%03d.jpg');

  // -ss 0.4 skips the black fade-in of frame 0 (the browser generator does the same); one output image per 25 frames
  const vf = `fps=1/${interval},scale=${tileW}:${tileH}:force_original_aspect_ratio=decrease,pad=${tileW}:${tileH}:(ow-iw)/2:(oh-ih)/2,tile=${SPRITE_COLS}x${SPRITE_ROWS}`;
  const r = await runFfmpeg(bin, ['-y', '-ss', duration > 1 ? '0.4' : '0', '-i', file, '-an', '-sn', '-vf', vf, '-frames:v', String(sheets.length), '-q:v', '5', '-start_number', '0', pattern]);
  if (r.code !== 0) throw new Error(`ffmpeg failed (${r.code}): ${r.stderr.split('\n').slice(-4).join(' ').slice(0, 300)}`);

  const files = [];
  for (let i = 0; i < sheets.length; i += 1) {
    const raw = path.join(dir, `raw_${String(i).padStart(3, '0')}.jpg`);
    if (!fs.existsSync(raw)) {
      if (i === 0 && Number(duration) > 0 && Number(duration) < 4) {
        return { mode: 'poster', reason: 'short', duration: Number(duration) || 0, index: null, files: [] };
      }
      throw new Error(`sheet ${i} missing`);
    }
    const s = sheets[i];
    const out = path.join(dir, `sheet_${i}.jpg`);
    // Last sheet is only partly filled: crop it to the size the index declares (the player scales by those numbers).
    // Also re-encode smaller if a sheet is over the 512 KB limit the upload route uses.
    const needCrop = s.count < full;
    let done = false;
    for (const q of [5, 9, 14, 20]) {
      const args = ['-y', '-i', raw];
      if (needCrop) args.push('-vf', `crop=${s.width}:${s.height}:0:0`);
      args.push('-q:v', String(q), '-frames:v', '1', out);
      const rr = await runFfmpeg(bin, args, { timeoutMs: 120000 });
      if (rr.code !== 0) throw new Error(`sheet ${i} encode failed`);
      if (fs.statSync(out).size <= MAX_SHEET_BYTES) { done = true; break; }
      if (!needCrop && q === 5 && fs.statSync(raw).size <= MAX_SHEET_BYTES) { fs.copyFileSync(raw, out); done = true; break; }
    }
    if (!done) throw new Error(`sheet ${i} too large`);
    fs.unlink(raw, () => {});
    files.push(out);
  }
  return { index, files };
}
