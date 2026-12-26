'use client';
import { useEffect, useRef } from 'react';

/* The Nest bird (original look). Click the bird logo in the left panel: it bursts out and flies freely around the site
   (keeps flying across page changes). Click "Nest" and it flies back along a smooth, room-aware curve to perch softly on the logo.
   Flight styles: soar, wave (bounding), figure8, loop (upward or downward depending on ceiling room), splitS (top-edge swoop),
   skim (fast banked arc with subtle depth scale), dive + flare pull-up, roll, doubleRoll, flutter (hover-and-dart), zig, curious. */
const S = 64;               // bird size while flying (px)
const NATIVE = -28;         // /nest-icon.svg faces up-right (degrees, CSS y-down)
const KEY = 'nest-bird';
const INTRO = 'nest-bird-intro'; // set by the login page: the bird follows you in, roams for a while, then perches/fades
const STAY = 25000;

const MARGIN_X = 44;
const TOP_HARD = 48;        // soft hard-floor ceiling so the bird never clips off the top bar
const TOP_SOFT = 155;       // starts banking smoothly away before ever reaching the top edge
const SIDE_SOFT = 125;
const BOT_SOFT = 115;

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rnd = (a, b) => a + Math.random() * (b - a);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isOut = () => document.documentElement.dataset.bird === 'out';
const normAng = (a) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};
const bez = (p0, p1, p2, p3, t) => {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
};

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

/* Smooth soft-clamping to keep path curves inside the viewport without sharp flat ceiling lines */
function softClamp(v, lo, hi, knee = 28) {
  if (v < lo + knee) {
    const d = lo + knee - v;
    return lo + knee - knee * Math.tanh(d / knee);
  }
  if (v > hi - knee) {
    const d = v - (hi - knee);
    return hi - knee + knee * Math.tanh(d / knee);
  }
  return v;
}

/* Computes a natural, velocity-continuous, room-aware flight back to the Nest logo:
   - Close to Nest (< 240px): soft curved flare-and-perch (no giant ceiling-smashing loop, short duration).
   - High near top edge: graceful downward swallow-dip crescent then smooth rising glide into the perch.
   - Open space: room-safe loop-the-loop (flips downward if ceiling room is tighter than room below). */
