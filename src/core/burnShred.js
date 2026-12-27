'use client';
/* Plain JS / WebGL monochrome "burn to delete" animation — no external libraries.
   Exact shader physics adapted from Keepsake (index_8d9fa47a.html), strictly black, white & grey:
   - Duration: 2.2s, starts bottom-right corner and spreads to top-left with ragged noisy edge
   - Paper curls slightly toward the heat & chars dark just ahead of a thin flickering glowing white seam
   - Small pinholes appear ahead of the main fire and merge into it
   - Burned areas become fully transparent; soft white flame tongues lift from the edge
   - Rising white embers, tumbling grey ash flakes & faint grey smoke wisps fade out
   - Smooth FLIP spring slide-up for remaining items after removal
   - Prevents double clicks while burning; quick opacity fade for prefers-reduced-motion. */

import {
  BURN_CFG,
  burnContourBands,
  burnField,
  burnPinholeOffset,
  burnThreshold,
  computeFittedRect,
  trimParticleQueue,
  vnoise,
} from './burnShredConfig.mjs';

const VERTEX_SRC = `
attribute vec2 a;
varying vec2 uv;
void main() {
  uv = vec2(a.x * 0.5 + 0.5, 0.5 - a.y * 0.5);
  gl_Position = vec4(a, 0.0, 1.0);
}`;

/* Strictly monochrome (black, white, grey only) adaptation of the exact shader from index_8d9fa47a.html. */
const FRAGMENT_SRC = `
precision highp float;
varying vec2 uv;
uniform sampler2D tex;
uniform vec2 size;
uniform float pad;
uniform float progress;
uniform float time;
uniform float scale;
uniform float seed;
uniform float dark;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm(vec2 p) {
  float n = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    n += a * noise(p);
    p = p * 2.03 + vec2(13.1, 7.7);
    a *= 0.5;
  }
  return n;
}
float field(vec2 p) {
  return length((p - vec2(0.99, 0.90)) * vec2(0.86, 1.0)) + (fbm(p * scale + vec2(seed * 3.17, seed * 1.73)) - 0.48) * 0.27;
}

void main() {
  vec2 p = (uv * (size + pad * 2.0) - pad) / size;
  float inside = step(0.0, p.x) * step(p.x, 1.0) * step(0.0, p.y) * step(p.y, 1.0);
  float t = progress * ${BURN_CFG.thrSpan.toFixed(4)} + (${BURN_CFG.thrStart.toFixed(4)});
  float grain = noise(p * size * 0.65);
  float fibers = noise(p * size * vec2(0.42, 0.91));
  float d = field(p) - t + (grain - 0.5) * 0.014;
  float flicker = 0.35 + 0.65 * noise(vec2(p.x * 65.0 + time * 3.0, p.y * 49.0 - time * 7.0));

  // Small pinholes appear ahead of the main fire and join the charred edge.
  float pores = smoothstep(0.74, 0.87, noise(p * size * 0.12 + vec2(seed * 2.3, seed * 1.1)));
  d -= pores * 0.052 * (1.0 - smoothstep(0.025, 0.11, d));

  // Slight curl toward the heat just ahead of the edge.
  float curl = exp(-abs(d - 0.018) * 68.0) * 0.012;
  vec2 sampleUV = clamp(p + vec2(curl * sin(p.y * 35.0), -curl), 0.0, 1.0);
  vec4 paper = texture2D(tex, sampleUV);

  // Dark neutral charcoal band just ahead of the white seam (no brown/orange/yellow).
  float charBand = 1.0 - smoothstep(0.008, 0.047 + (fibers - 0.5) * 0.025, d);
  vec3 charColor = mix(vec3(0.02, 0.02, 0.02), vec3(0.14, 0.14, 0.14), smoothstep(0.008, 0.045, d)) * (0.55 + grain * 0.8);
  vec3 color = mix(paper.rgb, charColor, charBand * 0.97);
  color *= 1.0 - curl * 22.0;

  // Thin, flickering, glowing pure-white edge + cool grey halo.
  float seam = exp(-abs(d) * 300.0) * flicker * (0.2 + 0.8 * smoothstep(0.18, 0.78, fibers));
  float halo = exp(-abs(d + 0.006) * 125.0) * 0.55;
  vec3 hot = mix(vec3(0.84), vec3(1.0), smoothstep(0.35, 0.7, seam));
  vec3 edgeRim = mix(vec3(0.10), vec3(0.86), dark);
  color += hot * seam * mix(2.2, 3.6, dark) + mix(edgeRim, vec3(0.88), dark) * halo * mix(0.45, 0.72, dark);

  // Burned areas become fully transparent; preserve rounded corners via paper.a.
  float edgeMask = smoothstep(-0.008, 0.001, d) * inside;
  float alpha = edgeMask * paper.a;

  // Soft white flame tongues lift from the moving edge.
  float lift = 0.015 + 0.036 * noise(vec2(p.x * 42.0 + seed, time * 4.0));
  float fd = d - lift;
  float flame = exp(-abs(fd) * 95.0) * (1.0 - smoothstep(0.035, 0.07, d)) * inside;
  flame *= pow(noise(vec2(p.x * 75.0 + seed, p.y * 28.0 + time * 8.0)), 2.8) * 0.52;
  float glow = exp(-abs(d) * 56.0) * 0.20 * inside;
  // Keep flames attached to non-empty card area (avoids glowing in empty outer rounded corners).
  float cardPresence = smoothstep(0.05, 0.65, paper.a) * smoothstep(-0.06, 0.0, d + 0.05);
  float flameAlpha = (flame * 0.85 + glow * mix(0.75, 1.0, dark)) * cardPresence;
  vec3 fire = mix(vec3(0.92), vec3(1.0), flame) * (flame * 1.9 + glow * 0.9);

  // Subtle dark grey contrast kiss behind white tongues on light backgrounds so tongues stay legible.
  vec3 lightSoot = vec3(0.18) * flame * 0.28 * (1.0 - dark) * cardPresence;
  color = mix(fire + lightSoot, color, alpha);
  alpha = max(alpha, flameAlpha);

  float fade = 1.0 - smoothstep(0.91, 1.0, progress);
  gl_FragColor = vec4(clamp(color, 0.0, 1.0), clamp(alpha * fade, 0.0, 1.0));
}`;

