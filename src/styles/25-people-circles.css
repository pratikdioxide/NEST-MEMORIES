'use client';
import { useEffect, useRef } from 'react';
import * as THREE from 'three';

/* The Nest bird, now a real 3D bird drawn with three.js on a transparent full-screen canvas.
   Same API as before: releaseBird (click logo), callBirdHome (click "Nest"), session persistence, login intro.
   Maneuvers while roaming: loop-the-loop, barrel roll, dive + pull-up, glide, hover, zig-zag, chase the cursor.
   Extras: banking in turns, wing sweep + elbow lag, head bob, tail fan, feather / ring / speed-dust particles. */
const S = 64;                // bird size while flying (px)
const KEY = 'nest-bird';
const INTRO = 'nest-bird-intro';
const STAY = 25000;
const TILT = 0.55;           // how much we look down on the bird so both wings show
const C = { body: 0x4f8cff, belly: 0xeaf2ff, wing: 0x2f64d9, tip: 0x1b3f9e, beak: 0xffb020, fx: 0x8fb8ff };

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const rnd = (a, b) => a + Math.random() * (b - a);
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isOut = () => document.documentElement.dataset.bird === 'out';

export function releaseBird(e) {
  e.preventDefault();
  if (isOut() || reduced()) return;
  window.dispatchEvent(new CustomEvent('nest-bird:out', { detail: e.currentTarget.getBoundingClientRect() }));
}
export function callBirdHome(e) {
  if (!isOut()) return;
  e.preventDefault();
  window.dispatchEvent(new Event('nest-bird:home'));
}

/* return path: loop-the-loop in the middle, then a soft landing on the logo. Angles in radians (world, y up). */
function planReturn(x0, y0, x1, y1, W, H, s0, s1) {
  const dir = x1 >= x0 ? 1 : -1, R = Math.min(W, H) * 0.1, N = 140, raw = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N, p = easeInOut(t);
    let x = lerp(x0, x1, p), y = lerp(y0, y1, p) - Math.sin(p * Math.PI) * H * 0.07;
    const u = clamp((t - 0.12) / 0.4, 0, 1);
    if (u > 0 && u < 1) { const a = u * Math.PI * 2; x += dir * R * Math.sin(a); y -= R * (1 - Math.cos(a)); }
    raw.push({ t, x, y });
  }
  const ang = []; let prev = 0;
  for (let i = 0; i <= N; i++) {
    const a = raw[Math.min(N, i + 1)], b = raw[Math.max(0, i - 1)];
    let d = Math.atan2(a.y - b.y, dir * (a.x - b.x));
    if (i > 0) { while (d - prev > Math.PI) d -= 2 * Math.PI; while (d - prev < -Math.PI) d += 2 * Math.PI; }
    ang.push(d); prev = d;
  }
  const sm = ang.map((_, i) => { let s = 0, c = 0; for (let k = -3; k <= 3; k++) { const j = i + k; if (j >= 0 && j <= N) { s += ang[j]; c++; } } return s / c; });
  return raw.map((pt, i) => {
    const t = pt.t, land = easeInOut(clamp((t - 0.82) / 0.18, 0, 1));
    return { ...pt, land, pitch: lerp(-sm[i], 0, land), flip: lerp(dir, 1, land), scale: lerp(s0, s1, easeInOut(clamp((t - 0.35) / 0.65, 0, 1))) };
  });
}

