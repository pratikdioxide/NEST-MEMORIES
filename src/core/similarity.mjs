/* Visual fingerprints ("difference hash") so duplicates are found by what the picture LOOKS like, not by metadata alone.
   A fingerprint is 64 bits written as 16 hex characters. Two copies of the same picture (re-saved, resized, re-compressed) differ by only a few bits.
   Pure and deterministic, so it is unit-tested; the browser side (canvas) lives in visualHash.js. */

export const HASH_W = 9; // 9 columns x 8 rows of grey values -> 8 x 8 = 64 comparisons
export const HASH_H = 8;

/* gray: array of 72 numbers (9 wide x 8 tall, row by row). Returns 16 hex characters. */
export function dHashFromGray(gray) {
  let hi = 0;
  let lo = 0;
  let bit = 0;
  for (let y = 0; y < HASH_H; y += 1) {
    for (let x = 0; x < HASH_W - 1; x += 1) {
      const on = gray[y * HASH_W + x] > gray[y * HASH_W + x + 1] ? 1 : 0;
      if (bit < 32) hi = ((hi << 1) | on) >>> 0;
      else lo = ((lo << 1) | on) >>> 0;
      bit += 1;
    }
  }
  return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
}

/* Box-averages RGBA pixels (srcW x srcH) down to 9 x 8 grey values. */
export function grayGridFromRGBA(data, srcW, srcH) {
  const out = new Array(HASH_W * HASH_H).fill(0);
  for (let gy = 0; gy < HASH_H; gy += 1) {
    const y0 = Math.floor((gy * srcH) / HASH_H);
    const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * srcH) / HASH_H));
    for (let gx = 0; gx < HASH_W; gx += 1) {
      const x0 = Math.floor((gx * srcW) / HASH_W);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * srcW) / HASH_W));
      let sum = 0;
      let n = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const i = (y * srcW + x) * 4;
          sum += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
          n += 1;
        }
      }
      out[gy * HASH_W + gx] = n ? sum / n : 0;
    }
  }
  return out;
}

export function isHash(h) {
  return typeof h === 'string' && /^[0-9a-f]{16}$/.test(h);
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
  return [parseInt(h.slice(0, 8), 16) >>> 0, parseInt(h.slice(8), 16) >>> 0];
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