const isBrowser = () => typeof window !== 'undefined' && typeof document !== 'undefined';
const isMobileViewport = () => isBrowser() && (window.innerWidth <= 768 || window.matchMedia?.('(pointer: coarse)').matches);
const isDarkTheme = () => isBrowser() && document.documentElement.dataset.theme === 'dark';
const isReducedMotion = () => isBrowser() && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
const isVisible = (r) => r && r.width > 4 && r.height > 4 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
const cssId = (id) => (window.CSS && CSS.escape ? CSS.escape(String(id)) : String(id).replace(/["\\]/g, '\\$&'));
const clamp01 = (n) => Math.max(0, Math.min(1, n));

const activeBurns = new WeakMap();

/* Global rAF engine — only runs while active burn jobs, particles, or FLIP springs exist. */
const engine = {
  jobs: [],
  particles: [],
  springs: [],
  raf: 0,
  lastTs: 0,
  particleCanvas: null,
  particleCtx: null,
  firelight: null,
};

function ensureGlobalLayers() {
  if (!engine.firelight || !engine.firelight.isConnected) {
    const fl = document.createElement('div');
    fl.id = 'bs-firelight';
    fl.className = 'bs-firelight';
    fl.setAttribute('aria-hidden', 'true');
    document.body.append(fl);
    engine.firelight = fl;
  }
  if (!engine.particleCanvas || !engine.particleCanvas.isConnected) {
    const cv = document.createElement('canvas');
    cv.id = 'bs-particles';
    cv.className = 'bs-particles';
    cv.setAttribute('aria-hidden', 'true');
    document.body.append(cv);
    engine.particleCanvas = cv;
    engine.particleCtx = cv.getContext('2d');
    syncParticleCanvasSize();
  }
}

function syncParticleCanvasSize() {
  const cv = engine.particleCanvas;
  const ctx = engine.particleCtx;
  if (!cv || !ctx) return;
  const maxDpr = isMobileViewport() ? BURN_CFG.effectDPR : 1.5;
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  const tw = Math.round(w * dpr);
  const th = Math.round(h * dpr);
  if (cv.width !== tw || cv.height !== th) {
    cv.width = tw;
    cv.height = th;
    cv.style.width = `${w}px`;
    cv.style.height = `${h}px`;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

/* Monochrome particles matching index_8d9fa47a.html physics: white embers, grey ash, faint grey smoke. */
function spawnParticle(x, y, kind = 'ember', strength = 1) {
  const cap = isMobileViewport() ? BURN_CFG.maxParticlesMobile : BURN_CFG.maxParticles;
  if (engine.particles.length >= cap) {
    trimParticleQueue(engine.particles, cap - 1);
  }
  const smoke = kind === 'smoke';
  const ash = kind === 'ash';
  engine.particles.push({
    x,
    y,
    vx: (Math.random() - 0.5) * (smoke ? 16 : 52),
    vy: -(smoke ? 22 : ash ? 32 : 45) - Math.random() * 70,
    life: 0,
    max: smoke ? 1.2 : ash ? 0.9 : 0.45 + Math.random() * 0.6,
    size: smoke ? 12 + Math.random() * 17 : ash ? 1.5 + Math.random() * 3 : 0.7 + Math.random() * 1.4,
    kind,
    angle: Math.random() * 6.283185,
    spin: (Math.random() - 0.5) * 7,
    strength,
  });
}

function emitFront(job, p, dt) {
  if (p > 0.91) return;
  const r = job.rect;
  if (r.top > window.innerHeight + 80 || r.top + r.height < -80) return;

  const rate = isMobileViewport() ? 64 : 100;
  job.emission += dt * rate;
  const thr = burnThreshold(p);

  while (job.emission >= 1) {
    job.emission -= 1;
    let found = false;
    for (let n = 0; n < 35; n += 1) {
      const u = Math.random();
      const v = Math.random();
      if (Math.abs(burnField(u, v, job.seed) - thr) < 0.035) {
        const roll = Math.random();
        const kind = roll < 0.12 ? 'smoke' : roll < 0.42 ? 'ash' : 'ember';
        spawnParticle(r.left + u * r.width, r.top + v * r.height, kind, 1);
        found = true;
        break;
      }
    }
    if (!found) break;
  }
}

function updateAndDrawParticles(dt) {
  syncParticleCanvasSize();
  const ctx = engine.particleCtx;
  if (!ctx) return;
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  const dark = isDarkTheme();

  for (let i = engine.particles.length - 1; i >= 0; i -= 1) {
    const p = engine.particles[i];
    p.life += dt;
    if (p.life >= p.max) {
      engine.particles.splice(i, 1);
      continue;
    }
    p.vx += Math.sin(p.life * 5 + p.angle) * dt * 14;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += (p.kind === 'ash' ? 32 : -7) * dt;
    p.angle += p.spin * dt;

    const k = clamp01(p.life / p.max);
    const a = Math.sin(Math.PI * k) * (1 - k) * p.strength;

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);

    if (p.kind === 'smoke') {
      const rad = p.size * (1 + p.life);
      ctx.globalAlpha = a * (dark ? 0.12 : 0.09);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rad);
      if (dark) {
        g.addColorStop(0, 'rgba(185, 185, 185, 1)');
        g.addColorStop(1, 'rgba(185, 185, 185, 0)');
      } else {
        g.addColorStop(0, 'rgba(90, 90, 90, 1)');
        g.addColorStop(1, 'rgba(90, 90, 90, 0)');
      }
      ctx.fillStyle = g;
      ctx.fillRect(-rad, -rad, rad * 2, rad * 2);
    } else if (p.kind === 'ash') {
      ctx.globalAlpha = a * 0.72;
      ctx.fillStyle = dark ? '#9a9a9a' : '#555555';
      ctx.scale(Math.cos(p.life * 8), 1);
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
    } else {
      // Pure white glowing embers (with crisp dark outer edge on light theme so they stay visible).
      ctx.globalAlpha = a;
      if (dark) {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = '#e5e5e5';
        ctx.shadowColor = '#ffffff';
        ctx.shadowBlur = 7;
        ctx.fillRect(-p.size / 2, -p.size, p.size, p.size * 2);
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-0.5, -0.65, 1, 1.3);
      } else {
        ctx.fillStyle = '#222222';
        ctx.fillRect(-p.size * 0.65, -p.size * 1.15, p.size * 1.3, p.size * 2.3);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-p.size * 0.4, -p.size * 0.85, p.size * 0.8, p.size * 1.7);
      }
    }
    ctx.restore();
  }
}

/* Smooth damped spring slide-up for sibling elements (matches index_8d9fa47a.html). */
function stepSprings(dt) {
  for (let i = engine.springs.length - 1; i >= 0; i -= 1) {
    const s = engine.springs[i];
    if (!s.el.isConnected) {
      engine.springs.splice(i, 1);
      continue;
    }
    s.vx += (-BURN_CFG.springStiffness * s.x - BURN_CFG.springDamping * s.vx) * dt;
    s.vy += (-BURN_CFG.springStiffness * s.y - BURN_CFG.springDamping * s.vy) * dt;
    s.x += s.vx * dt;
    s.y += s.vy * dt;

    if (Math.abs(s.x) < 0.12 && Math.abs(s.y) < 0.12 && Math.abs(s.vx) < 0.5 && Math.abs(s.vy) < 0.5) {
      s.el.style.transform = s.baseTransform || '';
      s.el.style.willChange = s.baseWillChange || '';
      engine.springs.splice(i, 1);
    } else {
      const tx = s.x.toFixed(2);
      const ty = s.y.toFixed(2);
      s.el.style.transform = s.baseTransform
        ? `${s.baseTransform} translate3d(${tx}px, ${ty}px, 0)`
        : `translate3d(${tx}px, ${ty}px, 0)`;
    }
  }
}

export function snapshotSiblings(elOrList) {
  if (!isBrowser() || isReducedMotion()) return null;
  const targets = Array.isArray(elOrList) ? elOrList.filter(Boolean) : [elOrList].filter(Boolean);
  if (!targets.length) return null;
  const excluded = new Set(targets);
  const map = new Map();

  for (const el of targets) {
    const parent = el.parentElement;
    if (!parent) continue;
    for (const child of parent.children) {
      if (excluded.has(child) || !(child instanceof HTMLElement)) continue;
      if (map.has(child)) continue;
      const r = child.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      map.set(child, {
        left: r.left,
        top: r.top,
        baseTransform: child.style.transform,
        baseWillChange: child.style.willChange,
      });
    }
  }
  return map.size ? map : null;
}

export function slideSiblingsUp(snapshot) {
  if (!snapshot || !isBrowser() || isReducedMotion()) return;
  let added = false;
  for (const [el, before] of snapshot.entries()) {
    if (!el.isConnected) continue;
    const after = el.getBoundingClientRect();
    const dx = before.left - after.left;
    const dy = before.top - after.top;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;

    // Replace any existing spring on the same element cleanly.
    const prevIdx = engine.springs.findIndex((s) => s.el === el);
    if (prevIdx >= 0) engine.springs.splice(prevIdx, 1);

    el.style.willChange = 'transform';
    el.style.transform = before.baseTransform
      ? `${before.baseTransform} translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)`
      : `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)`;

    engine.springs.push({
      el,
      x: dx,
      y: dy,
      vx: 0,
      vy: 0,
      baseTransform: before.baseTransform,
      baseWillChange: before.baseWillChange,
    });
    added = true;
  }
  if (added) wakeEngine();
}

function wakeEngine() {
  if (!engine.raf) {
    engine.lastTs = 0;
    engine.raf = requestAnimationFrame(tick);
  }
}

function isCanvasTainted(canvas) {
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.getImageData(0, 0, 1, 1);
    return false;
  } catch {
    return true;
  }
}

