/* Pure constants and math helpers shared between the Burn/Shred renderer and tests. */

export const DELETE_EFFECT_KEY = 'nest-delete-effect';
export const DELETE_EFFECT_EVENT = 'nest-delete-effect-change';
export const DELETE_EFFECT_MODES = ['burn', 'shred'];

export const BURN_SHRED_CFG = {
  burnDuration: 1.85,
  shredDuration: 1.75,
  singeDuration: 0.08,
  noiseScale: 6.8,
  ember: [1, 0.31, 0.035],
  stripCount: 28,
  stripSegments: 32,
  pad: 34,
  maxParticles: 190,
  maxConcurrent: 8,
  staggerMs: 55,
  maxSide: 420,
};

export function normalizeDeleteEffect(value) {
  return value === 'shred' ? 'shred' : 'burn';
}

/* Deterministic 2D value noise matching the GLSL burn front shader so particles hug the glowing flame edge. */
function hash21(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function vnoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash21(ix, iy);
  const b = hash21(ix + 1, iy);
  const c = hash21(ix, iy + 1);
  const d = hash21(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function fbm2d(x, y, octaves = 5) {
  let v = 0;
  let amp = 0.5;
  let px = x;
  let py = y;
  for (let i = 0; i < octaves; i += 1) {
    v += amp * vnoise(px, py);
    const nx = px * 1.62 - py * 1.2 + 1.3;
    const ny = px * 1.2 + py * 1.62 + 2.1;
    px = nx;
    py = ny;
    amp *= 0.5;
  }
  return v;
}

/* Normalized burn contour value at (u, v) in [0..1]x[0..1] for a given seed in [0..20].
   Higher values burn later: bottom-center ignites first and sweeps upward + outward organically. */
export function burnField(u, v, seed = 0, scale = BURN_SHRED_CFG.noiseScale) {
  const n = fbm2d(u * scale + seed * 3.17, v * scale + seed * 1.73, 5);
  return n * 0.42 + (1 - v) * 0.38 + (1 - Math.abs(u - 0.5)) * 0.2;
}

/* Maps progress p in [0..1] to the contour threshold swept from -0.065 through 1.405. */
export function burnThreshold(p) {
  const clamped = Math.max(0, Math.min(1, Number(p) || 0));
  return clamped * 1.47 - 0.065;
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

export function trimParticleQueue(list, max = BURN_SHRED_CFG.maxParticles) {
  if (!Array.isArray(list) || list.length <= max) return;
  list.splice(0, list.length - max);
}
