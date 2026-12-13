'use client';
/* Ink-bleed theme transition.
   The browser snapshots the page before and after the theme flips (View Transitions API), so photos, blurs and
   every colour are pixel-perfect. The NEW theme is revealed through an organic, noise-edged blob that spreads
   from the click point. Browsers without the API (or with reduced motion) just switch instantly. */

export const INK = { duration: 2000, tendril: 1, growth: 0.7, cleanupFrom: 0.45, cleanupReach: 0.4, points: 220 };

const easeOut3 = (t) => 1 - Math.pow(1 - t, 3);
let running = null;

/* Smooth periodic 1-D value noise over the angle, drifting with time. */
function hash(i, s) { const x = Math.sin(i * 127.1 + s * 311.7) * 43758.5453; return x - Math.floor(x); }
function smooth(t) { return t * t * (3 - 2 * t); }
function noise(theta, period, seed) {
  const p = (theta / (Math.PI * 2)) * period;
  const i = Math.floor(p), f = smooth(p - i);
  const a = hash(((i % period) + period) % period, seed);
  const b = hash((((i + 1) % period) + period) % period, seed);
  return a + (b - a) * f; // 0..1
}

function farthestCorner(x, y) {
  const w = document.documentElement.clientWidth, h = document.documentElement.clientHeight;
  return Math.max(Math.hypot(x, y), Math.hypot(w - x, y), Math.hypot(x, h - y), Math.hypot(w - x, h - y)) + 4;
}

function clipFor(cx, cy, maxDist, linear, seed) {
  const progress = easeOut3(linear);
  const base = progress * maxDist * INK.growth;
  const ramp = Math.max(0, (linear - INK.cleanupFrom) / (1 - INK.cleanupFrom));
  const cleanup = Math.pow(ramp, 2) * maxDist * INK.cleanupReach + Math.max(0, (linear - 0.97) / 0.03) * maxDist;
  const r0 = base + cleanup;
  const t = linear * 2.2; // drift: the shape keeps evolving while it spreads
  const fade = 1 - Math.min(1, ramp * 1.2); // tendrils calm down as the cleanup takes over
  const pts = [];
  for (let k = 0; k < INK.points; k++) {
    const th = (k / INK.points) * Math.PI * 2;
    const n = (noise(th + seed.angle, 5, seed.x + t) - 0.5) * 0.9
            + (noise(th + seed.angle, 11, seed.y - t * 1.3) - 0.5) * 0.5
            + (noise(th + seed.angle, 23, seed.x * 0.5 + t * 2) - 0.5) * 0.18;
    const r = Math.max(0, r0 + n * INK.tendril * fade * Math.min(r0, maxDist * 0.55) * 0.9);
    pts.push(`${(cx + Math.cos(th) * r).toFixed(1)}px ${(cy + Math.sin(th) * r).toFixed(1)}px`);
  }
  return `polygon(${pts.join(',')})`;
}

export function inkSupported() {
  return typeof document !== 'undefined' && typeof document.startViewTransition === 'function'
    && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/* Runs `flip()` (which must change the theme synchronously) with the ink spreading from `origin` {x,y}. */
export function inkTransition(flip, origin) {
  if (!inkSupported()) { flip(); return; }
  const root = document.documentElement;
  if (running) { running.skipTransition?.(); running = null; }
  const cx = origin && Number.isFinite(origin.x) ? origin.x : root.clientWidth / 2;
  const cy = origin && Number.isFinite(origin.y) ? origin.y : root.clientHeight / 2;
  const maxDist = farthestCorner(cx, cy);
  const seed = { x: Math.random() * 64 - 32, y: Math.random() * 64 - 32, angle: Math.random() * Math.PI * 2 };

  root.classList.add('ink-running');
  root.style.setProperty('--ink-clip', clipFor(cx, cy, maxDist, 0, seed));
  let transition;
  try { transition = document.startViewTransition(() => { flip(); }); }
  catch (e) { root.classList.remove('ink-running'); flip(); return; }
  running = transition;

  let raf = 0;
  const done = () => {
    cancelAnimationFrame(raf);
    root.classList.remove('ink-running');
    root.style.removeProperty('--ink-clip');
    if (running === transition) running = null;
  };
  transition.ready.then(() => {
    const t0 = performance.now();
    const tick = (now) => {
      const linear = Math.min(1, (now - t0) / INK.duration);
      root.style.setProperty('--ink-clip', linear >= 1 ? 'none' : clipFor(cx, cy, maxDist, linear, seed));
      if (linear < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }).catch(done);
  transition.finished.then(done, done);
}

export const originFromEvent = (e) => {
  if (!e || (e.detail === 0 && !e.clientX)) {
    // keyboard-activated click: spread from the centre of the button
    const r = e?.currentTarget?.getBoundingClientRect?.();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : undefined;
  }
  return { x: e.clientX, y: e.clientY };
};