/* Monochrome taint-safe Canvas 2D renderer for cross-origin images (never calls getImageData/texImage2D on source). */
function makeTaintedCanvasBurn(sourceCanvas, rect, pad, seed) {
  const cv = document.createElement('canvas');
  cv.className = 'bs-canvas bs-burn-canvas';
  cv.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(window.devicePixelRatio || 1, BURN_CFG.effectDPR);
  const fullW = rect.width + pad * 2;
  const fullH = rect.height + pad * 2;
  cv.width = Math.max(1, Math.round(fullW * dpr));
  cv.height = Math.max(1, Math.round(fullH * dpr));
  Object.assign(cv.style, {
    left: `${rect.left - pad}px`,
    top: `${rect.top - pad}px`,
    width: `${fullW}px`,
    height: `${fullH}px`,
  });

  const ctx = cv.getContext('2d');
  const fieldW = Math.max(24, Math.min(112, Math.round(rect.width)));
  const fieldH = Math.max(24, Math.min(112, Math.round(rect.height)));
  const photoW = Math.max(24, Math.min(280, Math.round(rect.width * dpr)));
  const photoH = Math.max(24, Math.min(280, Math.round(rect.height * dpr)));

  const photoCv = document.createElement('canvas');
  photoCv.width = photoW;
  photoCv.height = photoH;
  const pCtx = photoCv.getContext('2d');

  const maskCv = document.createElement('canvas');
  maskCv.width = fieldW;
  maskCv.height = fieldH;
  const mCtx = maskCv.getContext('2d');

  const fxCv = document.createElement('canvas');
  fxCv.width = fieldW;
  fxCv.height = fieldH;
  const fCtx = fxCv.getContext('2d');

  if (!ctx || !pCtx || !mCtx || !fCtx) {
    return { el: cv, draw() {}, destroy() { cv.remove(); } };
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const fieldGrid = new Float32Array(fieldW * fieldH);
  for (let y = 0; y < fieldH; y += 1) {
    const v = y / fieldH;
    for (let x = 0; x < fieldW; x += 1) {
      fieldGrid[y * fieldW + x] = burnField(x / fieldW, v, seed);
    }
  }

  const maskImg = mCtx.createImageData(fieldW, fieldH);
  const fxImg = fCtx.createImageData(fieldW, fieldH);
  const maskData = maskImg.data;
  const fxData = fxImg.data;

  const flameCount = Math.max(10, Math.min(26, Math.round(rect.width / 12)));
  const flamePhase = Array.from({ length: flameCount }, (_, i) => ({
    u: (i + 0.5) / flameCount,
    phase: seed * 2.1 + i * 1.73,
    tall: 0.65 + ((((Math.sin(i * 12.9898 + seed * 7.13) * 43758.5453) % 1) + 1) % 1) * 0.9,
  }));

  return {
    el: cv,
    draw(progress, timeSec) {
      const dark = isDarkTheme();
      const thr = burnThreshold(progress);
      const fade = progress > 0.91 ? Math.max(0, 1 - (progress - 0.91) / 0.09) : 1;

      for (let y = 0; y < fieldH; y += 1) {
        const py = (y / fieldH) * rect.height;
        for (let x = 0; x < fieldW; x += 1) {
          const i = y * fieldW + x;
          const idx = i * 4;
          const px = (x / fieldW) * rect.width;
          let d = fieldGrid[i] - thr;
          d -= burnPinholeOffset(px, py, d);
          const bands = burnContourBands(d);

          maskData[idx] = 255;
          maskData[idx + 1] = 255;
          maskData[idx + 2] = 255;
          maskData[idx + 3] = Math.round(bands.paper * 255);

          const flicker = 0.45 + 0.55 * vnoise(px * 0.1 + timeSec * 4, py * 0.08 - timeSec * 7);
          const glowA = Math.min(1, bands.seam * 1.15 * flicker + bands.halo * 0.7);
          if (glowA > 0.04) {
            const v = dark ? 255 : Math.round(220 + 35 * Math.min(1, bands.seam));
            fxData[idx] = v;
            fxData[idx + 1] = v;
            fxData[idx + 2] = v;
            fxData[idx + 3] = Math.round(glowA * 255);
          } else if (bands.char > 0.02) {
            const c = dark ? 18 : 12;
            fxData[idx] = c;
            fxData[idx + 1] = c;
            fxData[idx + 2] = c;
            fxData[idx + 3] = Math.round(bands.char * 0.95 * 255);
          } else {
            fxData[idx + 3] = 0;
          }
        }
      }

      mCtx.putImageData(maskImg, 0, 0);
      fCtx.putImageData(fxImg, 0, 0);

      pCtx.globalCompositeOperation = 'source-over';
      pCtx.clearRect(0, 0, photoW, photoH);
      pCtx.drawImage(sourceCanvas, 0, 0, photoW, photoH);
      pCtx.globalCompositeOperation = 'source-atop';
      pCtx.drawImage(fxCv, 0, 0, photoW, photoH);
      pCtx.globalCompositeOperation = 'destination-in';
      pCtx.drawImage(maskCv, 0, 0, photoW, photoH);
      pCtx.globalCompositeOperation = 'source-over';

      ctx.clearRect(0, 0, fullW, fullH);
      ctx.globalAlpha = fade;
      ctx.drawImage(photoCv, pad, pad, rect.width, rect.height);

      // Soft white flame tongues rising along the active burning front.
      if (progress < 0.94) {
        const energy = Math.sin(clamp01(progress) * Math.PI);
        for (let k = 0; k < flamePhase.length; k += 1) {
          const fp = flamePhase[k];
          const gx = Math.min(fieldW - 1, Math.max(0, Math.round(fp.u * (fieldW - 1))));
          let activeY = -1;
          for (let gy = fieldH - 1; gy >= 0; gy -= 2) {
            const d = fieldGrid[gy * fieldW + gx] - thr;
            if (Math.abs(d) < 0.065) {
              activeY = gy / fieldH;
              break;
            }
          }
          if (activeY < 0) continue;
          const wave = Math.sin(timeSec * 9.5 + fp.phase) * 0.35 + Math.cos(timeSec * 15.2 + fp.phase * 1.4) * 0.2;
          const x = pad + fp.u * rect.width + wave * 5;
          const y = pad + activeY * rect.height;
          const h = (12 + 20 * fp.tall * (0.55 + 0.45 * energy)) * (0.75 + 0.35 * Math.sin(timeSec * 12 + fp.phase));
          const r = 4.2 + 4.0 * fp.tall;

          const grad = ctx.createRadialGradient(x, y - h * 0.25, 0, x, y - h * 0.42, Math.max(r, h * 0.85));
          grad.addColorStop(0, `rgba(255,255,255,${(dark ? 0.85 : 0.92) * energy})`);
          grad.addColorStop(0.4, `rgba(${dark ? '215,215,215' : '160,160,160'},${0.45 * energy})`);
          grad.addColorStop(1, 'rgba(128,128,128,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.ellipse(x, y - h * 0.34, r * 1.15, h * 0.66, wave * 0.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    },
    destroy() {
      cv.remove();
    },
  };
}

/* Monochrome WebGL burn renderer matching index_8d9fa47a.html (with strict cleanup & Canvas 2D fallback). */
function makeWebGLBurn(sourceCanvas, rect, pad, seed) {
  if (isCanvasTainted(sourceCanvas)) {
    return makeTaintedCanvasBurn(sourceCanvas, rect, pad, seed);
  }

  const cv = document.createElement('canvas');
  cv.className = 'bs-canvas bs-burn-canvas';
  cv.setAttribute('aria-hidden', 'true');
  const maxDpr = isMobileViewport() ? BURN_CFG.effectDPR : 1.5;
  const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
  const fullW = rect.width + pad * 2;
  const fullH = rect.height + pad * 2;
  cv.width = Math.max(1, Math.round(fullW * dpr));
  cv.height = Math.max(1, Math.round(fullH * dpr));
  Object.assign(cv.style, {
    left: `${rect.left - pad}px`,
    top: `${rect.top - pad}px`,
    width: `${fullW}px`,
    height: `${fullH}px`,
  });

  let gl = null;
  try {
    gl = cv.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: false,
      antialias: false,
      depth: false,
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error('WebGL unavailable');

    const shaders = [];
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      shaders.push(sh);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(sh) || 'shader compile failed');
      }
      return sh;
    };

    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX_SRC));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT_SRC));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || 'program link failed');
    }

    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const a = gl.getAttribLocation(program, 'a');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);

    const uniform = (name) => gl.getUniformLocation(program, name);
    const uProgress = uniform('progress');
    const uTime = uniform('time');
    const uDark = uniform('dark');
    gl.uniform2f(uniform('size'), rect.width, rect.height);
    gl.uniform1f(uniform('pad'), pad);
    gl.uniform1f(uniform('scale'), BURN_CFG.noiseScale);
    gl.uniform1f(uniform('seed'), seed);
    gl.uniform1f(uDark, isDarkTheme() ? 1.0 : 0.0);

    gl.viewport(0, 0, cv.width, cv.height);
    gl.clearColor(0, 0, 0, 0);

    return {
      el: cv,
      draw(progress, timeSec) {
        if (gl.isContextLost()) return;
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1f(uDark, isDarkTheme() ? 1.0 : 0.0);
        gl.uniform1f(uProgress, progress);
        gl.uniform1f(uTime, timeSec);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      },
      destroy() {
        try {
          gl.deleteTexture(tex);
          gl.deleteBuffer(buffer);
          shaders.forEach((s) => gl.deleteShader(s));
          gl.deleteProgram(program);
          gl.getExtension('WEBGL_lose_context')?.loseContext();
        } catch {
          /* ignore cleanup errors */
        }
        cv.remove();
      },
    };
  } catch {
    if (gl) {
      try {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        /* ignore */
      }
    }
    return makeCanvasBurn(sourceCanvas, rect, pad, seed);
  }
}

