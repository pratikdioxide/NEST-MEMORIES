'use client';
import { useEffect, useRef } from 'react';

/* The Nest bird.
   Click the bird logo in the left panel: it takes off from the panel, then flies around the whole site on its own (it keeps flying when you change page).
   Click the "Nest" word and it glides back and lands on the logo.

   The bird is built from parts, seen from above: body, tail and two wings that each have a shoulder and a wrist.
   The wings really flap (down-stroke is longer than the up-stroke, the hand lags behind and bends), it flaps in bursts and glides in between,
   banks into every turn (the inner wing drops, the head and tail lean), soars in wide circles now and then, and lands softly with a flare. */
const S = 104;                       // size of the bird's drawing box while flying (px); wingspan = S * 2 / 2.6
const WING_PX = (S * 2) / 2.6;
const NATIVE = (-28 * Math.PI) / 180; // the logo icon points up-right
const KEY = 'nest-bird';
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isOut = () => document.documentElement.dataset.bird === 'out';

/* called from the logo / the "Nest" word */
export function releaseBird(e) {
  e.preventDefault();
  if (isOut() || reduced()) return;
  window.dispatchEvent(new CustomEvent('nest-bird:out', { detail: e.currentTarget.getBoundingClientRect() }));
}
export function callBirdHome(e) {
  if (!isOut()) return; // bird is home: "Nest" is a normal link to the home page
  e.preventDefault();
  window.dispatchEvent(new Event('nest-bird:home'));
}

// ==== MODEL START
const SVGNS = 'http://www.w3.org/2000/svg';
const ST = [0, 0.09, 0.18, 0.27, 0.36, 0.45, 0.54, 0.62, 0.7, 0.78, 0.85, 0.92, 0.97, 1];
const FIRST_FINGER = 7;                       // stations from here on carry a primary feather
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth01 = (t) => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };
const mix = (a, b, t) => a + (b - a) * t;

/* wing stroke: +1 = wings up, -1 = wings down. Down-stroke takes 55% of the beat, the up-stroke 45%. */
function stroke(p) {
  const q = p - Math.floor(p);
  return q < 0.55 ? Math.cos((Math.PI * q) / 0.55) : -Math.cos((Math.PI * (q - 0.55)) / 0.45);
}

const leadX = (r) => 0.15 - 0.3 * Math.pow(r, 1.4);
const chord = (r) => 0.3 * (1 - 0.72 * r) * (1 - Math.pow(r, 9)) + 0.02;

/* One wing as a 3-D skeleton (arm + hand with a wrist), then projected from above. side = +1 / -1. */
function wingPoly(side, tArm, tHand, roll) {
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const ang = (r) => mix(tArm, tHand, smooth01((r - 0.34) / 0.46));
  const st = [];
  let y = 0.08, z = 0;
  for (let i = 0; i < ST.length; i++) {
    const r = ST[i];
    if (i > 0) { const dr = r - ST[i - 1]; const a = ang((r + ST[i - 1]) / 2); y += dr * Math.cos(a); z += dr * Math.sin(a); }
    st.push({ r, y, z, a: ang(r), xl: leadX(r), xt: leadX(r) - chord(r) });
  }
  const proj = (x, yy, zz) => {
    const Y = side * yy;
    const Yr = Y * cr - zz * sr, Zr = Y * sr + zz * cr;
    const p = 1 + 0.15 * Zr;
    return [x * p, Yr * p];
  };
  const pts = [];
  for (const s of st) pts.push(proj(s.xl, s.y, s.z));                  // leading edge, root -> tip
  const tip = (s) => proj(s.xt - 0.1 * (0.6 + 0.4 * s.r), s.y + 0.07 * Math.cos(s.a), s.z + 0.07 * Math.sin(s.a));
  for (let i = st.length - 1; i >= 0; i--) {                            // trailing edge, tip -> root, with primary feathers
    const s = st[i];
    if (i >= FIRST_FINGER) {
      pts.push(tip(s));
      const n = st[i - 1];
      pts.push(proj((s.xt + n.xt) / 2 + 0.012, (s.y + n.y) / 2, (s.z + n.z) / 2));
    } else {
      pts.push(proj(s.xt, s.y, s.z));
    }
  }
  return pts;
}