/* ---------- the 3D bird (faces +x, wings along ±z, y up) ---------- */
function buildBird() {
  const geos = [], mats = [];
  const G = (g) => { geos.push(g); return g; };
  const M = (color, extra) => { const m = new THREE.MeshStandardMaterial({ color, roughness: 0.55, flatShading: true, transparent: true, ...extra }); mats.push(m); return m; };
  const mBody = M(C.body), mBelly = M(C.belly), mWing = M(C.wing), mTip = M(C.tip), mBeak = M(C.beak), mEye = M(0xffffff), mPupil = M(0x111827);
  const root = new THREE.Group(), rig = new THREE.Group();
  rig.rotation.order = 'YZX'; // roll, then pitch, then yaw (turn-around)
  root.add(rig);

  const body = new THREE.Mesh(G(new THREE.SphereGeometry(1, 14, 10)), mBody); body.scale.set(1.6, 0.85, 0.8);
  const belly = new THREE.Mesh(G(new THREE.SphereGeometry(1, 12, 8)), mBelly); belly.scale.set(1.42, 0.55, 0.72); belly.position.set(0.05, -0.3, 0);
  rig.add(body, belly);

  const head = new THREE.Group(); head.position.set(1.4, 0.45, 0);
  head.add(new THREE.Mesh(G(new THREE.SphereGeometry(0.58, 14, 10)), mBody));
  const beak = new THREE.Mesh(G(new THREE.ConeGeometry(0.17, 0.7, 8).rotateZ(-Math.PI / 2)), mBeak); beak.position.set(0.8, -0.04, 0);
  head.add(beak);
  [1, -1].forEach((sd) => {
    const e = new THREE.Mesh(G(new THREE.SphereGeometry(0.13, 8, 6)), mEye); e.position.set(0.3, 0.16, sd * 0.42);
    const p = new THREE.Mesh(G(new THREE.SphereGeometry(0.07, 6, 5)), mPupil); p.position.set(0.39, 0.16, sd * 0.45);
    head.add(e, p);
  });
  rig.add(head);

  const tail = new THREE.Group(); tail.position.set(-1.5, 0.05, 0);
  const tailF = [];
  for (let i = 0; i < 5; i++) {
    const f = new THREE.Mesh(G(new THREE.BoxGeometry(1.2, 0.05, 0.3).translate(-0.6, 0, 0)), i % 2 ? mWing : mTip);
    f.userData.base = (i - 2) * 0.2; tail.add(f); tailF.push(f);
  }
  rig.add(tail);

  const wings = [1, -1].map((side) => {
    const pivot = new THREE.Group(); pivot.position.set(0.2, 0.4, side * 0.5);
    pivot.add(new THREE.Mesh(G(new THREE.BoxGeometry(1.05, 0.07, 1.3).translate(0, 0, side * 0.65)), mWing));
    const elbow = new THREE.Group(); elbow.position.z = side * 1.3; pivot.add(elbow);
    for (let i = 0; i < 5; i++) {
      const L = 1.6 - i * 0.15;
      const f = new THREE.Mesh(G(new THREE.BoxGeometry(0.28, 0.04, L).translate(0, 0, side * L / 2)), i > 2 ? mTip : mWing);
      f.position.x = 0.4 - i * 0.22; f.rotation.y = side * -(i * 0.08 - 0.06); elbow.add(f);
    }
    rig.add(pivot);
    return { pivot, elbow, side };
  });

  const lights = [new THREE.HemisphereLight(0xffffff, 0x8899bb, 1.1), new THREE.DirectionalLight(0xffffff, 1.8)];
  lights[1].position.set(-1, 2, 3);
  root.add(...lights);
  return { root, rig, head, tail, tailF, wings, mats, dispose: () => { geos.forEach((g) => g.dispose()); mats.forEach((m) => m.dispose()); } };
}