/* Monochrome Canvas 2D fallback (zero orange/red/yellow, includes pinholes, dark char, glowing white edge). */
function makeCanvasBurn(sourceCanvas, rect, pad, seed) {
  const cv = document.createElement('canvas');
  cv.className = 'bs-canvas bs-burn-canvas';
  cv.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(window.devicePixelRatio || 1, BURN_CFG.effectDPR);
  const fullW = rect.width + pad * 2;
  const fullH = rect.height + pad * 2;
  cv.width = Math.max(1, Math.round(fullW * dpr));
  cv.height = Math.max(1, Math.round(fullH * dpr));
  Object.assign(cv.style, {
    left: `${rect.left - pad}px`,
    top: `${rect.top - pad}px`,
    width: `${fullW}px`,
    height: `${fullH}px`,
  });

  const ctx = cv.getContext('2d');
  const maxDim = isMobileViewport() ? 160 : 220;
  const scale = Math.min(1, maxDim / Math.max(rect.width, rect.height));
  const w = Math.max(24, Math.round(rect.width * scale));
  const h = Math.max(24, Math.round(rect.height * scale));
  const small = document.createElement('canvas');
  small.width = w;
  small.height = h;
  const sCtx = small.getContext('2d', { willReadFrequently: true });
  if (!ctx || !sCtx) return makeTaintedCanvasBurn(sourceCanvas, rect, pad, seed);

  let src;
  try {
    sCtx.drawImage(sourceCanvas, 0, 0, w, h);
    src = sCtx.getImageData(0, 0, w, h).data;
  } catch {
    return makeTaintedCanvasBurn(sourceCanvas, rect, pad, seed);
  }

  const out = sCtx.createImageData(w, h);
  const fieldGrid = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      fieldGrid[y * w + x] = burnField(x / w, y / h, seed);
    }
  }

  return {
    el: cv,
    draw(progress, timeSec) {
      const thr = burnThreshold(progress);
      const fade = progress > 0.91 ? Math.max(0, 1 - (progress - 0.91) / 0.09) : 1;
      const dst = out.data;

      for (let y = 0; y < h; y += 1) {
        const py = (y / h) * rect.height;
        for (let x = 0; x < w; x += 1) {
          const i = y * w + x;
          const k = i * 4;
          const a0 = src[k + 3];
          if (a0 === 0) {
            dst[k + 3] = 0;
            continue;
          }
          const px = (x / w) * rect.width;
          let d = fieldGrid[i] - thr;
          d -= burnPinholeOffset(px, py, d);
          const char = clamp01(d / 0.055);
          const flicker = 0.45 + 0.55 * vnoise(px * 0.1 + timeSec * 4, py * 0.08 - timeSec * 7);
          const hot = Math.exp(-Math.abs(d) * 190) * flicker;
          const charShade = 0.08 + 0.92 * char;

          dst[k] = Math.min(255, Math.round(src[k] * charShade + 255 * hot));
          dst[k + 1] = Math.min(255, Math.round(src[k + 1] * charShade + 255 * hot));
          dst[k + 2] = Math.min(255, Math.round(src[k + 2] * charShade + 255 * hot));
          dst[k + 3] = Math.round(a0 * clamp01((d + 0.008) / 0.01) * fade);
        }
      }

      sCtx.putImageData(out, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.drawImage(small, pad * dpr, pad * dpr, rect.width * dpr, rect.height * dpr);
    },
    destroy() {
      small.width = 0;
      cv.remove();
    },
  };
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawCoverImage(ctx, img, dw, dh, mw, mh, fit = 'cover') {
  if (fit === 'contain' || fit === 'fill') {
    ctx.drawImage(img, 0, 0, dw, dh);
    return;
  }
  const scale = Math.max(dw / mw, dh / mh);
  const sw = dw / scale;
  const sh = dh / scale;
  const sx = (mw - sw) / 2;
  const sy = (mh - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
}

/* Copy computed styles onto a cloned DOM subtree so SVG foreignObject renders the exact real item. */
const SKIP_STYLES = new Set(['transition', 'animation', 'transition-property', 'animation-name']);
function inlineComputedStyles(src, dest, isRoot = false) {
  const cs = getComputedStyle(src);
  let css = '';
  for (let i = 0; i < cs.length; i += 1) {
    const prop = cs[i];
    if (SKIP_STYLES.has(prop)) continue;
    const val = cs.getPropertyValue(prop);
    if (val) css += `${prop}:${val};`;
  }
  if (isRoot) {
    css += 'margin:0!important;position:static!important;transform:none!important;opacity:1!important;visibility:visible!important;';
  }
  dest.setAttribute('style', css);
}

function imgToDataUrl(img) {
  try {
    if (!img.complete || !img.naturalWidth) return null;
    const cv = document.createElement('canvas');
    const maxD = isMobileViewport() ? 240 : 360;
    const s = Math.min(1, maxD / Math.max(img.naturalWidth, img.naturalHeight));
    cv.width = Math.max(1, Math.round(img.naturalWidth * s));
    cv.height = Math.max(1, Math.round(img.naturalHeight * s));
    cv.getContext('2d')?.drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/png');
  } catch {
    return null;
  }
}

/* Attempt to rasterize the real live DOM element via SVG foreignObject (zero libraries). */
function rasterizeRealDom(el, rect) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (canvas) => {
      if (settled) return;
      settled = true;
      resolve(canvas);
    };
    const timer = setTimeout(() => finish(null), 220);

    try {
      const clone = el.cloneNode(true);
      const srcNodes = [el, ...el.querySelectorAll('*')];
      const dstNodes = [clone, ...clone.querySelectorAll('*')];
      const count = Math.min(srcNodes.length, dstNodes.length);

      for (let i = 0; i < count; i += 1) {
        const s = srcNodes[i];
        const d = dstNodes[i];
        if (!(s instanceof Element) || !(d instanceof Element)) continue;
        inlineComputedStyles(s, d, i === 0);

        if (s.tagName === 'IMG' && d.tagName === 'IMG') {
          const dataUrl = imgToDataUrl(s);
          if (dataUrl) {
            d.setAttribute('src', dataUrl);
          } else {
            // Avoid tainting the foreignObject SVG with cross-origin images.
            clearTimeout(timer);
            finish(null);
            return;
          }
        } else if (s.tagName === 'CANVAS' && d.tagName === 'CANVAS') {
          try {
            const imgEl = document.createElement('img');
            imgEl.setAttribute('src', s.toDataURL('image/png'));
            imgEl.setAttribute('style', d.getAttribute('style') || '');
            d.replaceWith(imgEl);
          } catch {
            clearTimeout(timer);
            finish(null);
            return;
          }
        } else if (s.tagName === 'VIDEO' && d.tagName === 'VIDEO') {
          clearTimeout(timer);
          finish(null);
          return;
        }
      }

      const w = Math.max(1, Math.ceil(rect.width));
      const h = Math.max(1, Math.ceil(rect.height));
      const maxSide = isMobileViewport() ? BURN_CFG.maxSideMobile : BURN_CFG.maxSide;
      const scale = Math.min(isMobileViewport() ? BURN_CFG.effectDPR : 1.5, maxSide / Math.max(w, h));
      const cw = Math.max(24, Math.round(w * scale));
      const ch = Math.max(24, Math.round(h * scale));

      const xhtml = new XMLSerializer().serializeToString(clone);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject x="0" y="0" width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" style="margin:0;padding:0;width:${w}px;height:${h}px;overflow:hidden;">${xhtml}</div></foreignObject></svg>`;
      const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        clearTimeout(timer);
        try {
          const cv = document.createElement('canvas');
          cv.width = cw;
          cv.height = ch;
          const ctx = cv.getContext('2d');
          if (!ctx) {
            finish(null);
            return;
          }
          ctx.drawImage(img, 0, 0, cw, ch);
          // Verify canvas is not tainted before accepting.
          ctx.getImageData(0, 0, 1, 1);
          finish(cv);
        } catch {
          finish(null);
        }
      };
      img.onerror = () => {
        clearTimeout(timer);
        finish(null);
      };
      img.src = url;
    } catch {
      clearTimeout(timer);
      finish(null);
    }
  });
}

