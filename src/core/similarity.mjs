/* Visual fingerprints ("difference hash") so duplicates are found by what the picture LOOKS like, not by metadata alone.
   A fingerprint is 64 bits written as 16 hex characters. Two copies of the same picture (re-saved, resized, re-compressed) differ by only a few bits.
   Pure and deterministic, so it is unit-tested; the browser side (canvas) lives in visualHash.js. */

export const HASH_W = 9; // 9 columns x 8 rows of grey values -> 8 x 8 = 64 comparisons
export const HASH_H = 8;

/* Fine grid: 17 x 16 grey values -> 16 x 16 = 256 comparisons. Much harder to fool than the 64-bit hash, so a burst of
   near-identical shots (same people, same place, slightly different pose) no longer looks like one re-saved picture. */
export const FINE_W = 17;
export const FINE_H = 16;

/* gray: grey values (w wide x h tall, row by row). Returns (w-1)*h bits as hex, first comparison = most significant bit. */
export function dHashHex(gray, w, h) {
  let bits = '';
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w - 1; x += 1) bits += gray[y * w + x] > gray[y * w + x + 1] ? '1' : '0';
  }
  let hex = '';
  for (let i = 0; i < bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  return hex;
}

/* gray: array of 72 numbers (9 wide x 8 tall). Returns 16 hex characters. */
export function dHashFromGray(gray) {
  return dHashHex(gray, HASH_W, HASH_H);
}

/* gray: array of 272 numbers (17 x 16). Returns 64 hex characters. */
export function fineHashFromGray(gray) {
  return dHashHex(gray, FINE_W, FINE_H);
}

/* Box-averages RGBA pixels (srcW x srcH) down to 9 x 8 grey values. */
export function grayGridFromRGBA(data, srcW, srcH, gridW = HASH_W, gridH = HASH_H) {
  const out = new Array(gridW * gridH).fill(0);
  for (let gy = 0; gy < gridH; gy += 1) {
    const y0 = Math.floor((gy * srcH) / gridH);
    const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * srcH) / gridH));
    for (let gx = 0; gx < gridW; gx += 1) {
      const x0 = Math.floor((gx * srcW) / gridW);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * srcW) / gridW));
      let sum = 0;
      let n = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const i = (y * srcW + x) * 4;
          sum += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
          n += 1;
        }
      }
      out[gy * gridW + gx] = n ? sum / n : 0;
    }
  }
  return out;
}

/* A fingerprint is 16 hex (coarse, older scans) or 80 hex (coarse 16 + fine 64). */
export function isHash(h) {
  return typeof h === 'string' && /^(?:[0-9a-f]{16}|[0-9a-f]{80})$/.test(h);
}

/* Full fingerprint = coarse (16 hex) + fine (64 hex). */
export function makeFingerprint(coarseGray, fineGray) {
  return dHashFromGray(coarseGray) + fineHashFromGray(fineGray);
}

function pop32(v) {
  let x = v >>> 0;
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return Math.imul(x, 0x01010101) >>> 24;
}

/* Hex -> [hi, lo] numbers, so the many comparisons in clustering stay cheap. */
export function parseHash(h) {
  if (!isHash(h)) return null;
  return [parseInt(h.slice(0, 8), 16) >>> 0, parseInt(h.slice(8, 16), 16) >>> 0];
}

/* The fine 256-bit part as 8 numbers, or null for an older 16-character fingerprint. */
export function parseFine(h) {
  if (!isHash(h) || h.length !== 80) return null;
  const out = [];
  for (let i = 16; i < 80; i += 8) out.push(parseInt(h.slice(i, i + 8), 16) >>> 0);
  return out;
}

export function hammingFine(a, b) {
  let n = 0;
  for (let i = 0; i < 8; i += 1) n += pop32(a[i] ^ b[i]);
  return n;
}

export function hammingParsed(a, b) {
  return pop32(a[0] ^ b[0]) + pop32(a[1] ^ b[1]);
}

/* Number of differing bits (0 = look identical, 64 = nothing alike). Returns 64 if either fingerprint is missing. */
export function hamming(a, b) {
  const pa = parseHash(a);
  const pb = parseHash(b);
  return pa && pb ? hammingParsed(pa, pb) : 64;
}

/* A near-blank picture (all one colour) has almost no set bits and would "match" every other blank picture. */
export function isInformative(h) {
  const p = parseHash(h);
  if (!p) return false;
  const bits = pop32(p[0]) + pop32(p[1]);
  return bits >= 5 && bits <= 59;
}