const poly = (pts) => `M${pts.map((p) => `${p[0].toFixed(3)} ${p[1].toFixed(3)}`).join('L')}Z`;
function smoothClosed(pts) {
  const n = pts.length;
  const m = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let d = `M${m(pts[n - 1], pts[0]).map((v) => v.toFixed(3)).join(' ')}`;
  for (let i = 0; i < n; i++) { const c = pts[i], e = m(pts[i], pts[(i + 1) % n]); d += `Q${c[0].toFixed(3)} ${c[1].toFixed(3)} ${e[0].toFixed(3)} ${e[1].toFixed(3)}`; }
  return `${d}Z`;
}
const HALF = [[0.5, 0], [0.45, 0.012], [0.4, 0.034], [0.34, 0.046], [0.27, 0.05], [0.2, 0.07], [0.1, 0.105], [0, 0.118], [-0.12, 0.105], [-0.24, 0.08], [-0.34, 0.052], [-0.4, 0.03]];
function bodyPath(bank) {
  const head = (x) => bank * 0.06 * smooth01((x - 0.2) / 0.25); // the head leans into the turn
  const right = HALF.map(([x, w]) => [x, w + head(x)]);
  const left = HALF.slice(1).reverse().map(([x, w]) => [x, -w + head(x)]);
  return smoothClosed([...right, ...left]);
}
function tailPath(bank, spread) {
  const tw = bank * 0.45, c = Math.cos(tw), s = Math.sin(tw);
  const T = [[-0.3, 0.04], [-0.55, 0.09 * spread], [-0.62, 0.05 * spread], [-0.64, 0], [-0.62, -0.05 * spread], [-0.55, -0.09 * spread], [-0.3, -0.04]]
    .map(([x, y]) => { const dx = x + 0.3; return [-0.3 + dx * c - y * s, dx * s + y * c]; });
  return smoothClosed(T);
}

function makeBirdParts(size) {
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('viewBox', '-1.3 -1.3 2.6 2.6');
  svg.setAttribute('width', size); svg.setAttribute('height', size);
  svg.style.cssText = 'display:block;overflow:visible';
  const g = document.createElementNS(SVGNS, 'g');
  svg.appendChild(g);
  const mk = () => {
    const p = document.createElementNS(SVGNS, 'path');
    p.setAttribute('fill', 'currentColor'); p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '0.014'); p.setAttribute('stroke-linejoin', 'round');
    g.appendChild(p); return p;
  };
  return { svg, g, tail: mk(), wl: mk(), wr: mk(), body: mk() };
}

/* k = { phase (0..1 wing beat), amp (0 = gliding .. 1 = full beat), bank (rad, + = turning right), rot (deg, heading) } */
function drawBird(parts, k) {
  const A = k.amp * 1.05;
  const tArm = 0.1 + A * stroke(k.phase);                 // arm follows the beat
  const tHand = -0.05 + A * 1.3 * stroke(k.phase - 0.14);  // the hand lags behind and bends at the wrist
  const roll = -k.bank * 0.9;                              // the inside wing drops in a turn
  parts.wr.setAttribute('d', poly(wingPoly(1, tArm, tHand, roll)));
  parts.wl.setAttribute('d', poly(wingPoly(-1, tArm, tHand, roll)));
  parts.body.setAttribute('d', bodyPath(k.bank));
  parts.tail.setAttribute('d', tailPath(k.bank, 0.75 + 0.25 * Math.abs(k.bank) / 0.6 + 0.15 * (1 - k.amp)));
  parts.g.setAttribute('transform', `rotate(${k.rot.toFixed(2)})`);
}
// ==== MODEL END