/* Synchronous canvas snapshot fallback (draws actual visible media, computed background, borders, & real text). */
function captureSyncFallback(el) {
  const rawRect = el.getBoundingClientRect();
  if (!isVisible(rawRect)) return null;

  const cs = getComputedStyle(el);
  const fit = cs.objectFit || 'cover';
  let rect = { left: rawRect.left, top: rawRect.top, width: rawRect.width, height: rawRect.height };

  let mediaEl = null;
  if (el.tagName === 'IMG') {
    mediaEl = el;
    if (el.complete && el.naturalWidth > 0) {
      rect = computeFittedRect(rawRect, el.naturalWidth, el.naturalHeight, fit) || rect;
    }
  } else if (el.classList.contains('vp')) {
    const vid = el.querySelector('video');
    mediaEl = vid || el;
    if (vid && vid.videoWidth > 0 && vid.videoHeight > 0) {
      const vRect = vid.getBoundingClientRect();
      const vCs = getComputedStyle(vid);
      rect = computeFittedRect(vRect, vid.videoWidth, vid.videoHeight, vCs.objectFit || 'contain') || rect;
    }
  }

  const maxSide = isMobileViewport() ? BURN_CFG.maxSideMobile : BURN_CFG.maxSide;
  const scale = Math.min(1, maxSide / Math.max(rect.width, rect.height));
  const cw = Math.max(24, Math.round(rect.width * scale));
  const ch = Math.max(24, Math.round(rect.height * scale));

  const cv = document.createElement('canvas');
  cv.width = cw;
  cv.height = ch;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;

  const br = parseFloat(cs.borderRadius) || (el.closest('.tile, .masonry-tile') ? 14 : 10);
  if (br > 0) {
    roundRectPath(ctx, 0, 0, cw, ch, br * scale);
    ctx.clip();
  }

  // Pure image / video element fast path.
  if (mediaEl && mediaEl.tagName === 'IMG' && mediaEl.complete && mediaEl.naturalWidth > 0) {
    try {
      drawCoverImage(ctx, mediaEl, cw, ch, mediaEl.naturalWidth, mediaEl.naturalHeight, fit);
      return { canvas: cv, rect };
    } catch {
      /* continue to composite fallback */
    }
  } else if (mediaEl && mediaEl.tagName === 'VIDEO' && mediaEl.readyState >= 2 && mediaEl.videoWidth > 0) {
    try {
      drawCoverImage(ctx, mediaEl, cw, ch, mediaEl.videoWidth, mediaEl.videoHeight, 'contain');
      return { canvas: cv, rect };
    } catch {
      /* continue */
    }
  }

  // Composite real element background, border, embedded images, and visible text nodes.
  const bg = cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)'
    ? cs.backgroundColor
    : (isDarkTheme() ? '#161616' : '#ffffff');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, cw, ch);

  const imgs = el.querySelectorAll('img');
  imgs.forEach((img) => {
    if (!img.complete || !img.naturalWidth) return;
    const ir = img.getBoundingClientRect();
    if (ir.width < 2 || ir.height < 2) return;
    const x = (ir.left - rect.left) * scale;
    const y = (ir.top - rect.top) * scale;
    const iw = ir.width * scale;
    const ih = ir.height * scale;
    const ics = getComputedStyle(img);
    const ibr = parseFloat(ics.borderRadius) || 0;
    try {
      ctx.save();
      if (ibr > 0) {
        roundRectPath(ctx, x, y, iw, ih, ibr * scale);
        ctx.clip();
      }
      ctx.translate(x, y);
      drawCoverImage(ctx, img, iw, ih, img.naturalWidth, img.naturalHeight, ics.objectFit || 'cover');
      ctx.restore();
    } catch {
      /* skip tainted sub-image */
    }
  });

  // Paint real visible text in place using each text node's actual computed rect & color.
  try {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let node;
    let drawn = 0;
    while ((node = walker.nextNode()) && drawn < 48) {
      const txt = node.nodeValue?.trim();
      if (!txt) continue;
      const parent = node.parentElement;
      if (!parent) continue;
      const pcs = getComputedStyle(parent);
      if (pcs.visibility === 'hidden' || pcs.display === 'none' || Number(pcs.opacity) === 0) continue;
      range.selectNodeContents(node);
      const tr = range.getBoundingClientRect();
      if (tr.width < 1 || tr.height < 1) continue;
      const x = (tr.left - rect.left) * scale;
      const y = (tr.top - rect.top) * scale;
      const fontSize = Math.max(8, (parseFloat(pcs.fontSize) || 13) * scale);
      ctx.fillStyle = pcs.color || (isDarkTheme() ? '#f2f2f2' : '#141414');
      ctx.font = `${pcs.fontWeight || 400} ${fontSize.toFixed(1)}px ${pcs.fontFamily || 'system-ui, sans-serif'}`;
      ctx.textBaseline = 'top';
      ctx.fillText(txt.slice(0, 80), x, y, Math.max(10, (tr.width + 8) * scale));
      drawn += 1;
    }
  } catch {
    /* ignore text walking errors */
  }

  const borderW = parseFloat(cs.borderTopWidth) || 0;
  if (borderW > 0 && cs.borderTopColor && cs.borderTopColor !== 'rgba(0, 0, 0, 0)') {
    ctx.strokeStyle = cs.borderTopColor;
    ctx.lineWidth = Math.max(1, borderW * scale);
    roundRectPath(ctx, 0.5, 0.5, cw - 1, ch - 1, br * scale);
    ctx.stroke();
  }

  return { canvas: cv, rect };
}

