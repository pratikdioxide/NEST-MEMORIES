'use client';
import { useEffect, useRef } from 'react';

/* The Nest bird. Click the bird logo in the left panel: it bursts out of the panel and wanders around the whole site (it keeps flying when you change page).
   Click the "Nest" word and it loops back and lands in its place, with the same wing-beat / feather flight as the login page. */
const S = 64;               // bird size while flying (px)
const NATIVE = -28;         // /nest-icon.svg faces up-right (degrees, CSS y-down)
const KEY = 'nest-bird';
const INTRO = 'nest-bird-intro'; // set by the login page: the bird follows you in, roams for a while, then is gone
const STAY = 25000;
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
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

/* the way back: a loop-the-loop in the middle, then a soft landing exactly on the logo */
function planReturn(x0, y0, x1, y1, W, H, s0, s1) {
  const dir = x1 >= x0 ? 1 : -1;
  const R = Math.min(W, H) * 0.1;
  const N = 140;
  const raw = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const p = easeInOut(t);
    let x = lerp(x0, x1, p);
    let y = lerp(y0, y1, p) - Math.sin(p * Math.PI) * H * 0.07;
    const u = Math.min(1, Math.max(0, (t - 0.12) / 0.4));
    if (u > 0 && u < 1) { const a = u * Math.PI * 2; x += dir * R * Math.sin(a); y -= R * (1 - Math.cos(a)); }
    raw.push({ t, x, y });
  }
  const ang = [];
  let prev = 0;
  for (let i = 0; i <= N; i++) {
    const a = raw[Math.min(N, i + 1)], b = raw[Math.max(0, i - 1)];
    let deg = (Math.atan2(a.y - b.y, dir * (a.x - b.x)) * 180) / Math.PI;
    if (i > 0) { while (deg - prev > 180) deg -= 360; while (deg - prev < -180) deg += 360; }
    ang.push(deg); prev = deg;
  }
  const sm = ang.map((_, i) => { let s = 0, c = 0; for (let k = -3; k <= 3; k++) { const j = i + k; if (j >= 0 && j <= N) { s += ang[j]; c++; } } return s / c; });
  return raw.map((pt, i) => {
    const t = pt.t;
    const land = easeInOut(Math.min(1, Math.max(0, (t - 0.82) / 0.18))); // last stretch: turn upright and face the right way
    const rot = lerp(sm[i] - NATIVE, 0, land);
    const sx = lerp(dir, 1, land);
    const scale = lerp(s0, s1, easeInOut(Math.min(1, Math.max(0, (t - 0.35) / 0.65))));
    return { ...pt, rot, sx, scale };
  });
}

