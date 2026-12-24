/* Pure ffmpeg part of the server-side video thumbnail maker (no database, no Telegram), so it can be tested alone.
   One sharp poster frame per video: seek ~1 s in, let ffmpeg's `thumbnail` filter pick the most representative of the next
   frames (it skips black / blurry ones), scale to at most 960 px on the long side, high-quality JPEG. ffmpeg applies phone rotation by itself. */
import fs from 'fs';
import path from 'path';
import { runFfmpeg } from './spriteBuild.mjs';

export const THUMB_MAX_SIDE = 960;
export const THUMB_VERSION = 2; // photos.thumb_ver = this once the server has made the new, sharper thumbnail

/* Never upscale; keep the aspect ratio; even sizes. */
const scaleFilter = `scale='trunc(iw*min(1\\,${THUMB_MAX_SIDE}/max(iw\\,ih))/2)*2':-2:flags=lanczos`;

/* Makes <dir>/thumb.jpg from `file`. `partial` = the file is only the first part of the video: a missing / cut-off ending is expected,
   so success is judged by the picture, not by ffmpeg's exit code. Returns the jpg path, or null when no frame could be made. */
export async function makeThumb({ bin, file, dir, duration = 0, partial = false }) {
  const out = path.join(dir, 'thumb.jpg');
  const seek = duration > 4 ? 1.2 : duration > 1 ? 0.4 : 0;
  for (const q of [2, 4, 7]) { // quality 2 = near-best; step down only if the picture is bigger than the 2 MB sanity limit
    try { fs.unlinkSync(out); } catch (_) { /* none yet */ }
    const args = ['-y', '-ss', String(seek), '-i', file, '-an', '-sn', '-vf', `thumbnail=12,${scaleFilter}`, '-frames:v', '1', '-q:v', String(q), out];
    const r = await runFfmpeg(bin, args, { timeoutMs: 3 * 60 * 1000 });
    const ok = fs.existsSync(out) && fs.statSync(out).size > 1500;
    if (!ok) {
      // very short / odd clips: the thumbnail filter or seek can leave nothing; retry once with the plain first frames
      if (seek > 0 || q !== 2) continue;
      const r2 = await runFfmpeg(bin, ['-y', '-i', file, '-an', '-sn', '-vf', scaleFilter, '-frames:v', '1', '-q:v', '2', out], { timeoutMs: 3 * 60 * 1000 });
      if (fs.existsSync(out) && fs.statSync(out).size > 1500) return out;
      if (!partial) throw new Error(`ffmpeg failed (${r2.code}): ${r2.stderr.split('\n').slice(-3).join(' ').slice(0, 240)}`);
      return null;
    }
    if (fs.statSync(out).size <= 2 * 1024 * 1024) return out;
    if (r.code !== 0 && !partial) throw new Error(`ffmpeg failed (${r.code})`);
  }
  return fs.existsSync(out) ? out : null;
}

/* Makes a crisp 960 px JPEG preview for a photo (image) on the server using ffmpeg-static (zero extra native deps). */
export async function makeImageThumb({ bin, file, dir }) {
  const out = path.join(dir, 'thumb.jpg');
  for (const q of [2, 4, 7]) {
    try { fs.unlinkSync(out); } catch (_) { /* none yet */ }
    const args = ['-y', '-i', file, '-an', '-sn', '-vf', scaleFilter, '-frames:v', '1', '-q:v', String(q), out];
    const r = await runFfmpeg(bin, args, { timeoutMs: 2 * 60 * 1000 });
    const ok = fs.existsSync(out) && fs.statSync(out).size > 800;
    if (!ok) {
      if (q === 7) throw new Error(`image-thumb-failed (${r.code})`);
      continue;
    }
    if (fs.statSync(out).size <= 1.5 * 1024 * 1024) return out;
  }
  return fs.existsSync(out) ? out : null;
}