async function captureElement(el) {
  const rawRect = el.getBoundingClientRect();
  if (!isVisible(rawRect)) return null;

  // Direct pure <img> / <video> elements render identically & instantaneously via sync draw.
  if (el.tagName === 'IMG' || el.classList.contains('vp')) {
    return captureSyncFallback(el);
  }

  // Try exact SVG foreignObject rasterization of the real DOM element first.
  const domCanvas = await rasterizeRealDom(el, rawRect);
  if (domCanvas) {
    return { canvas: domCanvas, rect: { left: rawRect.left, top: rawRect.top, width: rawRect.width, height: rawRect.height } };
  }
  return captureSyncFallback(el);
}

function tick(ts) {
  if (!engine.lastTs) engine.lastTs = ts;
  const dt = Math.min(0.05, Math.max(0.001, (ts - engine.lastTs) / 1000));
  engine.lastTs = ts;

  let burnEnergy = 0;

  for (let i = engine.jobs.length - 1; i >= 0; i -= 1) {
    const job = engine.jobs[i];
    if (ts < job.startAt) continue;

    if (!job.mounted) {
      job.mounted = true;
      document.body.append(job.renderer.el);
      if (job.onMount) job.onMount();
    }

    const elapsed = (ts - job.startAt) / 1000;
    const rawP = clamp01(elapsed / BURN_CFG.burnDuration);

    try {
      job.renderer.draw(rawP, ts / 1000);
    } catch (err) {
      console.warn('[burn] draw failed:', err);
      job.renderer.destroy();
      engine.jobs.splice(i, 1);
      job.onDone?.();
      continue;
    }

    if (rawP < 0.91) emitFront(job, rawP, dt);
    burnEnergy = Math.max(burnEnergy, Math.sin(rawP * Math.PI));

    if (rawP >= 1) {
      job.renderer.destroy();
      engine.jobs.splice(i, 1);
      job.onDone?.();
    }
  }

  updateAndDrawParticles(dt);
  stepSprings(dt);

  if (engine.firelight) {
    engine.firelight.style.opacity = burnEnergy > 0.01 ? String((0.68 * burnEnergy).toFixed(3)) : '0';
  }

  if (engine.jobs.length > 0 || engine.particles.length > 0 || engine.springs.length > 0) {
    engine.raf = requestAnimationFrame(tick);
  } else {
    engine.raf = 0;
    engine.lastTs = 0;
    if (engine.firelight) engine.firelight.style.opacity = '0';
    engine.particleCtx?.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
}

function scheduleBurnJob(snap, delayMs, { onMount, onDone } = {}) {
  ensureGlobalLayers();
  const seed = Math.random() * 14;
  const renderer = makeWebGLBurn(snap.canvas, snap.rect, BURN_CFG.pad, seed);

  engine.jobs.push({
    rect: snap.rect,
    seed,
    emission: 0,
    renderer,
    startAt: performance.now() + delayMs,
    mounted: false,
    onMount,
    onDone,
  });

  wakeEngine();
}

function findBin() {
  for (const el of document.querySelectorAll('[data-bin-target]')) {
    const r = el.getBoundingClientRect();
    if (isVisible(r)) return el;
  }
  return null;
}

function bumpBin(bin) {
  if (!bin || typeof bin.animate !== 'function') return;
  bin.animate(
    [{ transform: 'scale(1)' }, { transform: 'scale(1.22,.86)' }, { transform: 'scale(.94,1.08)' }, { transform: 'scale(1)' }],
    { duration: 340, easing: 'ease-out' },
  );
}

function findPhotoElement(id) {
  let best = null;
  let area = 0;
  for (const el of document.querySelectorAll(`[data-photo-id="${cssId(id)}"]`)) {
    const r = el.getBoundingClientRect();
    if (!isVisible(r)) continue;
    const a = r.width * r.height;
    if (a > area) {
      best = el;
      area = a;
    }
  }
  return best;
}

/* ============================================================================
   PUBLIC REUSABLE API: burnDelete(element) -> Promise<void>
   - Burns the REAL visible DOM element in monochrome black/white/grey for 2.2s
   - Prevents double clicks while burning (returns the in-flight Promise)
   - Quick opacity fade when prefers-reduced-motion: reduce is enabled
   - Keeps element in layout (visibility: hidden) until resolved so siblings don't jump early
   - Pass { keepElement: true } (e.g. preview mode) to restore visibility after burning
   ============================================================================ */
export function burnDelete(element, opts = {}) {
  if (!isBrowser() || !element || !(element instanceof Element)) {
    return Promise.resolve();
  }
  if (activeBurns.has(element)) {
    return activeBurns.get(element);
  }

  const prevVisibility = element.style.visibility;
  const prevPointerEvents = element.style.pointerEvents;
  const prevOpacity = element.style.opacity;
  const prevTransition = element.style.transition;
  const prevAriaBusy = element.getAttribute('aria-busy');

  element.dataset.burning = 'true';
  element.setAttribute('aria-busy', 'true');
  element.style.pointerEvents = 'none';

  const cleanupState = (restoreVisual = false) => {
    activeBurns.delete(element);
    delete element.dataset.burning;
    if (prevAriaBusy === null) element.removeAttribute('aria-busy');
    else element.setAttribute('aria-busy', prevAriaBusy);
    element.style.pointerEvents = prevPointerEvents;
    if (restoreVisual) {
      element.style.visibility = prevVisibility;
      element.style.opacity = prevOpacity;
      element.style.transition = prevTransition;
    }
  };

  const promise = new Promise((resolve) => {
    const bin = opts.bumpBin ? findBin() : null;
    const finish = () => {
      if (bin) bumpBin(bin);
      cleanupState(Boolean(opts.keepElement));
      opts.onDone?.();
      resolve();
    };

    if (isReducedMotion()) {
      element.style.transition = `opacity ${BURN_CFG.reducedFadeMs}ms ease`;
      requestAnimationFrame(() => {
        element.style.opacity = '0';
      });
      setTimeout(finish, BURN_CFG.reducedFadeMs + 20);
      return;
    }

    const runWithSnap = (snap) => {
      if (!snap) {
        finish();
        return;
      }
      scheduleBurnJob(snap, opts.delayMs || 0, {
        onMount: () => {
          element.style.visibility = 'hidden';
        },
        onDone: finish,
      });
    };

    // Fast sync path when caller explicitly requests synchronous capture (before immediate React unmount).
    if (opts.sync) {
      try {
        runWithSnap(captureSyncFallback(element));
      } catch (err) {
        console.warn('[burn] capture failed:', err);
        finish();
      }
      return;
    }

    captureElement(element)
      .then(runWithSnap)
      .catch((err) => {
        console.warn('[burn] capture failed:', err);
        finish();
      });
  });

  activeBurns.set(element, promise);
  return promise;
}

/* Convenience wrapper for burning multiple elements concurrently and sliding survivors up. */
export async function burnDeleteMany(elements, opts = {}) {
  const valid = (elements || []).filter((el) => el && el instanceof Element && isVisible(el.getBoundingClientRect()));
  if (!valid.length) return;
  const maxConc = isMobileViewport() ? BURN_CFG.maxConcurrentMobile : BURN_CFG.maxConcurrent;
  const batch = valid.slice(0, maxConc);
  await Promise.all(
    batch.map((el, idx) => burnDelete(el, { ...opts, delayMs: idx * BURN_CFG.staggerMs })),
  );
}

/* Backwards-compatible helpers used across Nest (all powered by burnDelete). */
export function destroyPhotosEffect(ids, opts = {}) {
  try {
    if (!isBrowser() || !Array.isArray(ids) || !ids.length) {
      opts.onDone?.();
      return Promise.resolve();
    }
    const maxConc = isMobileViewport() ? BURN_CFG.maxConcurrentMobile : BURN_CFG.maxConcurrent;
    const els = [];
    for (const id of ids) {
      if (els.length >= maxConc) break;
      const el = findPhotoElement(id);
      if (el) els.push(el);
    }
    if (!els.length) {
      bumpBin(findBin());
      opts.onDone?.();
      return Promise.resolve();
    }
    const jobs = els.map((el, idx) => burnDelete(el, {
      sync: opts.sync !== false,
      delayMs: idx * BURN_CFG.staggerMs,
      bumpBin: idx === els.length - 1,
      keepElement: opts.keepElement,
    }));
    return Promise.all(jobs).then(() => {
      opts.onDone?.();
    });
  } catch (err) {
    console.warn('[burn] photo effect failed:', err);
    opts.onDone?.();
    return Promise.resolve();
  }
}

export function destroyElementEffect(el, opts = {}) {
  try {
    if (!isBrowser() || !el) {
      opts.onDone?.();
      return Promise.resolve();
    }
    return burnDelete(el, { ...opts, sync: opts.sync ?? false });
  } catch (err) {
    console.warn('[burn] element effect failed:', err);
    opts.onDone?.();
    return Promise.resolve();
  }
}

export function destroyAlbumEffect(albumId) {
  try {
    if (!isBrowser() || !albumId) return Promise.resolve();
    const el = document.querySelector(`[data-album-id="${cssId(albumId)}"]`);
    if (el && isVisible(el.getBoundingClientRect())) {
      return burnDelete(el, { sync: true, bumpBin: true });
    }
    return Promise.resolve();
  } catch (err) {
    console.warn('[burn] album effect failed:', err);
    return Promise.resolve();
  }
}