export function planReturn(st, x1, y1, W, H, s1) {
  const x0 = st.x;
  const y0 = st.y;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  const ux = Math.cos(st.th);
  const uy = Math.sin(st.th);
  const roomAbove = Math.max(0, Math.min(y0, y1) - TOP_HARD);
  const roomBelow = Math.max(0, H - 48 - Math.max(y0, y1));
  const nearNest = dist < 250;
  const nearTop = y0 < Math.min(210, H * 0.3);
  const minX = 34;
  const maxX = Math.max(minX + 40, W - 34);
  const minY = 34;
  const maxY = Math.max(minY + 40, H - 34);

  const N = 120;
  const raw = [];
  let mode = 'loop';

  if (nearNest) {
    mode = 'flare';
    // Choose a gentle arc that curves DOWN/AWAY from the top edge when perched near the top bar.
    const dropOut = clamp(65 + dist * 0.32, 70, 145);
    const outX = dist < 85 ? (x0 < W * 0.5 ? 78 : -78) : dx * 0.28 + (x0 < x1 ? -40 : 40);
    const h0 = clamp(dist * 0.45, 52, 120);
    // Initial control point continues the bird's real heading, damped downward if heading toward ceiling
    const p1x = softClamp(x0 + ux * h0, minX, maxX);
    const p1y = softClamp(y0 + Math.max(uy, nearTop ? 0.35 : -0.3) * h0 + (nearTop ? dropOut * 0.45 : 0), minY, maxY);
    // Second control point flares softly below/beside the Nest logo so the bird glides UP gently to perch
    const p2x = softClamp(x1 + outX * 0.65, minX, maxX);
    const p2y = softClamp(y1 + Math.min(dropOut, Math.max(42, roomBelow * 0.6)), minY, maxY);
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const p = easeInOut(t);
      const x = softClamp(bez(x0, p1x, p2x, x1, p), minX - 10, maxX + 10, 22);
      const y = softClamp(bez(y0, p1y, p2y, y1, p), minY - 6, maxY + 10, 22);
      raw.push({ t, x, y });
    }
  } else if (nearTop) {
    mode = 'dip';
    // Graceful downward crescent dip (swallow swooping under the eaves and rising softly to land)
    const dip = clamp(Math.min(185, roomBelow * 0.58), 85, 195);
    const h0 = clamp(dist * 0.28, 70, 165);
    const p1x = softClamp(x0 + ux * h0, minX, maxX);
    const p1y = softClamp(Math.max(y0 + uy * h0, y0 + dip * 0.72), minY, maxY);
    const p2x = softClamp(lerp(x0, x1, 0.76) + (x1 > x0 ? -40 : 40), minX, maxX);
    const p2y = softClamp(Math.max(y1 + dip * 0.88, y0 + dip * 0.78), minY, maxY);
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const p = easeInOut(t);
      const x = softClamp(bez(x0, p1x, p2x, x1, p), minX - 8, maxX + 8, 22);
      const y = softClamp(bez(y0, p1y, p2y, y1, p), minY - 6, maxY + 8, 22);
      raw.push({ t, x, y });
    }
  } else {
    // Open-space room-safe loop-the-loop: pick upward only when there is clean overhead clearance
    const loopUp = roomAbove >= 145 && roomAbove >= roomBelow * 0.55;
    const availY = loopUp ? roomAbove : roomBelow;
    const R = clamp(Math.min(W, H) * 0.095, 42, Math.max(42, Math.min(96, availY * 0.44)));
    const dir = x1 >= x0 ? 1 : -1;
    const signY = loopUp ? -1 : 1;
    const arcLift = loopUp ? -Math.min(H * 0.055, roomAbove * 0.45) : Math.min(H * 0.06, roomBelow * 0.45);
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const p = easeInOut(t);
      let x = lerp(x0, x1, p);
      let y = lerp(y0, y1, p) + Math.sin(p * Math.PI) * arcLift;
      const u = clamp((t - 0.14) / 0.44, 0, 1);
      if (u > 0 && u < 1) {
        const a = u * Math.PI * 2;
        x += dir * R * Math.sin(a);
        y += signY * R * (1 - Math.cos(a));
      }
      // Subtle lead blend from initial heading during the opening 12% so there is zero frame-0 snap
      const lead = (1 - easeOut(clamp(t / 0.18, 0, 1))) * t * 140;
      x += ux * lead;
      y += uy * lead;
      raw.push({
        t,
        x: softClamp(x, minX - 8, maxX + 8, 24),
        y: softClamp(y, minY - 6, maxY + 8, 24),
      });
    }
  }

  // Ensure exact start & end anchors
  raw[0].x = x0;
  raw[0].y = y0;
  raw[N].x = x1;
  raw[N].y = y1;

  // Compute smooth unwrapped heading & flip along the curve
  const frames = [];
  let prevDeg = st.rot !== null ? st.rot : ((Math.atan2(uy, st.flip * ux) * 180) / Math.PI - NATIVE);
  const startFlip = st.flip >= 0 ? 1 : -1;
  const dirAlong = x1 >= x0 ? 1 : -1;
  const rawAng = [];

  for (let i = 0; i <= N; i++) {
    const a = raw[Math.min(N, i + 1)];
    const b = raw[Math.max(0, i - 1)];
    const vx = a.x - b.x;
    const vy = a.y - b.y;
    const baseDir = i < 8 ? startFlip : (Math.abs(vx) > 0.25 ? (vx >= 0 ? 1 : -1) : dirAlong);
    let deg = (Math.atan2(vy, baseDir * vx) * 180) / Math.PI - NATIVE;
    while (deg - prevDeg > 180) deg -= 360;
    while (deg - prevDeg < -180) deg += 360;
    rawAng.push({ deg, sx: baseDir });
    prevDeg = deg;
  }

  // Smooth heading & flip with a gentle window
  for (let i = 0; i <= N; i++) {
    let sa = 0;
    let ss = 0;
    let c = 0;
    for (let k = -4; k <= 4; k++) {
      const j = i + k;
      if (j >= 0 && j <= N) {
        sa += rawAng[j].deg;
        ss += rawAng[j].sx;
        c += 1;
      }
    }
    const t = raw[i].t;
    const open = easeOut(clamp(t / 0.12, 0, 1));
    const land = easeInOut(clamp((t - 0.72) / 0.28, 0, 1));
    const startRot = st.rot !== null ? st.rot : sa / c;
    const rotBlend = lerp(startRot, sa / c, open);
    const sxBlend = lerp(st.flip, ss / c, open);
    // Keep final landing strictly upright (rot=0, sx=1) and preserve gentle scale settle
    frames.push({
      t,
      x: raw[i].x,
      y: raw[i].y,
      rot: lerp(rotBlend, 0, land),
      sx: lerp(sxBlend, 1, easeInOut(clamp((t - 0.65) / 0.35, 0, 1))),
      scale: lerp(st.scale, s1, easeInOut(clamp((t - (mode === 'flare' ? 0.1 : 0.38)) / (mode === 'flare' ? 0.9 : 0.62), 0, 1))),
    });
  }

  const baseDur = mode === 'flare'
    ? clamp(860 + dist * 2.8, 920, 1500)
    : mode === 'dip'
      ? clamp(1650 + dist * 0.95, 1750, 2350)
      : clamp(2050 + dist * 0.8, 2150, 2750);

  return { frames, dur: baseDur, mode };
}