export default function NestBird() {
  const layer = useRef(null);

  useEffect(() => {
    const L = layer.current;
    if (!L) return undefined;
    let raf = 0, last = 0, B = null, renderer = null, scene = null, camera = null;
    const fx = [], timers = [];
    const later = (fn, ms) => { timers.push(setTimeout(fn, ms)); };
    const s = {
      mode: 'idle', x: 0, y: 0, th: 0, v: 0, vT: 140, tx: 0, ty: 0, born: 0, from: 1, takeoff: false, scale: 1, lf: 0, ld: 0,
      nextPick: 0, nextMan: 0, until: 0, loopLeft: 0, loopDir: -1, spinLeft: 0, dirT: 1, flip: 1, pitch: null, roll: 0, bank: 0,
      phase: 0, amp: 0.7, rate: 12, sweep: 0, pitchX: 0, turn: 2.2, man: null, lastMan: '', zs: 1, zt: 0, fade: 0, hs: 0, mx: -1, my: -1, mt: 0,
    };
    const mark = (v) => { if (v) document.documentElement.dataset.bird = 'out'; else delete document.documentElement.dataset.bird; };
    const store = (v) => { try { if (v) sessionStorage.setItem(KEY, '1'); else sessionStorage.removeItem(KEY); } catch (e) { /* private mode */ } };

    /* ---------- renderer ---------- */
    const ensureGL = () => {
      if (renderer) return;
      const W = window.innerWidth, H = window.innerHeight;
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(W, H);
      Object.assign(renderer.domElement.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', filter: 'drop-shadow(0 14px 10px color-mix(in srgb, var(--text, #000) 22%, transparent))' });
      L.appendChild(renderer.domElement);
      scene = new THREE.Scene();
      camera = new THREE.OrthographicCamera(0, W, 0, -H, -2000, 2000); // pixel space, y flipped (world y = -screen y)
      camera.position.z = 10;
    };
    const onResize = () => {
      if (!renderer) return;
      const W = window.innerWidth, H = window.innerHeight;
      renderer.setSize(W, H); camera.right = W; camera.bottom = -H; camera.updateProjectionMatrix();
    };

    /* ---------- particles (all manual, no WAAPI) ---------- */
    const baseMat = (op) => new THREE.MeshBasicMaterial({ color: C.fx, transparent: true, opacity: op, side: THREE.DoubleSide, depthWrite: false });
    const featherGeo = new THREE.PlaneGeometry(1, 0.34), ringGeo = new THREE.RingGeometry(0.9, 1, 48), dotGeo = new THREE.CircleGeometry(1, 8);
    const addFx = (o) => { ensureGL(); scene.add(o.m); fx.push(o); if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); } };
    const ring = (x, y, size) => {
      const m = new THREE.Mesh(ringGeo, baseMat(0.55)); m.position.set(x, -y, -5);
      addFx({ k: 'ring', m, t: 0, life: 0.9, size: size / 2 });
    };
    const feather = (x, y) => {
      if (fx.length > 90) return;
      const m = new THREE.Mesh(featherGeo, baseMat(0.65)); const sc = rnd(9, 18);
      m.position.set(x, -y, -4); m.scale.set(sc, sc, 1); m.rotation.set(rnd(0, 6), rnd(0, 6), rnd(0, 6));
      addFx({ k: 'feather', m, t: 0, life: rnd(1.5, 2.2), vx: rnd(-35, 35), vy: rnd(25, 60), sp: [rnd(-4, 4), rnd(-4, 4), rnd(-3, 3)] });
    };
    const dust = (x, y) => { // speed dust while diving
      if (fx.length > 110) return;
      const m = new THREE.Mesh(dotGeo, baseMat(0.5)); m.position.set(x + rnd(-6, 6), -(y + rnd(-6, 6)), -6); m.scale.setScalar(rnd(1.5, 3.5));
      addFx({ k: 'dust', m, t: 0, life: 0.55, vx: rnd(-20, 20), vy: rnd(-20, 20), sp: [0, 0, 0] });
    };
    const stepFx = (dt) => {
      for (let i = fx.length - 1; i >= 0; i--) {
        const o = fx[i]; o.t += dt; const k = o.t / o.life;
        if (k >= 1) { scene.remove(o.m); o.m.material.dispose(); fx.splice(i, 1); continue; }
        if (o.k === 'ring') { o.m.scale.setScalar(o.size * lerp(0.3, 2.4, easeOut(k))); o.m.material.opacity = 0.55 * (1 - k); }
        else {
          o.m.position.x += o.vx * dt; o.m.position.y -= o.vy * dt; o.vy *= 1 - dt * 0.8; o.vx *= 1 - dt * 0.8;
          if (o.k === 'feather') { o.m.rotation.x += o.sp[0] * dt; o.m.rotation.y += o.sp[1] * dt; o.m.rotation.z += o.sp[2] * dt; o.m.material.opacity = 0.65 * (1 - k); }
          else o.m.material.opacity = 0.5 * (1 - k);
        }
      }
    };

    /* ---------- bird pose ---------- */
    const place = (x, y, scale, pitch, flip, roll) => {
      B.root.position.set(x, -y, 0);
      B.root.scale.setScalar((S / 5) * scale);
      B.rig.rotation.set(roll + TILT * flip, ((1 - flip) / 2) * Math.PI, pitch);
    };
    const flap = (dt, rate, amp, sweep, pitchX) => {
      s.phase += dt * rate;
      const a = Math.sin(s.phase) * amp, a2 = Math.sin(s.phase - 1.0) * amp * 0.75, ph = s.phase;
      B.wings.forEach((w) => {
        w.pivot.rotation.set(-w.side * a, -w.side * sweep, 0);       // flap (x) outermost, sweep back (y)
        w.elbow.rotation.set(-w.side * (a2 - amp * 0.2), -w.side * sweep * 0.5, 0);
      });
      B.head.position.y = 0.45 + Math.sin(ph * 0.5) * 0.06; B.head.rotation.z = Math.sin(ph * 0.5 + 1) * 0.1 - pitchX * 0.2;
      B.tail.rotation.z = -Math.sin(ph - 1.5) * 0.12 + pitchX * 0.3;
      B.tailF.forEach((f) => { f.rotation.y = f.userData.base * (1 - sweep * 0.6 + Math.sin(ph * 0.5) * 0.1); });
      B.rig.position.y = Math.sin(ph + 0.4) * amp * 0.08;
    };

    const pick = (now, W = window.innerWidth, H = window.innerHeight) => {
      s.tx = rnd(70, Math.max(80, W - 70)); s.ty = rnd(70, Math.max(80, H - 70)); s.nextPick = now + rnd(4000, 9000);
    };

    /* ---------- maneuvers ---------- */
    const startMan = (now) => {
      const pool = ['loop', 'roll', 'dive', 'glide', 'hover', 'zig', 'curious'].filter((t) => t !== s.lastMan);
      const type = pool[(Math.random() * pool.length) | 0]; s.lastMan = type;
      const right = Math.cos(s.th) >= 0;
      s.man = { type, at: now, until: now + 2400 };
      if (type === 'loop') { s.loopLeft = Math.PI * 2; s.loopDir = right ? -1 : 1; s.dirT = right ? 1 : -1; }
      if (type === 'roll') s.spinLeft = Math.PI * 2;
      if (type === 'dive') { s.man.until = now + 2300; ring(s.x, s.y, 40); }
      if (type === 'glide') s.man.until = now + 2600;
      if (type === 'hover') s.man.until = now + 1800;
      if (type === 'zig') { s.man.until = now + 2600; s.zt = 0; s.zs = Math.random() < 0.5 ? 1 : -1; }
      if (type === 'curious') { if (s.mx < 0) { s.man = null; s.nextMan = now + 800; return; } s.man.until = now + 3400; }
    };
    const endMan = (now) => { s.man = null; s.spinLeft = 0; s.nextMan = now + rnd(2500, 5500); };

    const lose = () => {
      s.mode = 'gone'; s.fade = 0; mark(false); store(false);
    };
    const removeBird = () => {
      if (!B) return;
      scene.remove(B.root); B.dispose(); B = null; s.mode = 'idle';
    };

    /* ---------- main loop ---------- */
    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      stepFx(dt);

      if (B && s.mode === 'roam') roam(now, dt);
      else if (B && s.mode === 'home') homeStep(now, dt);
      else if (B && s.mode === 'gone') {
        s.fade += dt / 1.4; roam(now, dt, true);
        B.mats.forEach((m) => { m.opacity = clamp(1 - s.fade, 0, 1); });
        if (s.fade >= 1) removeBird();
      }
      if (renderer) renderer.render(scene, camera);
      if (!B && !fx.length) { cancelAnimationFrame(raf); raf = 0; }
    };

    const roam = (now, dt, dying) => {
      const W = window.innerWidth, H = window.innerHeight;
      s.vT = 140 + Math.sin(now / 1400) * 12; s.rate = 12; s.amp = 0.7; s.turn = 2.2; s.pitchX = 0;
      let sweepT = 0, dive = false;
      const m = s.man;

      if (m && !dying) {
        const el = now - m.at;
        if (m.type === 'dive') {
          dive = true;
          if (el < 1000) { s.tx = clamp(s.x + s.dirT * 170, 50, W - 50); s.ty = H - 70; s.vT = 440; sweepT = 0.9; s.amp = 0.12; s.turn = 3.2; }
          else { s.tx = clamp(s.x + s.dirT * 200, 50, W - 50); s.ty = H * 0.22; s.vT = 240; s.rate = 17; s.amp = 0.95; s.turn = 3.2; }
        } else if (m.type === 'glide') { s.vT = 115; s.rate = 3; s.amp = 0.14; s.turn = 1.1; }
        else if (m.type === 'hover') { s.vT = 18; s.rate = 26; s.amp = 0.9; s.pitchX = 0.7; s.turn = 1.2; }
        else if (m.type === 'curious') { s.tx = s.mx; s.ty = s.my; s.vT = Math.min(230, Math.hypot(s.mx - s.x, s.my - s.y) * 1.2 + 40); s.rate = 14; }
        else if (m.type === 'zig') {
          s.vT = 230; s.turn = 6; s.rate = 15; s.zt += dt;
          if (s.zt > 0.45) { s.zt = 0; s.zs = -s.zs; }
          const a = s.th + s.zs * 1.1;
          s.tx = clamp(s.x + Math.cos(a) * 220, 50, W - 50); s.ty = clamp(s.y + Math.sin(a) * 220, 60, H - 60);
        }
        if (m.type === 'loop' ? s.loopLeft <= 0 : m.type === 'roll' ? s.spinLeft <= 0 : now > m.until) endMan(now);
      } else if (!dying && now > s.nextMan) startMan(now);

      const th0 = s.th;
      if (s.loopLeft > 0) { const w = 2.6 * dt; s.th += s.loopDir * w; s.loopLeft -= w; s.rate = 16; s.amp = 0.8; }
      else {
        const want = Math.atan2(s.ty - s.y, s.tx - s.x);
        let d = want - s.th; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
        const mx = s.turn * dt; s.th += clamp(d, -mx, mx);
        if (!m && (Math.hypot(s.tx - s.x, s.ty - s.y) < 90 || now > s.nextPick)) pick(now, W, H);
      }
      if (!dying && (s.x < -140 || s.x > W + 140 || s.y < -140 || s.y > H + 140)) pick(now, W, H);

      s.v = lerp(s.v, s.vT, Math.min(1, dt * (dive ? 3 : 1.5)));
      s.x += Math.cos(s.th) * s.v * dt; s.y += Math.sin(s.th) * s.v * dt;
      const vx = Math.cos(s.th), vy = Math.sin(s.th);
      if (s.loopLeft <= 0 && Math.abs(vx) > 0.2) s.dirT = vx >= 0 ? 1 : -1;
      s.flip += clamp(s.dirT - s.flip, -dt * 7, dt * 7);

      let tp = -Math.atan2(vy, s.dirT * vx) + (s.pitchX || 0) * 0.5;
      if (s.pitch === null) s.pitch = tp;
      while (tp - s.pitch > Math.PI) tp -= 2 * Math.PI; while (tp - s.pitch < -Math.PI) tp += 2 * Math.PI;
      s.pitch += (tp - s.pitch) * Math.min(1, dt * 12);

      let tr = th0 === s.th ? 0 : (s.th - th0) / Math.max(dt, 1e-3); while (tr > 20) tr -= 2 * Math.PI / Math.max(dt, 1e-3);
      s.bank = lerp(s.bank, clamp(tr * 0.3, -0.8, 0.8) * s.flip, Math.min(1, dt * 6));
      if (s.spinLeft > 0) { const w = 7 * dt; s.roll += w * s.dirT; s.spinLeft -= w; }
      else {
        while (s.roll > Math.PI) s.roll -= Math.PI * 2;
        while (s.roll < -Math.PI) s.roll += Math.PI * 2;
        s.roll = lerp(s.roll, 0, Math.min(1, dt * 5));
      }

      s.sweep = lerp(s.sweep, sweepT, Math.min(1, dt * 6));
      if (s.until && now > s.until && !dying) { lose(); return; }
      s.scale = s.takeoff ? lerp(s.from, 1, easeOut(Math.min(1, (now - s.born) / 900))) : 1;
      const bob = Math.sin(now / 350) * 3;
      flap(dt, s.rate, s.amp, s.sweep, s.pitchX);
      place(s.x, s.y + bob, s.scale, s.pitch, s.flip, s.roll + s.bank);

      if (now - s.lf > (dive ? 140 : 650)) { s.lf = now; feather(s.x, s.y); }
      if (s.v > 300 && now - s.ld > 40) { s.ld = now; dust(s.x - Math.cos(s.th) * 20, s.y - Math.sin(s.th) * 20); }
    };

    /* ---------- landing ---------- */
    let ret = null;
    const homeStep = (now, dt) => {
      const { pts, DUR, tx, ty, r, logo } = ret;
      const k = clamp((now - s.hs) / DUR, 0, 1), f = k * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(f)), u = f - i;
      const a = pts[i], b = pts[i + 1], g = (p) => lerp(a[p], b[p], u);
      const land = g('land');
      flap(dt, lerp(15, 5, land), lerp(0.9, 0.35, land), 0, 0);
      place(g('x'), g('y'), g('scale'), g('pitch'), g('flip'), 0);
      if (k >= 1) {
        removeBird(); mark(false); store(false);
        ring(tx, ty, r.width * 1.8); for (let q = 0; q < 6; q++) feather(tx, ty);
        logo?.animate([{ transform: 'scale(0.7) rotate(-10deg)' }, { transform: 'scale(1.18) rotate(6deg)', offset: 0.55 }, { transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.3,.7,.3,1)' });
        ret = null;
      }
    };

    const start = (cx, cy, logoPx, takeoff, limited) => {
      ensureGL();
      B = buildBird(); scene.add(B.root);
      const now = performance.now();
      Object.assign(s, { mode: 'roam', x: cx, y: cy, v: 70, born: now, takeoff, from: Math.max(0.3, logoPx / S), lf: now, ld: now, nextMan: now + 3000, loopLeft: 0, spinLeft: 0, pitch: null, roll: 0, bank: 0, sweep: 0, man: null, fade: 0, lastMan: '' });
      s.th = takeoff ? -Math.PI / 3 : (cx < window.innerWidth / 2 ? 0 : Math.PI);
      s.dirT = Math.cos(s.th) >= 0 ? 1 : -1; s.flip = s.dirT;
      pick(now);
      s.until = limited ? now + STAY : 0;
      mark(true); if (!limited) store(true);
      if (takeoff) { ring(cx, cy, logoPx * 1.6); ring(cx, cy, logoPx * 2.6); for (let k = 0; k < 10; k++) later(() => feather(cx, cy), k * 70); }
      last = now; if (!raf) raf = requestAnimationFrame(loop);
    };

    const onOut = (e) => {
      if (s.mode !== 'idle' || reduced()) return;
      const r = e.detail; start(r.left + r.width / 2, r.top + r.height / 2, r.width, true);
    };
    const onHome = () => {
      if (s.mode !== 'roam' || !B) return;
      const W = window.innerWidth, H = window.innerHeight;
      const logo = [...document.querySelectorAll('.logo')].find((el) => el.getBoundingClientRect().width > 0);
      const r = logo ? logo.getBoundingClientRect() : { left: 40, top: 40, width: 36, height: 36 };
      const tx = r.left + r.width / 2, ty = r.top + r.height / 2;
      const pts = planReturn(s.x, s.y, tx, ty, W, H, s.scale, r.width / S);
      const DUR = 2600;
      ret = { pts, DUR, tx, ty, r, logo }; s.mode = 'home'; s.hs = performance.now();
      for (let k = 0; k < 12; k++) {
        const t = 0.05 + k * 0.07, pt = pts[Math.min(pts.length - 1, Math.round(t * (pts.length - 1)))];
        later(() => feather(pt.x, pt.y), t * DUR);
      }
      later(() => ring(s.x, s.y, 50), 0);
    };
    const onMove = (e) => { s.mx = e.clientX; s.my = e.clientY; };

    window.addEventListener('nest-bird:out', onOut);
    window.addEventListener('nest-bird:home', onHome);
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('resize', onResize);

    let wasOut = false, intro = false;
    try { wasOut = sessionStorage.getItem(KEY) === '1'; } catch (e) { /* ignore */ }
    try { intro = sessionStorage.getItem(INTRO) === '1'; sessionStorage.removeItem(INTRO); } catch (e) { /* ignore */ }
    if (!reduced()) {
      const ey = 80 + Math.random() * Math.max(10, window.innerHeight - 160);
      if (intro) start(-40, ey, 36, false, true);
      else if (wasOut) start(-40, ey, 36, false);
    }

    return () => {
      window.removeEventListener('nest-bird:out', onOut);
      window.removeEventListener('nest-bird:home', onHome);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(raf); timers.forEach(clearTimeout);
      fx.forEach((o) => o.m.material.dispose());
      if (B) B.dispose();
      featherGeo.dispose(); ringGeo.dispose(); dotGeo.dispose();
      if (renderer) { renderer.dispose(); renderer.domElement.remove(); }
      delete document.documentElement.dataset.bird;
    };
  }, []);

  return <div className="lg-fly nest-bird-layer" ref={layer} aria-hidden="true" />;
}