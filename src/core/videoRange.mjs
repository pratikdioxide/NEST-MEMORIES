/* Pure HTTP byte-range parser with chunked streaming caps for video playback.
   Prevents browsers' open-ended `Range: bytes=0-` requests from forcing the server
   to stream an entire video file in one response. */

export const VIDEO_INITIAL_BYTES = 1 * 1024 * 1024; // 1 MB initial window for instant startup & moov atom
export const VIDEO_CHUNK_BYTES = 2 * 1024 * 1024;   // 2 MB max per partial video part

export const VIDEO_MAX_WINDOW_BYTES = 32 * 1024 * 1024; // never answer a single video request with more than this
const WINDOW_STEP = 512 * 1024; // Telegram downloads in 512 KB pieces, so windows are whole multiples of that
const WINDOW_SECONDS = 10; // each part should cover about this much playing time

/* How many bytes one video request may carry. A flat 2 MB is under 1 second of a high-bitrate clip (e.g. 1.2 GB / 8 min = 2.7 MB/s), which
   makes the browser start a whole new request (login check + database + Telegram) every second and the picture stalls.
   So the window follows the video's own bitrate: about 10 seconds of playing time, between 2 MB and 32 MB. */
export function videoWindowBytes(totalBytes, durationSec) {
  const total = Number(totalBytes);
  if (!Number.isFinite(total) || total <= 0) return VIDEO_CHUNK_BYTES;
  const d = Number(durationSec);
  const raw = d > 0 ? (total / d) * WINDOW_SECONDS : total / 60; // length unknown: assume a clip of about 10 minutes
  const rounded = Math.ceil(raw / WINDOW_STEP) * WINDOW_STEP;
  return Math.min(VIDEO_MAX_WINDOW_BYTES, Math.max(VIDEO_CHUNK_BYTES, rounded));
}

/**
 * Parse an HTTP `Range` header and optionally cap the response window for streaming video.
 * @param {string|null|undefined} header
 * @param {number} total Total byte length of the media file
 * @param {{ isVideo?: boolean, download?: boolean, maxBytes?: number, initialBytes?: number }} [opts]
 * @returns {null | { invalid: true } | { start: number, end: number, capped: boolean }}
 */
export function parseMediaRange(header, total, opts = {}) {
  if (!header) return null;
  if (!Number.isFinite(total) || total <= 0) return { invalid: true };
  const m = /^bytes=(\d*)-(\d*)$/i.exec(String(header).trim());
  if (!m) return { invalid: true };

  let start = m[1] === '' ? null : parseInt(m[1], 10);
  let end = m[2] === '' ? null : parseInt(m[2], 10);
  if (start === null && end === null) return { invalid: true };

  if (start === null) {
    if (!Number.isFinite(end) || end <= 0) return { invalid: true };
    const suffix = Math.min(total, end);
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    if (end === null || end >= total) end = total - 1;
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || end >= total) {
    return { invalid: true };
  }

  let capped = false;
  if (opts.isVideo && !opts.download) {
    const initialCap = Number.isFinite(opts.initialBytes) && opts.initialBytes > 0 ? opts.initialBytes : VIDEO_INITIAL_BYTES;
    const partCap = Number.isFinite(opts.maxBytes) && opts.maxBytes > 0 ? opts.maxBytes : VIDEO_CHUNK_BYTES;
    const limit = start === 0 && m[2] === '' ? initialCap : partCap;
    if (end - start + 1 > limit) {
      end = Math.min(total - 1, start + limit - 1);
      capped = true;
    }
  }

  return { start, end, capped };
}