export default function NestBird() {
  const layer = useRef(null);

  useEffect(() => {
    const L = layer.current;
    if (!L) return undefined;
    let raf = 0;
    let bird = null;
    let last = 0;
    const timers = [];
    const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.push(id); };

    const s = {
      mode: 'idle',
      x: 0,
      y: 0,
      th: 0,
      v: 0,
      vT: 140,
      turn: 2.2,
      tx: 0,
      ty: 0,
      born: 0,
      from: 1,
      takeoff: false,
      scale: 1,
      scaleT: 1,
      lf: 0,
      nextPick: 0,
      until: 0,
      entered: false,
      dirT: 1,
      flip: 1,
      rot: null,
      flapRate: 1,
      // Maneuver state
      man: null,
      nextMan: 0,
      lastMan: '',
      loopLeft: 0,
      loopDir: -1,
      loopRate: 2.6,
      spinLeft: 0,
      roll: 0,
      rollSpeed: 7,
      zs: 1,
      zt: 0,
      // Path-driven maneuvers (figure8, soar)
      pathT: 0,
      pathDur: 0,
      pathCx: 0,
      pathCy: 0,
      pathRx: 0,
      pathRy: 0,
      pathDir: 1,
      // Pointer tracking
      mx: -1,
      my: -1,
      mt: 0,
    };

    const mark = (v) => { if (v) document.documentElement.dataset.bird = 'out'; else delete document.documentElement.dataset.bird; };
    const store = (v) => { try { if (v) sessionStorage.setItem(KEY, '1'); else sessionStorage.removeItem(KEY); } catch (e) { /* private mode */ } };

    const makeBird = () => {
      const b = document.createElement('span');
      b.className = 'fly-bird';
      b.style.cssText = `width:${S}px;height:${S}px;opacity:1`;
      const f = document.createElement('span');
      f.className = 'fly-flap';
      b.appendChild(f);
      L.appendChild(b);
      b._fa = f.animate(
        [
          { transform: 'rotate(45deg) scaleX(1) rotate(-45deg)' },
          { transform: 'rotate(45deg) scaleX(0.5) rotate(-45deg) translateY(-3%)' },
        ],
        { duration: 245, direction: 'alternate', iterations: Infinity, easing: 'ease-in-out' },
      );
      return b;
    };

    const ring = (x, y, size) => {
      const r = document.createElement('span');
      r.className = 'fly-ring';
      r.style.cssText = `left:${x}px;top:${y}px;width:${size}px;height:${size}px`;
      L.appendChild(r);
      r.animate(
        [{ transform: 'translate(-50%,-50%) scale(0.3)', opacity: 0.55 }, { transform: 'translate(-50%,-50%) scale(2.4)', opacity: 0 }],
        { duration: 900, easing: 'cubic-bezier(.2,.7,.2,1)' },
      ).onfinish = () => r.remove();
    };

    const feather = (x, y, spread = 70) => {
      const f = document.createElement('span');
      f.className = 'fly-feather';
      const dx = (Math.random() - 0.5) * spread;
      const dy = 45 + Math.random() * 78;
      const r0 = Math.random() * 360;
      f.style.cssText = `left:${x}px;top:${y}px`;
      L.appendChild(f);
      f.animate(
        [
          { transform: `translate(-50%,-50%) rotate(${r0}deg) scale(${0.65 + Math.random() * 0.55})`, opacity: 0.6 },
          { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${r0 + (Math.random() - 0.5) * 240}deg) scale(0.75)`, opacity: 0 },
        ],
        { duration: 1450 + Math.random() * 700, easing: 'cubic-bezier(.3,.6,.4,1)' },
      ).onfinish = () => f.remove();
    };

    const featherBurst = (x, y, n = 3) => {
      for (let k = 0; k < n; k++) later(() => feather(x, y, 95), k * 70);
    };

    const pick = (now) => {
      const W = window.innerWidth;
      const H = window.innerHeight;
      // Bias slightly away from the very top ceiling so cruising stays lush and cinematic
      s.tx = SIDE_SOFT + Math.random() * Math.max(40, W - SIDE_SOFT * 2);
      s.ty = TOP_SOFT + Math.random() * Math.max(60, H - TOP_SOFT - BOT_SOFT);
      s.nextPick = now + 3800 + Math.random() * 4400;
    };

    const inLogoZone = (x, y) => x < 230 && y < 110;

    /* Choose an expressive, room-aware flying style. Never triggers upward loops when near the top edge. */
    const startMan = (now, W, H) => {
      const roomUp = s.y - TOP_SOFT;
      const roomDown = H - BOT_SOFT - s.y;
      const nearTop = s.y < Math.max(TOP_SOFT + 35, H * 0.25);
      const openMid = s.x > 190 && s.x < W - 190 && s.y > 190 && s.y < H - 190;
      const pool = ['glide', 'wave', 'roll', 'flutter', 'zig', 'skim'];

      if (nearTop) {
        // High near top side: favor gorgeous downward/horizontal styles instead of ceiling bumps!
        pool.push('splitS', 'splitS', 'dive', 'skim', 'wave');
      } else {
        if (openMid) pool.push('soar', 'figure8', 'doubleRoll');
        if (s.x > 165 && s.x < W - 165 && (roomUp > 105 || roomDown > 130)) pool.push('loop');
        if (s.y < H * 0.52 && H > 420) pool.push('dive');
      }

      // Chase cursor only when it's outside the top-left Nest logo zone (so tapping Nest stays effortless)
      if (s.mx >= 0 && now - s.mt < 3600 && !inLogoZone(s.mx, s.my)) {
        pool.push('curious');
      }

      const opts = pool.filter((t) => t !== s.lastMan);
      const type = opts[(Math.random() * opts.length) | 0] || 'wave';
      s.lastMan = type;
      const right = Math.cos(s.th) >= 0;
      s.man = { type, at: now, until: now + 2600, flared: false };

      if (type === 'loop') {
        // Flip loop downward when ceiling clearance is tighter than floor clearance
        const goUp = roomUp >= 115 && roomUp >= roomDown * 0.6;
        s.loopLeft = Math.PI * 2;
        s.loopRate = 2.65;
        s.loopDir = goUp ? (right ? -1 : 1) : (right ? 1 : -1);
        s.dirT = right ? 1 : -1;
        s.man.until = now + 3200;
        s.man.up = goUp;
      } else if (type === 'splitS') {
        // Half-roll + downward swoop away from the top side
        s.spinLeft = Math.PI;
        s.rollSpeed = 6.2;
        s.man.until = now + 2100;
        s.man.side = s.x < W * 0.5 ? 1 : -1;
        featherBurst(s.x, s.y, 2);
      } else if (type === 'roll') {
        s.spinLeft = Math.PI * 2;
        s.rollSpeed = 6.8;
        s.man.until = now + 1800;
      } else if (type === 'doubleRoll') {
        s.spinLeft = Math.PI * 4;
        s.rollSpeed = 8.4;
        s.man.until = now + 2300;
        featherBurst(s.x, s.y, 3);
      } else if (type === 'dive') {
        s.man.until = now + 2450;
        s.man.dir = right ? 1 : -1;
        ring(s.x, s.y, 34);
      } else if (type === 'glide') {
        s.man.until = now + 2800;
        s.man.side = right ? 1 : -1;
      } else if (type === 'wave') {
        s.man.until = now + 3400;
        s.man.dir = right ? 1 : -1;
      } else if (type === 'skim') {
        s.man.until = now + 2400;
        s.man.tx = right ? W - SIDE_SOFT - rnd(20, 90) : SIDE_SOFT + rnd(20, 90);
        s.man.ty = clamp(s.y + (nearTop ? rnd(120, 240) : rnd(-90, 140)), TOP_SOFT + 10, H - BOT_SOFT);
        featherBurst(s.x, s.y, 2);
      } else if (type === 'flutter') {
        s.man.until = now + 2600;
        s.man.darted = false;
        s.man.dartX = clamp(s.x + (right ? 1 : -1) * rnd(130, 240), SIDE_SOFT, W - SIDE_SOFT);
        s.man.dartY = clamp(s.y + rnd(-45, 70), TOP_SOFT + 15, H - BOT_SOFT);
      } else if (type === 'zig') {
        s.man.until = now + 2700;
        s.zt = 0;
        s.zs = Math.random() < 0.5 ? 1 : -1;
      } else if (type === 'figure8') {
        s.pathT = 0;
        s.pathDur = 4200;
        s.pathCx = clamp(W * 0.5 + rnd(-80, 80), 220, Math.max(220, W - 220));
        s.pathCy = clamp(s.y + (nearTop ? 130 : 0), TOP_SOFT + 90, Math.max(TOP_SOFT + 90, H - BOT_SOFT - 90));
        s.pathRx = clamp(W * 0.2, 120, 240);
        s.pathRy = clamp(H * 0.14, 70, 130);
        s.pathDir = right ? 1 : -1;
        s.man.until = now + s.pathDur;
      } else if (type === 'soar') {
        s.pathT = 0;
        s.pathDur = 3900;
        s.pathCx = clamp(s.x + (right ? 60 : -60), 190, Math.max(190, W - 190));
        s.pathCy = clamp(s.y + (nearTop ? 110 : 10), TOP_SOFT + 80, Math.max(TOP_SOFT + 80, H - BOT_SOFT - 80));
        s.pathRx = clamp(Math.min(W, H) * 0.16, 85, 165);
        s.pathRy = s.pathRx * 0.68;
        s.pathDir = right ? 1 : -1;
        s.man.until = now + s.pathDur;
      } else if (type === 'curious') {
        s.man.until = now + 3200;
      }
    };

    const endMan = (now) => {
      s.man = null;
      s.spinLeft = 0;
      s.roll = 0;
      s.scaleT = 1;
      s.nextMan = now + 1800 + Math.random() * 2900;
    };

    const tick = (now) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const W = window.innerWidth;
      const H = window.innerHeight;
      if (!s.entered && s.x > MARGIN_X - 8 && s.x < W - MARGIN_X + 8 && s.y > TOP_HARD - 6 && s.y < H - MARGIN_X + 8) {
        s.entered = true;
      }

      /* defaults, then current flight style modulates speed, turn rate, target, wing-beats, and subtle depth scale */
      s.vT = 142 + Math.sin(now / 1350) * 14;
      s.turn = 2.35;
      s.scaleT = 1;
      let rate = 1;
      let dive = false;
      let customPos = false;
      const m = s.man;

      if (s.entered && m) {
        const el = now - m.at;
        if (m.type === 'dive') {
          dive = true;
          if (el < 980) {
            s.tx = clamp(s.x + m.dir * 160, SIDE_SOFT, W - SIDE_SOFT);
            s.ty = H - BOT_SOFT - 10;
            s.vT = 320;
            s.turn = 3.8;
            s.scaleT = 1.09;
            rate = 0.14;
          } else {
            if (!m.flared) { m.flared = true; featherBurst(s.x, s.y, 3); }
            s.tx = clamp(s.x + m.dir * 230, SIDE_SOFT, W - SIDE_SOFT);
            s.ty = Math.max(TOP_SOFT + 40, H * 0.3);
            s.vT = 235;
            s.turn = 3.6;
            s.scaleT = 1;
            rate = 2.25;
          }
        } else if (m.type === 'splitS') {
          dive = el > 320 && el < 1300;
          s.tx = clamp(s.x + m.side * 220, SIDE_SOFT, W - SIDE_SOFT);
          s.ty = clamp(Math.max(s.y + 180, H * 0.56), TOP_SOFT + 80, H - BOT_SOFT);
          s.vT = el < 1200 ? 275 : 195;
          s.turn = 4.2;
          s.scaleT = 1 + Math.sin(clamp(el / 2100, 0, 1) * Math.PI) * 0.12;
          rate = el < 1200 ? 0.28 : 1.7;
        } else if (m.type === 'glide') {
          s.vT = 112;
          s.turn = 1.35;
          rate = 0.12;
          s.scaleT = 1.04;
        } else if (m.type === 'wave') {
          // Songbird bounding flight: flap up quickly -> fold wings & dip down gracefully
          const phase = (el / 1000) * Math.PI * 2.1;
          const up = Math.sin(phase) > 0;
          const waveY = clamp(s.y + Math.sin(phase) * -90, TOP_SOFT + 20, H - BOT_SOFT - 10);
          s.tx = clamp(s.x + m.dir * 210, SIDE_SOFT, W - SIDE_SOFT);
          s.ty = waveY;
          s.vT = up ? 168 : 210;
          s.turn = 4.0;
          rate = up ? 1.85 : 0.18;
        } else if (m.type === 'skim') {
          const p = clamp(el / 2400, 0, 1);
          s.tx = m.tx;
          s.ty = m.ty;
          s.vT = 285;
          s.turn = 3.2;
          s.scaleT = 1 + Math.sin(p * Math.PI) * 0.16;
          rate = p < 0.72 ? 0.55 : 1.65;
          dive = p > 0.15 && p < 0.7;
        } else if (m.type === 'flutter') {
          if (el < 1450) {
            // Hummingbird hover-bob looking at photos
            s.vT = 18;
            s.turn = 1.5;
            rate = 2.8;
          } else {
            // Playful quick dart away
            if (!m.darted) { m.darted = true; ring(s.x, s.y, 26); featherBurst(s.x, s.y, 2); }
            s.tx = m.dartX;
            s.ty = m.dartY;
            s.vT = 270;
            s.turn = 5.4;
            rate = 1.9;
          }
        } else if (m.type === 'zig') {
          s.vT = 225;
          s.turn = 6.2;
          rate = 1.45;
          s.zt += dt;
          if (s.zt > 0.42) { s.zt = 0; s.zs = -s.zs; }
          const a = s.th + s.zs * 1.05;
          s.tx = clamp(s.x + Math.cos(a) * 200, SIDE_SOFT, W - SIDE_SOFT);
          s.ty = clamp(s.y + Math.sin(a) * 200, TOP_SOFT, H - BOT_SOFT);
        } else if (m.type === 'figure8' || m.type === 'soar') {
          s.pathT += (dt * 1000) / s.pathDur;
          const u = clamp(s.pathT, 0, 1);
          const a = u * Math.PI * 2;
          let targetX;
          let targetY;
          if (m.type === 'figure8') {
            targetX = s.pathCx + s.pathDir * s.pathRx * Math.sin(a);
            targetY = s.pathCy + s.pathRy * Math.sin(a * 2) * 0.52;
            rate = 0.6 + Math.abs(Math.cos(a)) * 0.7;
            s.scaleT = 1 + Math.sin(a) * 0.08;
          } else {
            targetX = s.pathCx + s.pathDir * s.pathRx * Math.cos(a);
            targetY = s.pathCy + s.pathRy * Math.sin(a);
            rate = Math.sin(a) > 0.25 ? 0.16 : 0.95; // glides downwind, beats gently climbing
            s.scaleT = 1 + Math.sin(a) * 0.1;
          }
          // Steer smoothly toward moving curve point (never teleports from current spot)
          s.tx = clamp(targetX, SIDE_SOFT - 25, W - SIDE_SOFT + 25);
          s.ty = clamp(targetY, TOP_SOFT - 10, H - BOT_SOFT + 10);
          s.vT = clamp(Math.hypot(s.tx - s.x, s.ty - s.y) * 1.85 + 75, 110, 240);
          s.turn = 3.8;
          customPos = true;
        } else if (m.type === 'curious') {
          if (inLogoZone(s.mx, s.my)) {
            endMan(now);
          } else {
            s.tx = clamp(s.mx, SIDE_SOFT, W - SIDE_SOFT);
            s.ty = clamp(s.my, TOP_SOFT, H - BOT_SOFT);
            const dCur = Math.hypot(s.tx - s.x, s.ty - s.y);
            s.vT = clamp(dCur * 1.15 + 38, 36, 225);
            rate = dCur < 75 ? 2.2 : 1.25;
          }
        } else if (m.type === 'loop') {
          rate = 1.5;
        }

        const done = m.type === 'loop'
          ? s.loopLeft <= 0
          : (m.type === 'roll' || m.type === 'doubleRoll')
            ? s.spinLeft <= 0
            : (m.type === 'figure8' || m.type === 'soar')
              ? s.pathT >= 1
              : now > m.until;
        if (done) endMan(now);
      } else if (s.entered && now > s.nextMan && s.loopLeft <= 0) {
        startMan(now, W, H);
      }

      /* Smart aerodynamic steering */
      if (s.loopLeft > 0) {
        // Cancel upward loop cleanly if approaching ceiling too closely
        if (s.man?.up && s.y < TOP_HARD + 28 && Math.sin(s.th) < -0.25) {
          s.loopLeft = 0;
          endMan(now);
        } else {
          const w = s.loopRate * dt;
          s.th += s.loopDir * w;
          s.loopLeft -= w;
          rate = 1.55;
        }
      } else {
        const want = Math.atan2(s.ty - s.y, s.tx - s.x);
        const d = normAng(want - s.th);
        const mx = s.turn * dt;
        s.th += clamp(d, -mx, mx);
        if (!s.man && !customPos && (Math.hypot(s.tx - s.x, s.ty - s.y) < 95 || now > s.nextPick)) pick(now);
      }

      /* Smooth aerodynamic boundary cushion (replaces harsh Pong bounce on the top & sides!) */
      if (s.entered && s.loopLeft <= 0) {
        let fx = 0;
        let fy = 0;
        if (s.y < TOP_SOFT) {
          const p = (TOP_SOFT - s.y) / (TOP_SOFT - TOP_HARD);
          fy += clamp(p, 0, 1.8) ** 2 * 3.6; // smooth downward bank away from top edge
          // Gently encourage horizontal/downward glide instead of diving straight back up
          if (Math.sin(s.th) < -0.35 && s.y < TOP_HARD + 42 && !s.man) {
            s.tx = s.x + (Math.cos(s.th) >= 0 ? 220 : -220);
            s.ty = Math.max(TOP_SOFT + 65, H * 0.4);
          }
        } else if (s.y > H - BOT_SOFT) {
          const p = (s.y - (H - BOT_SOFT)) / (BOT_SOFT - MARGIN_X);
          fy -= clamp(p, 0, 1.8) ** 2 * 3.2;
        }
        if (s.x < SIDE_SOFT) {
          const p = (SIDE_SOFT - s.x) / (SIDE_SOFT - MARGIN_X);
          fx += clamp(p, 0, 1.8) ** 2 * 3.0;
        } else if (s.x > W - SIDE_SOFT) {
          const p = (s.x - (W - SIDE_SOFT)) / (SIDE_SOFT - MARGIN_X);
          fx -= clamp(p, 0, 1.8) ** 2 * 3.0;
        }
        if (fx !== 0 || fy !== 0) {
          const curX = Math.cos(s.th);
          const curY = Math.sin(s.th);
          const safeAng = Math.atan2(curY + fy * dt * 2.2, curX + fx * dt * 2.2);
          s.th += normAng(safeAng - s.th) * Math.min(1, dt * 8.5);
        }
      }

      s.v = lerp(s.v, s.vT, Math.min(1, dt * (dive ? 3.2 : 1.7)));
      s.x += Math.cos(s.th) * s.v * dt;
      s.y += Math.sin(s.th) * s.v * dt;

      /* Soft safety net: never clip off-screen, and steer gently instead of bouncing sharply */
      if (s.entered) {
        if (s.x < MARGIN_X) {
          s.x = MARGIN_X;
          if (Math.cos(s.th) < 0) s.th += normAng((Math.sin(s.th) >= 0 ? Math.PI * 0.42 : -Math.PI * 0.42) - s.th) * 0.5;
        } else if (s.x > W - MARGIN_X) {
          s.x = W - MARGIN_X;
          if (Math.cos(s.th) > 0) s.th += normAng((Math.sin(s.th) >= 0 ? Math.PI * 0.58 : -Math.PI * 0.58) - s.th) * 0.5;
        }
        if (s.y < TOP_HARD) {
          s.y = TOP_HARD;
          // Bank smoothly horizontally/slightly downward along the top bar — zero Pong reflection
          if (Math.sin(s.th) < 0) {
            const targetHoriz = Math.cos(s.th) >= 0 ? 0.28 : Math.PI - 0.28;
            s.th += normAng(targetHoriz - s.th) * 0.65;
          }
        } else if (s.y > H - MARGIN_X) {
          s.y = H - MARGIN_X;
          if (Math.sin(s.th) > 0) {
            const targetHoriz = Math.cos(s.th) >= 0 ? -0.28 : Math.PI + 0.28;
            s.th += normAng(targetHoriz - s.th) * 0.65;
          }
        }
      }

      const vx = Math.cos(s.th);
      const vy = Math.sin(s.th);
      if (s.loopLeft <= 0 && Math.abs(vx) > 0.2) s.dirT = vx >= 0 ? 1 : -1;
      s.flip += clamp(s.dirT - s.flip, -dt * 7.5, dt * 7.5);
      let deg = (Math.atan2(vy, s.dirT * vx) * 180) / Math.PI - NATIVE;
      if (s.rot === null) s.rot = deg;
      while (deg - s.rot > 180) deg -= 360;
      while (deg - s.rot < -180) deg += 360;
      s.rot += (deg - s.rot) * Math.min(1, dt * 11);

      let sq = 1;
      if (s.spinLeft > 0) {
        const w = s.rollSpeed * dt;
        s.roll += w;
        s.spinLeft -= w;
        sq = Math.cos(s.roll);
        if (Math.abs(sq) < 0.08) sq = sq < 0 ? -0.08 : 0.08;
      }

      if (s.until && now > s.until) { s.until = 0; goHome(true); return; }

      const targetScale = s.takeoff ? lerp(s.from, 1, easeOut(Math.min(1, (now - s.born) / 900))) : s.scaleT;
      s.scale = lerp(s.scale, targetScale, Math.min(1, dt * 4.2));
      const bob = Math.sin(now / 340) * (dive ? 1.2 : 3);
      bird.style.transform = `translate(${s.x - S / 2}px, ${s.y - S / 2 + bob}px) scale(${s.flip}, 1) rotate(${s.rot}deg) rotate(${NATIVE}deg) scale(1, ${sq}) rotate(${-NATIVE}deg) scale(${s.scale})`;

      // Smooth climb/descent-aware wing beat modulation
      const slopeBoost = vy < -0.22 ? 0.3 : vy > 0.32 ? -0.22 : 0;
      const wantRate = clamp(rate + slopeBoost, 0.12, 3.0);
      s.flapRate = lerp(s.flapRate, wantRate, Math.min(1, dt * 6));
      if (bird._fa) bird._fa.updatePlaybackRate(s.flapRate);

      if (now - s.lf > (dive ? 115 : 640)) {
        s.lf = now;
        feather(s.x, s.y);
      }
    };

    const lose = () => {
      cancelAnimationFrame(raf);
      s.mode = 'gone';
      const b = bird;
      mark(false);
      store(false);
      b.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1400, fill: 'forwards' }).onfinish = () => {
        b.remove();
        if (bird === b) bird = null;
        s.mode = 'idle';
      };
    };

    const start = (cx, cy, logoPx, takeoff, limited) => {
      bird = makeBird();
      const now = performance.now();
      s.mode = 'roam';
      s.x = cx;
      s.y = cy;
      s.v = takeoff ? 120 : 85;
      s.born = now;
      s.takeoff = takeoff;
      s.from = Math.max(0.3, logoPx / S);
      s.scale = takeoff ? s.from : 1;
      s.scaleT = 1;
      // Burst diagonally down-right into open screen space so takeoff never scrapes the top bar
      s.th = takeoff ? Math.PI * 0.22 : (cx < window.innerWidth / 2 ? 0.08 : Math.PI - 0.08);
      s.lf = now;
      s.nextMan = now + 2600;
      s.loopLeft = 0;
      s.spinLeft = 0;
      s.roll = 0;
      s.man = null;
      s.lastMan = '';
      s.entered = false;
      s.rot = null;
      s.flapRate = takeoff ? 2.1 : 1;
      s.dirT = Math.cos(s.th) >= 0 ? 1 : -1;
      s.flip = s.dirT;
      pick(now);
      last = now;
      s.until = limited ? now + STAY : 0;
      mark(true);
      if (!limited) store(true);
      if (takeoff) {
        ring(cx, cy, logoPx * 1.6);
        for (let k = 0; k < 6; k++) later(() => feather(cx, cy), k * 80);
      }
      raf = requestAnimationFrame(tick);
    };

    const onOut = (e) => {
      if (s.mode !== 'idle' || reduced()) return;
      const r = e.detail;
      start(r.left + r.width / 2, r.top + r.height / 2, r.width, true, false);
    };

    const goHome = (auto) => {
      if (s.mode !== 'roam' || !bird) return;
      const W = window.innerWidth;
      const H = window.innerHeight;
      const logo = [...document.querySelectorAll('.logo')].find((el) => el.getBoundingClientRect().width > 0);
      if (auto && !logo) { lose(); return; }
      cancelAnimationFrame(raf);
      s.mode = 'home';
      const r = logo ? logo.getBoundingClientRect() : { left: 40, top: 40, width: 36, height: 36 };
      const tx = r.left + r.width / 2;
      const ty = r.top + r.height / 2;
      const { frames, dur, mode } = planReturn(s, tx, ty, W, H, r.width / S);
      const DUR = auto ? Math.round(dur * 1.65) : dur;
      const b = bird;
      // Gentle wing-brake flare on final approach
      b._fa?.updatePlaybackRate(mode === 'flare' ? 1.9 : 1.55);
      later(() => { if (s.mode === 'home') b._fa?.updatePlaybackRate(2.2); }, DUR * 0.72);
      b.animate(
        frames.map((p) => ({
          offset: p.t,
          transform: `translate(${p.x - S / 2}px, ${p.y - S / 2}px) scale(${p.sx}, 1) rotate(${p.rot}deg) scale(${p.scale})`,
        })),
        { duration: DUR, easing: 'linear', fill: 'forwards' },
      ).onfinish = () => {
        b.remove();
        bird = null;
        s.mode = 'idle';
        mark(false);
        store(false);
        ring(tx, ty, r.width * 1.8);
        for (let k = 0; k < 5; k++) feather(tx, ty);
        logo?.animate(
          [
            { transform: 'scale(0.72) rotate(-9deg)' },
            { transform: 'scale(1.16) rotate(5deg)', offset: 0.55 },
            { transform: 'none' },
          ],
          { duration: 480, easing: 'cubic-bezier(.3,.7,.3,1)' },
        );
      };
      const drops = mode === 'flare' ? 4 : 9;
      for (let k = 0; k < drops; k++) {
        const t = 0.08 + k * (0.78 / drops);
        const pt = frames[Math.min(frames.length - 1, Math.round(t * (frames.length - 1)))];
        later(() => feather(pt.x, pt.y), t * DUR);
      }
    };

    const onHome = () => goHome(false);
    const onMove = (e) => { s.mx = e.clientX; s.my = e.clientY; s.mt = performance.now(); };

    window.addEventListener('nest-bird:out', onOut);
    window.addEventListener('nest-bird:home', onHome);
    window.addEventListener('pointermove', onMove, { passive: true });

    let wasOut = false;
    try { wasOut = sessionStorage.getItem(KEY) === '1'; } catch (e) { /* ignore */ }
    let intro = false;
    try { intro = sessionStorage.getItem(INTRO) === '1'; sessionStorage.removeItem(INTRO); } catch (e) { /* ignore */ }
    if (!reduced()) {
      if (intro) start(-40, 120 + Math.random() * Math.max(40, window.innerHeight - 240), 36, false, true);
      else if (wasOut) start(-40, 120 + Math.random() * Math.max(40, window.innerHeight - 240), 36, false, false);
    }

    return () => {
      window.removeEventListener('nest-bird:out', onOut);
      window.removeEventListener('nest-bird:home', onHome);
      window.removeEventListener('pointermove', onMove);
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
      L.replaceChildren();
      delete document.documentElement.dataset.bird;
    };
  }, []);

  return <div className="lg-fly nest-bird-layer" ref={layer} aria-hidden="true" />;
}