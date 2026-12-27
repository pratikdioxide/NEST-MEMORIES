/* Pure constants and math helpers shared between the monochrome Burn renderer and tests. */

export const BURN_CFG = Object.freeze({
  burnDuration: 2.2,
  noiseScale: 6.8,
  pad: 52,
  maxParticles: 190,
  maxParticlesMobile: 110,
  maxConcurrent: 6,
  maxConcurrentMobile: 4,
  staggerMs: 55,
  maxSide: 480,
  maxSideMobile: 360,
  effectDPR: 1.25,
  springStiffness: 210,
  springDamping: 23,
  reducedFadeMs: 180,
  // Threshold sweep covers [minField, maxField] cleanly for bottom-right -> top-left burn.
  thrStart: -0.095,
  thrSpan: 1.54,
});

/* Deterministic 2D value noise matching the GLSL shader in index_8d9fa47a.html. */
export function fract(n) {
  return n - Math.floor(n);
}

export function hash21(x, y) {
  return fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453123);
}

export function vnoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = fract(x);
  let fy = fract(y);
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hash21(ix, iy);
  const b = hash21(ix + 1, iy);
  const c = hash21(ix, iy + 1);
  const d = hash21(ix + 1, iy + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

export function fbm2d(x, y, octaves = 4) {
  let n = 0;
  let a = 0.5;
  let px = x;
  let py = y;
  for (let i = 0; i < octaves; i += 1) {
    n += a * vnoise(px, py);
    px = px * 2.03 + 13.1;
    py = py * 2.03 + 7.7;
    a *= 0.5;
  }
  return n;
}

/* Smoothstep helper mirroring GLSL smoothstep(edge0, edge1, x). */
export function smoothstep(edge0, edge1, x) {
  const span = edge1 - edge0;
  if (span === 0) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / span));
  return t * t * (3 - 2 * t);
}

/* Normalized burn contour value at (u, v) in [0..1]x[0..1].
   Matches index_8d9fa47a.html: starts at bottom-right (0.99, 0.90) and spreads to top-left (0, 0). */
export function burnField(u, v, seed = 0, scale = BURN_CFG.noiseScale) {
  const ox = seed * 3.17;
  const oy = seed * 1.73;
  return (
    Math.hypot((u - 0.99) * 0.86, v - 0.9) +
    (fbm2d(u * scale + ox, v * scale + oy, 4) - 0.48) * 0.27
  );
}

/* Maps progress p in [0..1] to the contour threshold sweeping strictly past min & max field values. */
export function burnThreshold(p) {
  const clamped = Math.max(0, Math.min(1, Number(p) || 0));
  return clamped * BURN_CFG.thrSpan + BURN_CFG.thrStart;
}

/* Small pinholes ahead of the main fire front that join the ragged charred edge. */
export function burnPinholeOffset(px, py, d) {
  const pores = smoothstep(0.74, 0.87, vnoise(px * 0.12, py * 0.12));
  return pores * 0.052 * (1 - smoothstep(0.025, 0.11, d));
}

/* Computes painted element rectangle accounting for CSS object-fit (cover vs contain). */
export function computeFittedRect(box, mediaW, mediaH, objectFit = 'cover') {
  if (!box || box.width <= 0 || box.height <= 0) return null;
  if (!mediaW || !mediaH || objectFit !== 'contain') {
    return { left: box.left, top: box.top, width: box.width, height: box.height };
  }
  const boxRatio = box.width / box.height;
  const mediaRatio = mediaW / mediaH;
  if (Math.abs(boxRatio - mediaRatio) < 0.01) {
    return { left: box.left, top: box.top, width: box.width, height: box.height };
  }
  if (mediaRatio > boxRatio) {
    const h = box.width / mediaRatio;
    return { left: box.left, top: box.top + (box.height - h) / 2, width: box.width, height: h };
  }
  const w = box.height * mediaRatio;
  return { left: box.left + (box.width - w) / 2, top: box.top, width: w, height: box.height };
}

export function trimParticleQueue(list, max = BURN_CFG.maxParticles) {
  if (!Array.isArray(list) || list.length <= max) return;
  list.splice(0, list.length - max);
}

/* Pure monochrome contour band intensities from signed field distance d = burnField(...) - burnThreshold(...).
   Used by the Canvas 2D fallback / taint-safe renderer. Zero orange, red, or yellow. */
export function burnContourBands(d) {
  const paper = smoothstep(-0.008, 0.001, d);
  const char = d >= -0.008 && d < 0.065 ? (1 - smoothstep(0.008, 0.055, Math.max(0, d))) * paper : 0;
  const seam = Math.exp(-Math.abs(d) * 300);
  const halo = Math.exp(-Math.abs(d + 0.006) * 125) * 0.55;
  const flameZone = d > -0.04 && d < 0.07 ? 1 - smoothstep(0.035, 0.07, d) : 0;
  return { paper, char, seam, halo, flameZone };
}