// ==== ENGINE START
function createBird(L) {
  let raf = 0, bird = null, parts = null, last = 0;
  const timers = [];
  const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); };
  const s = {
    mode: 'idle', x: 0, y: 0, th: 0, rv: 0, v: 0, bank: 0, tx: 0, ty: 0, born: 0, takeoff: false,
    from: 1, scale: 1, scale0: 1, s1: 1, phase: 0, amp: 0, flapping: true, modeUntil: 0, nextPick: 0, nextCircle: 0, circle: 0, circleDir: 1, lf: 0,
  };
  const mark = (v) => { if (v) document.documentElement.dataset.bird = 'out'; else delete document.documentElement.dataset.bird; };
  const store = (v) => { try { if (v) sessionStorage.setItem(KEY, '1'); else sessionStorage.removeItem(KEY); } catch (e) { /* private mode */ } };

  const ring = (x, y, size) => {
    const r = document.createElement('span');
    r.className = 'fly-ring';
    r.style.cssText = `left:${x}px;top:${y}px;width:${size}px;height:${size}px`;
    L.appendChild(r);
    r.animate([{ transform: 'translate(-50%,-50%) scale(0.3)', opacity: 0.55 }, { transform: 'translate(-50%,-50%) scale(2.4)', opacity: 0 }], { duration: 900, easing: 'cubic-bezier(.2,.7,.2,1)' }).onfinish = () => r.remove();
  };
  const feather = (x, y, drift = 1) => {
    const f = document.createElement('span');
    f.className = 'fly-feather';
    const dx = (Math.random() - 0.5) * 70 * drift, dy = 40 + Math.random() * 80, r0 = Math.random() * 360;
    f.style.cssText = `left:${x}px;top:${y}px`;
    L.appendChild(f);
    f.animate(
      [{ transform: `translate(-50%,-50%) rotate(${r0}deg) scale(${0.7 + Math.random() * 0.6})`, opacity: 0.6 },
       { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${r0 + (Math.random() - 0.5) * 220}deg) scale(0.8)`, opacity: 0 }],
      { duration: 1500 + Math.random() * 700, easing: 'cubic-bezier(.3,.6,.4,1)' }
    ).onfinish = () => f.remove();
  };

  const pick = (now) => {
    const W = window.innerWidth, H = window.innerHeight;
    // the next waypoint is always roughly AHEAD of the bird, well inside the screen: long graceful sweeps, never a sudden U-turn
    for (let i = 0; i < 10; i++) {
      const a = s.th + (Math.random() - 0.5) * 1.8, d = 320 + Math.random() * 340;
      const x = s.x + Math.cos(a) * d, y = s.y + Math.sin(a) * d;
      if (x > 120 && x < W - 120 && y > 110 && y < H - 110) { s.tx = x; s.ty = y; s.nextPick = now + 5000 + Math.random() * 3000; return; }
    }
    s.tx = W / 2 + (Math.random() - 0.5) * W * 0.4; s.ty = H / 2 + (Math.random() - 0.5) * H * 0.4; s.nextPick = now + 4000;
  };

  const tick = (now) => {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const W = window.innerWidth, H = window.innerHeight;
    const homing = s.mode === 'home';
    const age = (now - s.born) / 1000;
    const dist = homing ? Math.hypot(s.tx - s.x, s.ty - s.y) : 1e9;

    /* flap in bursts, glide in between (just like a big soaring bird) */
    if (!homing && now > s.modeUntil) {
      s.flapping = !s.flapping;
      s.modeUntil = now + (s.flapping ? 2200 + Math.random() * 1800 : 2600 + Math.random() * 3600);
    }
    let ampT;
    if (homing) ampT = dist < 60 ? 0.04 : dist < 330 ? 1.05 : 0.8;   // strong flaring beats on the way in, wings spread for the last bit
    else if (s.takeoff && age < 1.8) ampT = 1.25;                      // powerful take-off beats
    else ampT = s.flapping ? 1 : 0.04;
    s.amp += (ampT - s.amp) * Math.min(1, dt * (ampT > s.amp ? 3 : 1.5));
    s.phase += dt * (1.65 + 1.1 * s.amp + (s.takeoff && age < 1.8 ? 0.5 : 0));
    const st = stroke(s.phase);

    /* steering: bank first, the turn follows the bank */
    let bankT = 0;
    if (homing) {
      const want = Math.atan2(s.ty - s.y, s.tx - s.x);
      bankT = dist < 45 ? 0 : Math.max(-0.62, Math.min(0.62, wrap(want - s.th) * 1.4));
    } else {
      /* one smooth steering rule: pull toward the waypoint + a soft push away from the screen edges (felt before the bird gets there) */
      const M = 200, px = s.x + Math.cos(s.th) * 150, py = s.y + Math.sin(s.th) * 150;
      const push = (d) => Math.pow(Math.max(0, (M - d) / M), 1.5);
      const rx = push(px) - push(W - px), ry = push(py) - push(H - py);
      const near = Math.hypot(rx, ry);
      if (s.circle > 0) {            // a wide, lazy soaring circle (it ends before it would reach an edge)
        bankT = s.circleDir * 0.5; s.circle -= dt;
        if (near > 0.08) s.circle = 0;
        if (s.circle <= 0) pick(now);
      } else {
        if (Math.hypot(s.tx - s.x, s.ty - s.y) < 150 || now > s.nextPick) pick(now);
        const w0 = Math.atan2(s.ty - s.y, s.tx - s.x) + 0.26 * Math.sin(now / 1700) + 0.16 * Math.sin(now / 710 + 1.3); // gentle wandering
        const want = Math.atan2(Math.sin(w0) + ry * 5, Math.cos(w0) + rx * 5);
        bankT = Math.max(-0.7, Math.min(0.7, wrap(want - s.th) * 1.3));
        const roomy = s.x > 300 && s.x < W - 300 && s.y > 260 && s.y < H - 260;
        if (!s.flapping && roomy && !s.takeoff && now > s.nextCircle) { s.circle = 3.8 + Math.random() * 2; s.circleDir = Math.random() < 0.5 ? -1 : 1; s.nextCircle = now + 16000 + Math.random() * 9000; }
      }
    }
    s.bank += (bankT - s.bank) * Math.min(1, dt * 2.6);
    s.th += s.bank * 1.7 * dt;

    /* speed: faster while flapping, a little surge on every down-stroke */
    const vT = homing ? Math.max(40, Math.min(150, dist * 0.9)) : 112 + 55 * s.amp;
    s.v += (vT - s.v) * Math.min(1, dt * 1.2);
    const v = s.v * (1 - 0.07 * s.amp * st);
    if (homing && dist < 45) { const k = Math.min(1, dt * 5); s.x += (s.tx - s.x) * k; s.y += (s.ty - s.y) * k; }
    else { s.x += Math.cos(s.th) * v * dt; s.y += Math.sin(s.th) * v * dt; }

    /* what the drawing looks like: heading, size */
    let target = s.th;
    if (s.takeoff && age < 0.7) target = NATIVE + wrap(s.th - NATIVE) * easeOut(age / 0.7);
    if (homing && dist < 110) { const w = 1 - dist / 110; target = s.th + wrap(NATIVE - s.th) * (w * w * (3 - 2 * w)); }
    s.rv += wrap(target - s.rv) * Math.min(1, dt * 10);
    if (homing) { const w = Math.max(0, Math.min(1, 1 - dist / 320)); s.scale = lerp(s.scale0, s.s1, w * w * (3 - 2 * w)); }
    else if (s.takeoff && age < 0.9) s.scale = lerp(s.from, 1, easeOut(age / 0.9));
    else s.scale = 1 + 0.04 * Math.sin(now / 2300) - 0.03 * s.amp * st;   // gently rises and sinks

    bird.style.transform = `translate(${s.x - S / 2}px, ${s.y - S / 2}px) scale(${s.scale})`;
    drawBird(parts, { phase: s.phase, amp: s.amp, bank: s.bank, rot: (s.rv * 180) / Math.PI });
    if (s.amp > 0.6 && now - s.lf > 520) { s.lf = now; feather(s.x - Math.cos(s.th) * 18, s.y - Math.sin(s.th) * 18); }

    if (homing && dist < 2.5) land();
  };

  const land = () => {
    cancelAnimationFrame(raf);
    const b = bird, logo = s.logo, r = s.rect;
    bird = null; s.mode = 'idle';
    mark(false); store(false);
    b.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' }).onfinish = () => b.remove();
    ring(s.tx, s.ty, r.width * 1.8);
    for (let k = 0; k < 5; k++) feather(s.tx, s.ty);
    logo?.animate([{ transform: 'scale(0.7) rotate(-10deg)' }, { transform: 'scale(1.18) rotate(6deg)', offset: 0.55 }, { transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.3,.7,.3,1)' });
  };

  const start = (cx, cy, logoPx, takeoff) => {
    parts = makeBirdParts(S);
    bird = document.createElement('span');
    bird.className = 'fly-bird';
    bird.style.cssText = `width:${S}px;height:${S}px;color:var(--text)`;
    bird.appendChild(parts.svg);
    L.appendChild(bird);
    const now = performance.now();
    Object.assign(s, {
      mode: 'roam', x: cx, y: cy, v: takeoff ? 60 : 130, born: now, takeoff, from: Math.max(0.25, (logoPx * 1.25) / WING_PX), scale: 1, bank: 0,
      th: takeoff ? Math.atan2(window.innerHeight / 2 - cy, window.innerWidth / 2 - cx) : (cx < window.innerWidth / 2 ? 0 : Math.PI), // take off toward the middle of the screen amp: takeoff ? 0 : 0.8, flapping: true, modeUntil: now + 3000,
      circle: 0, nextCircle: now + 9000, lf: now, phase: Math.random(),
    });
    s.rv = takeoff ? NATIVE : s.th;
    pick(now);
    last = now;
    mark(true); store(true);
    if (takeoff) { ring(cx, cy, logoPx * 1.6); for (let k = 0; k < 6; k++) later(() => feather(cx, cy, 1.4), k * 90); }
    raf = requestAnimationFrame(tick);
  };

  return {
    out(r) { if (s.mode === 'idle') start(r.left + r.width / 2, r.top + r.height / 2, r.width, true); },
    home() {
      if (s.mode !== 'roam' || !bird) return;
      const logo = [...document.querySelectorAll('.logo')].find((el) => el.getBoundingClientRect().width > 0);
      const r = logo ? logo.getBoundingClientRect() : { left: 40, top: 40, width: 36, height: 36 };
      Object.assign(s, { mode: 'home', logo, rect: r, tx: r.left + r.width / 2, ty: r.top + r.height / 2, scale0: s.scale, s1: (r.width * 1.25) / WING_PX, circle: 0 });
    },
    restore() {
      let was = false;
      try { was = sessionStorage.getItem(KEY) === '1'; } catch (e) { /* ignore */ }
      if (was) start(-60, 90 + Math.random() * Math.max(10, window.innerHeight - 180), 36, false); // flies back in from the screen edge
    },
    destroy() { cancelAnimationFrame(raf); timers.forEach(clearTimeout); L.replaceChildren(); delete document.documentElement.dataset.bird; },
  };
}
// ==== ENGINE END

export default function NestBird() {
  const layer = useRef(null);
  useEffect(() => {
    const L = layer.current;
    if (!L) return undefined;
    const bird = createBird(L);
    const onOut = (e) => { if (!reduced()) bird.out(e.detail); };
    const onHome = () => bird.home();
    window.addEventListener('nest-bird:out', onOut);
    window.addEventListener('nest-bird:home', onHome);
    if (!reduced()) bird.restore();
    return () => { window.removeEventListener('nest-bird:out', onOut); window.removeEventListener('nest-bird:home', onHome); bird.destroy(); };
  }, []);

  return <div className="lg-fly nest-bird-layer" ref={layer} aria-hidden="true" />;
}