/* The Nest flock transition.
   Sign in : a huge flock of birds flies across the whole screen from bottom-left to top-right (45 degrees). A solid black wall with a clean
             diagonal edge follows it and covers the page. The home page loads behind the black screen, the flock crosses the black screen
             once more, and then the black wall slides away to the top-right and shows the home page.
   Sign out: the same, but from top-right to bottom-left, ending on the login page.
   While the screen is black nothing of the page is visible, only the birds.
   The page is reloaded in between, so a tiny flag in sessionStorage tells the next page to start black and then reveal itself
   (an inline script in layout.jsx hides the first paint behind html[data-tx] until this code takes over). */

const FLAG = 'nest-tx';
const SQ = Math.SQRT1_2;
const CURTAIN = '#000'; // must match html[data-tx]::after in 19-transition.css
const EASE_WIPE = 'cubic-bezier(.6, .02, .3, 1)';
const rnd = (a, b) => a + Math.random() * (b - a);

export const reducedMotion = () => {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
};

function div(cls, parent, css) {
  const e = document.createElement('div');
  e.className = cls;
  if (css) e.style.cssText = css;
  if (parent) parent.appendChild(e);
  return e;
}

export function clearTransition() {
  document.querySelectorAll('.tx-root, .tx-birds').forEach((n) => n.remove());
}

/* mode: 'cover'  = the black wall sweeps in behind the flock (screen ends fully black)
         'reveal' = starts fully black, the flock crosses the black screen, then the wall leaves and the page shows
   dir : 'up' = bottom-left to top-right, 'down' = top-right to bottom-left. Returns a promise that resolves when it is over. */
function run(mode, dir, ms) {
  clearTransition();
  const W = window.innerWidth;
  const H = window.innerHeight;
  const L = (W + H) * SQ;                                  // length of the screen measured along a 45 degree line
  const theta = dir === 'up' ? -45 : 135;                  // the frame's +x axis points the way the flock flies
  const frameCss = `transform:translate(${W / 2}px,${H / 2}px) rotate(${theta}deg)`;
  const cover = mode === 'cover';

  // the black wall: a plain slab with a clean diagonal edge (no gradient, no soft edge, nothing see-through)
  const root = div('tx-root');
  root.setAttribute('aria-hidden', 'true');
  const frame = div('tx-frame', root, frameCss);
  const sw = L + 120;
  const sh = L + 120;
  const wall = div('tx-slab', frame, `left:${cover ? -sw : 0}px;top:${-sh / 2}px;width:${sw}px;height:${sh}px;background:${CURTAIN}`);
  const s0 = cover ? -L / 2 - 2 : -L / 2 - 2;
  const s1 = cover ? L / 2 + 2 : L / 2 + 2;
  const at = (x) => `translateX(${x}px)`;
  wall.style.transform = at(s0);
  // cover: the wall follows the flock the whole time. reveal: it stays put while the flock crosses the black screen, then leaves.
  const wallDelay = cover ? 0 : ms * 0.46;
  const wallDur = cover ? ms : ms * 0.54;
  wall.animate([{ transform: at(s0) }, { transform: at(s1) }], { duration: wallDur, delay: wallDelay, easing: EASE_WIPE, fill: 'both' });

  // the flock: white birds, "difference" blending makes them dark over the light page and white over the black wall
  const bRoot = div('tx-birds');
  bRoot.setAttribute('aria-hidden', 'true');
  const bFrame = div('tx-frame', bRoot, frameCss);
  const count = Math.round(Math.max(110, Math.min(280, (W * H) / 4200)));
  const base = Math.max(22, Math.min(54, Math.min(W, H) * 0.055));
  const flip = dir === 'down';
  for (let i = 0; i < count; i++) {
    const size = base * (0.5 + 1.6 * Math.pow(Math.random(), 1.7));
    const depth = (size / base - 0.5) / 1.6;               // 0 far / small ... 1 near / big
    const m = size;
    const b0 = rnd(-L / 2 - size * 0.3, L / 2 + size * 0.3);
    const wob = size * rnd(0.15, 0.55);
    const ph = rnd(0, Math.PI * 2);
    let a0, a1, delay, dur, easing;
    if (cover) {
      // birds surge around the edge of the wall and pull it across the screen
      a0 = -L / 2 - m - rnd(0, L * 0.5);
      a1 = L / 2 + m + rnd(0, L * 0.5);
      delay = rnd(0, 0.06) * ms;
      dur = Math.min(ms - delay, ms * (0.94 - 0.12 * depth));
      easing = EASE_WIPE;
    } else {
      // birds stream across the black screen at a steady speed, new ones keep entering, the last ones leave with the wall
      a0 = -L / 2 - m;
      a1 = L / 2 + m;
      delay = rnd(0, 0.42) * ms;
      dur = Math.min(ms - delay, ms * rnd(0.46, 0.56) * (1 - 0.18 * depth));
      easing = 'linear';
    }
    const kf = [];
    for (let k = 0; k <= 6; k++) {
      const t = k / 6;
      const a = a0 + (a1 - a0) * t;
      const b = b0 + wob * Math.sin(ph + t * Math.PI * 3);
      // face the way the bird is really moving: the art points 28 degrees above its x axis, so turn it by 28 and then by the slope of its path
      const slope = (Math.atan2(wob * 3 * Math.PI * Math.cos(ph + t * Math.PI * 3), a1 - a0) * 180) / Math.PI;
      const rot = flip ? 28 - slope : 28 + slope;
      kf.push({ offset: t, transform: `translate(${a.toFixed(1)}px,${b.toFixed(1)}px)${flip ? ' scaleY(-1)' : ''} rotate(${rot.toFixed(1)}deg)` });
    }
    const bird = div('tx-bird', bFrame, `left:${-size / 2}px;top:${-size / 2}px;width:${size}px;height:${size}px;opacity:${(0.55 + 0.45 * depth).toFixed(2)};transform:${kf[0].transform}`);
    div('tx-wing', bird, `animation-duration:${rnd(0.2, 0.34).toFixed(2)}s;animation-delay:-${rnd(0, 0.3).toFixed(2)}s`);
    bird.animate(kf, { duration: dur, delay, easing, fill: 'both' });
  }

  document.body.appendChild(root);
  document.body.appendChild(bRoot);

  return new Promise((resolve) => {
    setTimeout(() => {
      if (!cover) clearTransition();
      resolve();
    }, ms + 60);
  });
}