export default function NestBird() {
  const layer = useRef(null);

  useEffect(() => {
    const L = layer.current;
    if (!L) return undefined;
    let raf = 0, bird = null, last = 0;
    const timers = [];
    const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); };
    const s = { mode: 'idle', x: 0, y: 0, th: 0, v: 0, tx: 0, ty: 0, born: 0, from: 1, takeoff: false, scale: 1, lf: 0, nextPick: 0, nextLoop: 0, until: 0, loopLeft: 0, loopDir: -1, dirT: 1, flip: 1, rot: null };
    const mark = (v) => { if (v) document.documentElement.dataset.bird = 'out'; else delete document.documentElement.dataset.bird; };
    const store = (v) => { try { if (v) sessionStorage.setItem(KEY, '1'); else sessionStorage.removeItem(KEY); } catch (e) { /* private mode */ } };

    const makeBird = () => {
      const b = document.createElement('span');
      b.className = 'fly-bird';
      b.style.cssText = `width:${S}px;height:${S}px`;
      const f = document.createElement('span');
      f.className = 'fly-flap';
      b.appendChild(f);
      L.appendChild(b);
      f.animate(
        [{ transform: 'rotate(45deg) scaleX(1) rotate(-45deg)' }, { transform: 'rotate(45deg) scaleX(0.55) rotate(-45deg) translateY(-2%)' }],
        { duration: 250, direction: 'alternate', iterations: Infinity, easing: 'ease-in-out' }
      );
      return b;
    };
    const ring = (x, y, size) => {
      const r = document.createElement('span');
      r.className = 'fly-ring';
      r.style.cssText = `left:${x}px;top:${y}px;width:${size}px;height:${size}px`;
      L.appendChild(r);
      r.animate([{ transform: 'translate(-50%,-50%) scale(0.3)', opacity: 0.55 }, { transform: 'translate(-50%,-50%) scale(2.4)', opacity: 0 }], { duration: 900, easing: 'cubic-bezier(.2,.7,.2,1)' }).onfinish = () => r.remove();
    };
    const feather = (x, y) => {
      const f = document.createElement('span');
      f.className = 'fly-feather';
      const dx = (Math.random() - 0.5) * 70, dy = 50 + Math.random() * 80, r0 = Math.random() * 360;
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
      s.tx = 70 + Math.random() * Math.max(10, W - 140);
      s.ty = 70 + Math.random() * Math.max(10, H - 140);
      s.nextPick = now + 4000 + Math.random() * 5000;
    };

    const tick = (now) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (s.loopLeft > 0) { // now and then: one proper loop-the-loop (turn direction is fixed for the whole loop)
        const w = 2.6 * dt;
        s.th += s.loopDir * w;
        s.loopLeft -= w;
      } else {
        const want = Math.atan2(s.ty - s.y, s.tx - s.x);
        let d = want - s.th;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        const m = 2.2 * dt;
        s.th += Math.max(-m, Math.min(m, d));
        if (Math.hypot(s.tx - s.x, s.ty - s.y) < 90 || now > s.nextPick) pick(now);
        if (now > s.nextLoop) {
          const right = Math.cos(s.th) >= 0;
          s.loopLeft = Math.PI * 2; s.loopDir = right ? -1 : 1; s.dirT = right ? 1 : -1; // loop upwards, facing the same way all the way round
          s.nextLoop = now + 10000 + Math.random() * 7000;
        }
      }
      s.v = lerp(s.v, 140 + Math.sin(now / 1400) * 12, Math.min(1, dt * 1.5));
      s.x += Math.cos(s.th) * s.v * dt;
      s.y += Math.sin(s.th) * s.v * dt;
      const vx = Math.cos(s.th), vy = Math.sin(s.th);
      if (s.loopLeft <= 0 && Math.abs(vx) > 0.2) s.dirT = vx >= 0 ? 1 : -1; // small dead-zone near straight up / down: no flicker
      s.flip += Math.max(-dt * 7, Math.min(dt * 7, s.dirT - s.flip));      // the bird turns around smoothly instead of snapping
      let deg = (Math.atan2(vy, s.dirT * vx) * 180) / Math.PI - NATIVE;
      if (s.rot === null) s.rot = deg;
      while (deg - s.rot > 180) deg -= 360;
      while (deg - s.rot < -180) deg += 360;
      s.rot += (deg - s.rot) * Math.min(1, dt * 12);
      if (s.until && now > s.until) { lose(); return; }
      s.scale = s.takeoff ? lerp(s.from, 1, easeOut(Math.min(1, (now - s.born) / 900))) : 1;
      const bob = Math.sin(now / 350) * 3;
      bird.style.transform = `translate(${s.x - S / 2}px, ${s.y - S / 2 + bob}px) scale(${s.flip}, 1) rotate(${s.rot}deg) scale(${s.scale})`;
      if (now - s.lf > 650) { s.lf = now; feather(s.x, s.y); }
    };

    const lose = () => { // the bird has had its fun: it fades out and is gone (the logo comes back)
      cancelAnimationFrame(raf);
      s.mode = 'gone';
      const b = bird;
      mark(false); store(false);
      b.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1400, fill: 'forwards' }).onfinish = () => { b.remove(); if (bird === b) bird = null; s.mode = 'idle'; };
    };

    const start = (cx, cy, logoPx, takeoff, limited) => {
      bird = makeBird();
      const now = performance.now();
      s.mode = 'roam'; s.x = cx; s.y = cy; s.v = 70; s.born = now; s.takeoff = takeoff; s.from = Math.max(0.3, logoPx / S);
      s.th = takeoff ? -Math.PI / 3 : (cx < window.innerWidth / 2 ? 0 : Math.PI);
      s.lf = now; s.nextLoop = now + 5000; s.loopLeft = 0; s.rot = null; s.dirT = Math.cos(s.th) >= 0 ? 1 : -1; s.flip = s.dirT;
      pick(now);
      last = now;
      s.until = limited ? now + STAY : 0;
      mark(true); if (!limited) store(true);
      if (takeoff) { ring(cx, cy, logoPx * 1.6); for (let k = 0; k < 6; k++) later(() => feather(cx, cy), k * 90); }
      raf = requestAnimationFrame(tick);
    };

    const onOut = (e) => {
      if (s.mode !== 'idle' || reduced()) return;
      const r = e.detail;
      start(r.left + r.width / 2, r.top + r.height / 2, r.width, true);
    };

    const onHome = () => {
      if (s.mode !== 'roam' || !bird) return;
      cancelAnimationFrame(raf);
      s.mode = 'home';
      const W = window.innerWidth, H = window.innerHeight;
      const logo = [...document.querySelectorAll('.logo')].find((el) => el.getBoundingClientRect().width > 0);
      const r = logo ? logo.getBoundingClientRect() : { left: 40, top: 40, width: 36, height: 36 };
      const tx = r.left + r.width / 2, ty = r.top + r.height / 2;
      const pts = planReturn(s.x, s.y, tx, ty, W, H, s.scale, r.width / S);
      const DUR = 2600;
      const b = bird;
      b.animate(
        pts.map((p) => ({ offset: p.t, transform: `translate(${p.x - S / 2}px, ${p.y - S / 2}px) scale(${p.sx}, 1) rotate(${p.rot}deg) scale(${p.scale})` })),
        { duration: DUR, easing: 'linear', fill: 'forwards' }
      ).onfinish = () => {
        b.remove(); bird = null; s.mode = 'idle';
        mark(false); store(false);
        ring(tx, ty, r.width * 1.8);
        for (let k = 0; k < 5; k++) feather(tx, ty);
        logo?.animate([{ transform: 'scale(0.7) rotate(-10deg)' }, { transform: 'scale(1.18) rotate(6deg)', offset: 0.55 }, { transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.3,.7,.3,1)' });
      };
      for (let k = 0; k < 10; k++) {
        const t = 0.05 + k * 0.08;
        const pt = pts[Math.min(pts.length - 1, Math.round(t * (pts.length - 1)))];
        later(() => feather(pt.x, pt.y), t * DUR);
      }
    };

    window.addEventListener('nest-bird:out', onOut);
    window.addEventListener('nest-bird:home', onHome);

    // the bird was out before a reload: it flies back in from the screen edge
    let wasOut = false;
    try { wasOut = sessionStorage.getItem(KEY) === '1'; } catch (e) { /* ignore */ }
    let intro = false;
    try { intro = sessionStorage.getItem(INTRO) === '1'; sessionStorage.removeItem(INTRO); } catch (e) { /* ignore */ }
    if (!reduced()) {
      if (intro) start(-40, 80 + Math.random() * Math.max(10, window.innerHeight - 160), 36, false, true);
      else if (wasOut) start(-40, 80 + Math.random() * Math.max(10, window.innerHeight - 160), 36, false);
    }

    return () => {
      window.removeEventListener('nest-bird:out', onOut);
      window.removeEventListener('nest-bird:home', onHome);
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
      L.replaceChildren();
      delete document.documentElement.dataset.bird;
    };
  }, []);

  return <div className="lg-fly nest-bird-layer" ref={layer} aria-hidden="true" />;
}