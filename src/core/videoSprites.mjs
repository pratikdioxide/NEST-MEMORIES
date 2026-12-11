/* Pure sprite-sheet geometry & time-index engine for YouTube/Hotstar-style
   progress-bar hover previews.
   - Captures 1 snapshot every 2 seconds (or dynamically scaled for very long videos)
   - Combines 25 snapshots into each 5x5 grid sprite sheet
   - Maintains an explicit time -> (sheet, col, row, x, y) index for O(1) hover lookup */

export const SPRITE_INTERVAL_SEC = 2;
export const SPRITE_COLS = 5;
export const SPRITE_ROWS = 5;
export const SPRITES_PER_SHEET = SPRITE_COLS * SPRITE_ROWS; // 25 per sheet
export const MAX_SPRITE_FRAMES = 300; // 12 sheets * 25 = 300 frames (10 min at 2s; auto-scales beyond)

/**
 * Compute crisp thumbnail cell dimensions matching the video's aspect ratio.
 * Keeps landscape videos at 160x90 (16:9) and portrait videos clean without cropping.
 */
export function computeTileSize(videoW = 160, videoH = 90, maxW = 160, maxH = 144) {
  const w0 = Number(videoW) > 0 ? Number(videoW) : 160;
  const h0 = Number(videoH) > 0 ? Number(videoH) : 90;
  const ratio = w0 / h0;
  let w = maxW;
  let h = Math.round(w / ratio);
  if (h > maxH) {
    h = maxH;
    w = Math.round(h * ratio);
  }
  w = Math.max(72, Math.min(maxW, Math.round(w / 2) * 2));
  h = Math.max(64, Math.min(maxH, Math.round(h / 2) * 2));
  return { tileW: w, tileH: h };
}

/**
 * Build the complete sprite sheet layout and time index for a video duration.
 */
export function buildSpriteIndex(duration, opts = {}) {
  const dur = Number(duration);
  if (!Number.isFinite(dur) || dur <= 0) return null;

  const cols = Number(opts.cols) > 0 ? Math.trunc(opts.cols) : SPRITE_COLS;
  const rows = Number(opts.rows) > 0 ? Math.trunc(opts.rows) : SPRITE_ROWS;
  const perSheet = cols * rows;
  const baseInterval = Number(opts.interval) > 0 ? Number(opts.interval) : SPRITE_INTERVAL_SEC;

  // Keep 2s exact for normal clips; smoothly widen only if total frames would exceed MAX_SPRITE_FRAMES
  let interval = baseInterval;
  let frameCount = Math.max(1, Math.ceil(dur / interval));
  if (frameCount > MAX_SPRITE_FRAMES) {
    interval = Math.ceil(dur / MAX_SPRITE_FRAMES);
    frameCount = Math.max(1, Math.ceil(dur / interval));
  }

  const { tileW, tileH } = opts.tileW && opts.tileH
    ? { tileW: opts.tileW, tileH: opts.tileH }
    : computeTileSize(opts.videoW, opts.videoH);

  const sheetCount = Math.ceil(frameCount / perSheet);
  const sheets = [];
  const cues = [];

  for (let s = 0; s < sheetCount; s += 1) {
    const startIdx = s * perSheet;
    const count = Math.min(perSheet, frameCount - startIdx);
    const usedRows = Math.ceil(count / cols);
    const usedCols = count < cols ? count : cols;
    sheets.push({
      index: s,
      cols: usedCols,
      rows: usedRows,
      width: usedCols * tileW,
      height: usedRows * tileH,
      count,
      startIdx,
      endIdx: startIdx + count - 1,
      url: opts.sheetUrls?.[s] || null,
    });
  }

  for (let i = 0; i < frameCount; i += 1) {
    const sheet = Math.floor(i / perSheet);
    const localIdx = i % perSheet;
    const col = localIdx % cols;
    const row = Math.floor(localIdx / cols);
    const start = i * interval;
    const end = Math.min(dur, (i + 1) * interval);
    // Midpoint timestamp inside the 2s bucket so frame 0 isn't a black fade-in
    const captureAt = Math.min(Math.max(0, dur - 0.15), start + Math.min(0.4, interval * 0.25));
    cues.push({
      index: i,
      start,
      end,
      captureAt,
      sheet,
      col,
      row,
      x: col * tileW,
      y: row * tileH,
    });
  }

  return {
    version: 1,
    interval,
    cols,
    rows,
    perSheet,
    tileW,
    tileH,
    duration: dur,
    frameCount,
    sheets,
    cues,
  };
}

/**
 * Look up the exact sprite sheet URL and crop coordinates for a hovered timestamp.
 * Returns null if the index isn't ready or the matching sheet hasn't loaded yet.
 */
export function lookupSpriteCue(index, timeSec) {
  if (!index || !Array.isArray(index.cues) || !index.cues.length) return null;
  const dur = Number(index.duration) || 0;
  const clamped = Math.max(0, Math.min(dur > 0 ? Math.max(0, dur - 0.001) : 0, Number(timeSec) || 0));
  const rawIdx = Math.floor(clamped / (index.interval || SPRITE_INTERVAL_SEC));
  const cueIdx = Math.max(0, Math.min(index.cues.length - 1, rawIdx));
  const cue = index.cues[cueIdx];
  if (!cue) return null;
  const sheet = index.sheets?.[cue.sheet];
  if (!sheet || !sheet.url) return null;

  return {
    cue,
    sheet,
    url: sheet.url,
    x: cue.x,
    y: cue.y,
    tileW: index.tileW,
    tileH: index.tileH,
    sheetW: sheet.width,
    sheetH: sheet.height,
    bgPosition: `-${cue.x}px -${cue.y}px`,
    bgSize: `${sheet.width}px ${sheet.height}px`,
  };
}

/**
 * Format playback time cleanly as M:SS or H:MM:SS.
 */
export function formatVideoTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}
