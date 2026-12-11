/* Pure HTTP byte-range parser with chunked streaming caps for video playback.
   Prevents browsers' open-ended `Range: bytes=0-` requests from forcing the server
   to stream an entire video file in one response. */

export const VIDEO_INITIAL_BYTES = 1 * 1024 * 1024; // 1 MB initial window for instant startup & moov atom
export const VIDEO_CHUNK_BYTES = 2 * 1024 * 1024;   // 2 MB max per partial video part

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