// slow and graceful: the cover takes ~1.8 s, the reveal ~2.8 s (a little shorter on phones)
const duration = (cover) => {
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  return cover ? (small ? 1500 : 1800) : (small ? 2400 : 2800);
};

/* before leaving the page: the flock covers the screen. The returned promise resolves once everything is black. */
export function coverScreen(dir) {
  if (reducedMotion()) return Promise.resolve();
  return run('cover', dir, duration(true));
}

/* tells the next page to start black and then reveal itself, flying the same way */
export function armTransition(dir) {
  if (reducedMotion()) return;
  try { sessionStorage.setItem(FLAG, JSON.stringify({ d: dir, t: Date.now() })); } catch (e) { /* private mode: no reveal, the page just shows */ }
}

/* the new page: runs once after it has loaded (called from Shell) */
export function bootReveal() {
  const html = document.documentElement;
  let dir = null;
  try {
    const raw = sessionStorage.getItem(FLAG);
    if (raw) {
      sessionStorage.removeItem(FLAG);
      const o = JSON.parse(raw);
      if (Date.now() - o.t < 20000 && (o.d === 'up' || o.d === 'down')) dir = o.d;
    }
  } catch (e) { /* ignore */ }
  if (!dir || reducedMotion()) { html.removeAttribute('data-tx'); return undefined; }
  const p = run('reveal', dir, duration(false));  // the black wall is in place before the gate is lifted
  html.removeAttribute('data-tx');
  return p;
}

/* coming back with the browser's Back button: never show a stuck curtain */
if (typeof window !== 'undefined') {
  window.addEventListener('pageshow', (e) => { if (e.persisted) { clearTransition(); document.documentElement.removeAttribute('data-tx'); } });
}