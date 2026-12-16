'use client';
/* Tactile Burn & Shred delete animations (adapted cleanly for instant delete clicks in Nest).
   - Burn (default): WebGL shader flame front + curling carbon char + glowing ember seam + ember/ash/smoke particles + ambient firelight
     with Canvas 2D pixel fallback when WebGL is unavailable.
   - Shred: 28 mechanical ribbon strips feeding through a vibrating shredder slot hairline with sinusoidal paper curl and gravity drop.
   - All measurements & snapshots happen synchronously before React unmounts deleted items. */

import {
  BURN_SHRED_CFG,
  DELETE_EFFECT_EVENT,
  DELETE_EFFECT_KEY,
  burnField,
  burnThreshold,
  computeFittedRect,
  normalizeDeleteEffect,
  trimParticleQueue,
} from './burnShredConfig.mjs';

const VERTEX_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAGMENT_SRC = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform float u_p;
uniform float u_t;
uniform float u_seed;
uniform vec2 u_size;
uniform float u_pad;
uniform float u_scale;
uniform vec3 u_ember;

float h21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.17);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x),
    mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 m = mat2(1.62, -1.2, 1.2, 1.62);
  for (int i = 0; i < 5; i++) {
    v += a * vnoise(p);
    p = m * p + vec2(1.3, 2.1);
    a *= 0.5;
  }
  return v;
}
float field(vec2 p) {
  float n = fbm(p * u_scale + vec2(u_seed * 3.17, u_seed * 1.73));
  return n * 0.42 + (1.0 - p.y) * 0.38 + (1.0 - abs(p.x - 0.5)) * 0.2;
}

void main() {
  vec2 full = u_size + 2.0 * u_pad;
  vec2 uv = (vec2(v_uv.x, 1.0 - v_uv.y) * full - u_pad) / u_size;
  float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  vec2 cuv = clamp(uv, 0.0, 1.0);
  vec4 card = texture2D(u_tex, vec2(cuv.x, 1.0 - cuv.y));
  card.a *= inside;

  float f = field(uv);
  float thr = u_p * 1.47 - 0.065;
  float d = f - thr;

  float paper = smoothstep(-0.003, 0.007, d) * card.a;
  float charM = smoothstep(0.0, 0.055, d);
  vec3 cCol = mix(vec3(0.06, 0.055, 0.05), card.rgb, charM);
  cCol += vec3(0.11, 0.04, 0.01) * exp(-max(d, 0.0) * 60.0);

  float seam = exp(-abs(d) * 300.0);
  float core = exp(-abs(d) * 900.0);
  float fringe = exp(-abs(d) * 40.0) * smoothstep(-0.02, 0.04, d);
  float edgeGlow = seam * card.a;

  float ft = u_t * 2.5;
  float fn = fbm(vec2(uv.x * 13.0 + u_seed, uv.y * 8.0 + ft));
  float fd = d + (fn - 0.5) * 0.16 + 0.035;
  float flam = exp(-abs(fd) * 95.0) * smoothstep(-0.22, -0.005, d) * smoothstep(0.03, -0.02, d) * card.a;
  float flCore = smoothstep(0.3, 0.85, fn) * flam;

  float fade = smoothstep(1.0, 0.91, u_p);
  vec3 col = cCol * paper;
  col += u_ember * edgeGlow * 1.4;
  col += vec3(1.0, 0.86, 0.62) * core * card.a * 0.9;
  col += u_ember * fringe * 0.25 * card.a;
  col += mix(u_ember, vec3(1.0, 0.72, 0.22), flCore) * flam * 0.95;

  float alpha = clamp(paper + edgeGlow * 0.85 + flam * 0.65, 0.0, 1.0) * fade;
  gl_FragColor = vec4(col * alpha, alpha);
}`;

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const isVisible = (r) => r && r.width > 8 && r.height > 8 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
const cssId = (id) => (window.CSS && CSS.escape ? CSS.escape(String(id)) : String(id).replace(/["\\]/g, '\\$&'));
const smoothstep = (e0, e1, x) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0 || 1)));
  return t * t * (3 - 2 * t);
};

export function getDeleteEffectMode() {
  if (typeof window === 'undefined') return 'burn';
  try {
    return normalizeDeleteEffect(window.localStorage.getItem(DELETE_EFFECT_KEY));
  } catch {
    return 'burn';
  }
}

export function setDeleteEffectMode(mode) {
  const next = normalizeDeleteEffect(mode);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DELETE_EFFECT_KEY, next);
    } catch {
      /* ignore storage errors */
    }
    window.dispatchEvent(new CustomEvent(DELETE_EFFECT_EVENT, { detail: next }));
  }
  return next;
}

/* Global active engine state (only runs rAF when effects or particles exist). */
const engine = {
  jobs: [],
  particles: [],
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
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    cv.style.width = `${w}px`;
    cv.style.height = `${h}px`;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function spawnParticle(type, x, y, vx, vy, size, life, extra = {}) {
  engine.particles.push({
    type,
    x,
    y,
    vx,
    vy,
    size,
    life,
    age: 0,
    seed: Math.random() * 100,
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 4,
    ...extra,
  });
  trimParticleQueue(engine.particles, BURN_SHRED_CFG.maxParticles);
}

function emitFront(job, prog, dt) {
  const thr = burnThreshold(prog);
  const samples = job.samples || 24;
  for (let i = 0; i < samples; i += 1) {
    const nx = Math.random();
    const ny = Math.random();
    const f = burnField(nx, ny, job.seed);
    if (Math.abs(f - thr) > 0.048) continue;

    const px = job.rect.left + nx * job.rect.width;
    const py = job.rect.top + ny * job.rect.height;

    if (Math.random() < dt * 28) {
      spawnParticle(
        'ember',
        px,
        py,
        (Math.random() - 0.5) * 32,
        -24 - Math.random() * 75,
        1.1 + Math.random() * 2.1,
        0.55 + Math.random() * 0.9,
      );
    }
    if (Math.random() < dt * 11) {
      spawnParticle(
        'ash',
        px,
        py,
        (Math.random() - 0.5) * 20,
        -10 - Math.random() * 34,
        1.4 + Math.random() * 2.5,
        0.95 + Math.random() * 1.15,
      );
    }
    if (Math.random() < dt * 9) {
      spawnParticle(
        'smoke',
        px,
        py,
        (Math.random() - 0.5) * 16,
        -18 - Math.random() * 44,
        6 + Math.random() * 13,
        0.9 + Math.random() * 1.1,
      );
    }
  }
}

function emitShredDust(job, dt) {
  if (Math.random() > dt * 20) return;
  const x = job.rect.left + Math.random() * job.rect.width;
  const y = job.rect.bottom;
  spawnParticle(
    'dust',
    x,
    y,
    (Math.random() - 0.5) * 38,
    18 + Math.random() * 55,
    1.2 + Math.random() * 1.8,
    0.45 + Math.random() * 0.45,
    { tint: job.dustColor || 'rgba(200,196,188,0.72)' },
  );
}

function stepParticles(dt, ts) {
  syncParticleCanvasSize();
  const ctx = engine.particleCtx;
  if (!ctx) return;
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

  for (let i = engine.particles.length - 1; i >= 0; i -= 1) {
    const p = engine.particles[i];
    p.age += dt;
    if (p.age >= p.life) {
      engine.particles.splice(i, 1);
      continue;
    }
    const k = p.age / p.life;

    if (p.type === 'ember') {
      p.vx += (Math.sin(ts * 0.008 + p.seed) * 14 - p.vx * 0.4) * dt;
      p.vy -= 18 * dt;
      p.vx *= 0.985;
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      const a = Math.sin(k * Math.PI) * 0.95;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 2.5);
      g.addColorStop(0, `rgba(255,245,205,${a})`);
      g.addColorStop(0.4, `rgba(255,112,24,${a * 0.72})`);
      g.addColorStop(1, 'rgba(255,58,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * 2.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.type === 'ash') {
      p.vx += Math.sin(ts * 0.005 + p.seed) * 18 * dt;
      p.vy += -14 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;

      const a = Math.sin(k * Math.PI) * 0.72;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = `rgba(38,34,29,${a})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.size, p.size * 0.56, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (p.type === 'smoke') {
      p.vx += Math.sin(ts * 0.003 + p.seed) * 10 * dt;
      p.vy -= 10 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const r = p.size * (0.7 + k * 2.2);
      const a = Math.sin(k * Math.PI) * 0.14;
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      g.addColorStop(0, `rgba(24,22,20,${a})`);
      g.addColorStop(1, 'rgba(24,22,20,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.type === 'dust') {
      p.vy += 120 * dt;
      p.vx *= 0.96;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
      const a = (1 - k) * 0.85;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.tint || 'rgba(180,180,180,0.8)';
      ctx.fillRect(-p.size * 0.5, -p.size * 0.35, p.size, p.size * 0.7);
      ctx.restore();
    }
  }
}

/* WebGL burn renderer with automatic 2D pixel fallback and strict context cleanup. */
function makeWebGLBurn(sourceCanvas, rect, pad, seed) {
  const cv = document.createElement('canvas');
  cv.className = 'bs-canvas bs-burn-canvas';
  cv.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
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

  const gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: false });
  if (!gl) return makeCanvasBurn(sourceCanvas, rect, pad, seed);

  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, VERTEX_SRC);
  const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT_SRC);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return makeCanvasBurn(sourceCanvas, rect, pad, seed);
  }
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return makeCanvasBurn(sourceCanvas, rect, pad, seed);
  }

  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'a_pos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);

  const uTex = gl.getUniformLocation(prog, 'u_tex');
  const uP = gl.getUniformLocation(prog, 'u_p');
  const uT = gl.getUniformLocation(prog, 'u_t');
  const uSeed = gl.getUniformLocation(prog, 'u_seed');
  const uSize = gl.getUniformLocation(prog, 'u_size');
  const uPad = gl.getUniformLocation(prog, 'u_pad');
  const uScale = gl.getUniformLocation(prog, 'u_scale');
  const uEmber = gl.getUniformLocation(prog, 'u_ember');

  gl.uniform1i(uTex, 0);
  gl.uniform1f(uSeed, seed);
  gl.uniform2f(uSize, rect.width, rect.height);
  gl.uniform1f(uPad, pad);
  gl.uniform1f(uScale, BURN_SHRED_CFG.noiseScale);
  gl.uniform3fv(uEmber, BURN_SHRED_CFG.ember);

  gl.viewport(0, 0, cv.width, cv.height);
  gl.clearColor(0, 0, 0, 0);

  return {
    el: cv,
    draw(progress, timeSec) {
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(uP, progress);
      gl.uniform1f(uT, timeSec);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    destroy() {
      try {
        gl.deleteTexture(tex);
        gl.deleteBuffer(buf);
        gl.deleteProgram(prog);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        gl.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        /* ignore cleanup errors */
      }
      cv.remove();
    },
  };
}

/* Pure Canvas 2D pixel burn fallback if WebGL is disabled/unavailable. */
function makeCanvasBurn(sourceCanvas, rect, pad, seed) {
  const cv = document.createElement('canvas');
  cv.className = 'bs-canvas bs-burn-canvas';
  cv.setAttribute('aria-hidden', 'true');
  const w = Math.max(24, Math.min(220, Math.round(rect.width)));
  const h = Math.max(24, Math.min(220, Math.round(rect.height)));
  cv.width = w;
  cv.height = h;
  Object.assign(cv.style, {
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  });

  const ctx = cv.getContext('2d');
  ctx.drawImage(sourceCanvas, 0, 0, w, h);
  const baseData = ctx.getImageData(0, 0, w, h);
  const fieldGrid = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      fieldGrid[y * w + x] = burnField(x / w, y / h, seed);
    }
  }
  const out = ctx.createImageData(w, h);

  return {
    el: cv,
    draw(progress) {
      const thr = burnThreshold(progress);
      const fade = progress > 0.91 ? Math.max(0, 1 - (progress - 0.91) / 0.09) : 1;
      const src = baseData.data;
      const dst = out.data;
      for (let i = 0; i < w * h; i += 1) {
        const idx = i * 4;
        const a0 = src[idx + 3] / 255;
        if (a0 <= 0.01) {
          dst[idx + 3] = 0;
          continue;
        }
        const d = fieldGrid[i] - thr;
        if (d < -0.025) {
          dst[idx + 3] = 0;
          continue;
        }
        if (d < 0.022) {
          const glow = Math.max(0, 1 - Math.abs(d) / 0.022);
          dst[idx] = Math.min(255, Math.round(255 * (0.75 + glow * 0.25)));
          dst[idx + 1] = Math.min(255, Math.round(85 + glow * 155));
          dst[idx + 2] = Math.min(255, Math.round(glow * 140));
          dst[idx + 3] = Math.round(Math.min(1, glow * 1.15) * a0 * fade * 255);
        } else if (d < 0.068) {
          const k = (d - 0.022) / 0.046;
          dst[idx] = Math.round(src[idx] * k + 24 * (1 - k));
          dst[idx + 1] = Math.round(src[idx + 1] * k + 18 * (1 - k));
          dst[idx + 2] = Math.round(src[idx + 2] * k + 16 * (1 - k));
          dst[idx + 3] = Math.round(a0 * fade * 255);
        } else {
          dst[idx] = src[idx];
          dst[idx + 1] = src[idx + 1];
          dst[idx + 2] = src[idx + 2];
          dst[idx + 3] = Math.round(a0 * fade * 255);
        }
      }
      ctx.putImageData(out, 0, 0);
    },
    destroy() {
      cv.remove();
    },
  };
}

/* 28-strip mechanical shredder with curled translucent ribbons & vibrating slot hairline at element bottom. */
function makeShred(sourceCanvas, rect, pad) {
  const cv = document.createElement('canvas');
  cv.className = 'bs-canvas bs-shred-canvas';
  cv.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const bleedX = 48;
  const topPad = 8;
  const fullW = rect.width + bleedX * 2;
  const fullH = rect.height * 2 + pad * 2 + 190;
  cv.width = Math.max(1, Math.round(fullW * dpr));
  cv.height = Math.max(1, Math.round(fullH * dpr));
  Object.assign(cv.style, {
    left: `${rect.left - bleedX}px`,
    top: `${rect.top - topPad}px`,
    width: `${fullW}px`,
    height: `${fullH}px`,
  });

  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, bleedX * dpr, topPad * dpr);

  const slot = document.createElement('div');
  slot.className = 'bs-slot';
  slot.setAttribute('aria-hidden', 'true');
  const slotPad = 14;
  Object.assign(slot.style, {
    left: `${rect.left - slotPad}px`,
    top: `${rect.bottom - 1}px`,
    width: `${rect.width + slotPad * 2}px`,
  });

  const N = BURN_SHRED_CFG.stripCount;
  const SEGS = BURN_SHRED_CFG.stripSegments;
  const w = rect.width;
  const h = rect.height;
  const sw = sourceCanvas.width / N;
  const dw = w / N;

  const strips = Array.from({ length: N }, (_, i) => ({
    i,
    sw,
    dw,
    sx: i * sw,
    curl: (i % 2 ? 1 : -1) * (10 + Math.random() * 14),
    freq: 0.7 + Math.random() * 0.65,
    phase: Math.random() * Math.PI * 2,
    drift: (Math.random() - 0.5) * 28,
    speed: 0.93 + Math.random() * 0.14,
  }));

  return {
    el: cv,
    slot,
    draw(progress, timeSec) {
      ctx.clearRect(-bleedX, -topPad, fullW, fullH);

      const feedP = Math.min(progress / 0.78, 1);
      const feed = smoothstep(0, 1, feedP) * h;
      const drop = Math.max(0, (progress - 0.68) / 0.32);

      // Vibrate shredder hairline subtly during feeding
      const vib = progress < 0.8 ? Math.sin(timeSec * 85) * 1.15 : 0;
      const slotOp = progress < 0.08 ? progress / 0.08 : progress > 0.78 ? Math.max(0, 1 - (progress - 0.78) / 0.16) : 1;
      slot.style.opacity = String(slotOp);
      slot.style.transform = `translate3d(${vib.toFixed(2)}px, ${(vib * 0.45).toFixed(2)}px, 0)`;

      // Unshredded upper card sliding downward into the slot at y = h
      if (feed < h) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(-bleedX, -topPad, fullW, h + topPad);
        ctx.clip();
        ctx.drawImage(sourceCanvas, 0, 0, sourceCanvas.width, sourceCanvas.height, 0, feed, w, h);
        ctx.restore();
      }

      // Sliced strips curling & cascading down below the slot (y >= h)
      if (feed > 0.5) {
        const fedRatio = feed / h;
        const drawnLen = Math.min(feed, h);
        const fadeOut = drop > 0.2 ? Math.max(0, 1 - (drop - 0.2) / 0.8) : 1;
        ctx.globalAlpha = fadeOut;

        for (const s of strips) {
          const grav = drop * drop * 165 * s.speed;
          const xBase = s.i * dw;
          const segH = drawnLen / SEGS;
          const srcSegH = (sourceCanvas.height * fedRatio) / SEGS;
          const srcStart = Math.max(0, sourceCanvas.height * (1 - fedRatio));

          for (let j = 0; j < SEGS; j += 1) {
            const frac = j / SEGS;
            const fracNext = (j + 1) / SEGS;
            const y0 = h + j * segH + grav;
            const curl0 = Math.sin(frac * Math.PI * 1.65 * s.freq + s.phase + drop * 2.2) * s.curl * frac + s.drift * drop * frac;
            const curl1 = Math.sin(fracNext * Math.PI * 1.65 * s.freq + s.phase + drop * 2.2) * s.curl * fracNext + s.drift * drop * fracNext;
            const x0 = xBase + curl0;
            const x1 = xBase + curl1;
            const skewX = (x1 - x0) / Math.max(0.5, segH);

            ctx.save();
            ctx.transform(1, 0, skewX, 1, x0, y0);
            ctx.drawImage(
              sourceCanvas,
              s.sx,
              srcStart + j * srcSegH,
              Math.max(1, s.sw - 0.35),
              Math.max(0.5, srcSegH),
              0,
              0,
              Math.max(1, dw - 0.85),
              segH + 0.6,
            );
            ctx.restore();
          }
        }
        ctx.globalAlpha = 1;
      }
    },
    destroy() {
      slot.remove();
      cv.remove();
    },
  };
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

/* Finds the largest visible DOM representation of a photo/video (Lightbox stage beats thumbnail behind scrim). */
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

/* Synchronously paints any photo, video, fallback, event card, or note card into a crisp offscreen canvas. */
function captureSnapshot(el, opts = {}) {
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

  const maxSide = BURN_SHRED_CFG.maxSide;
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

  let painted = false;
  if (mediaEl && mediaEl.tagName === 'IMG' && mediaEl.complete && mediaEl.naturalWidth > 0) {
    try {
      drawCoverImage(ctx, mediaEl, cw, ch, mediaEl.naturalWidth, mediaEl.naturalHeight, fit);
      painted = true;
    } catch {
      painted = false;
    }
  } else if (mediaEl && mediaEl.tagName === 'VIDEO' && mediaEl.readyState >= 2 && mediaEl.videoWidth > 0) {
    try {
      drawCoverImage(ctx, mediaEl, cw, ch, mediaEl.videoWidth, mediaEl.videoHeight, 'contain');
      painted = true;
    } catch {
      painted = false;
    }
  }

  if (!painted && el.classList.contains('note-item')) {
    paintNoteCard(ctx, cw, ch, scale, el, cs, opts);
    painted = true;
  }

  if (!painted && el.classList.contains('ecard')) {
    paintEventCard(ctx, cw, ch, scale, el, cs);
    painted = true;
  }

  if (!painted && opts.previewCard) {
    paintPreviewCard(ctx, cw, ch, scale, cs, opts);
    painted = true;
  }

  if (!painted) {
    // Fallback gradient tile or video frame
    const bg = cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' ? cs.backgroundColor : '#262626';
    const g = ctx.createLinearGradient(0, 0, cw, ch);
    g.addColorStop(0, bg);
    g.addColorStop(1, '#141414');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cw, ch);
    // Subtle center emblem
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.arc(cw / 2, ch / 2, Math.min(cw, ch) * 0.14, 0, Math.PI * 2);
    ctx.fill();
  }

  return { canvas: cv, rect, dustColor: cs.backgroundColor };
}

function wrapLines(ctx, text, maxW, maxLines) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= maxW) {
      line = next;
    } else {
      if (line) lines.push(line);
      line = word;
      if (lines.length >= maxLines) break;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  return lines;
}

function paintNoteCard(ctx, cw, ch, scale, el, cs, opts) {
  const isDark = document.documentElement.dataset.theme === 'dark';
  ctx.fillStyle = isDark ? '#141414' : '#ffffff';
  ctx.fillRect(0, 0, cw, ch);
  ctx.strokeStyle = isDark ? '#2a2a2a' : '#e0e0e0';
  ctx.lineWidth = Math.max(1, scale);
  roundRectPath(ctx, 0.5, 0.5, cw - 1, ch - 1, 14 * scale);
  ctx.stroke();

  const pad = 14 * scale;
  const fg = isDark ? '#f2f2f2' : '#111111';
  const muted = isDark ? '#9a9a9a' : '#666666';
  const author = opts.author || el.querySelector('.note-head strong')?.textContent || 'Note';
  const rawBody = opts.text || el.querySelector('.note-rich')?.textContent || '';

  ctx.fillStyle = fg;
  ctx.font = `700 ${Math.max(10, Math.round(13 * scale))}px -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.fillText(author, pad, pad + 13 * scale);

  ctx.fillStyle = muted;
  ctx.font = `400 ${Math.max(9, Math.round(12.5 * scale))}px -apple-system, BlinkMacSystemFont, sans-serif`;
  const lines = wrapLines(ctx, rawBody, cw - pad * 2, 4);
  lines.forEach((ln, idx) => {
    ctx.fillText(ln, pad, pad + (32 + idx * 16) * scale);
  });
}

function paintEventCard(ctx, cw, ch, scale, el, cs) {
  const isDark = document.documentElement.dataset.theme === 'dark';
  ctx.fillStyle = cs.backgroundColor || (isDark ? '#141414' : '#ffffff');
  ctx.fillRect(0, 0, cw, ch);
  const imgs = el.querySelectorAll('img');
  if (imgs.length && imgs[0].complete && imgs[0].naturalWidth > 0) {
    try {
      drawCoverImage(ctx, imgs[0], cw, ch * 0.62, imgs[0].naturalWidth, imgs[0].naturalHeight, 'cover');
    } catch { /* ignore */ }
  }
  const title = el.querySelector('.ecard-title')?.textContent || 'Event';
  ctx.fillStyle = isDark ? '#f2f2f2' : '#111111';
  ctx.font = `700 ${Math.max(11, Math.round(14 * scale))}px -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.fillText(title.slice(0, 32), 14 * scale, ch * 0.78);
}

function paintPreviewCard(ctx, cw, ch, scale, cs, opts) {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const g = ctx.createLinearGradient(0, 0, cw, ch);
  if (isDark) {
    g.addColorStop(0, '#1d1d1d');
    g.addColorStop(1, '#0e0e0e');
  } else {
    g.addColorStop(0, '#faf9f7');
    g.addColorStop(1, '#ebe9e4');
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, cw, ch);

  ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)';
  ctx.lineWidth = Math.max(1, scale);
  roundRectPath(ctx, 1, 1, cw - 2, ch - 2, 12 * scale);
  ctx.stroke();

  // Inner keepsake frame
  const m = 12 * scale;
  ctx.fillStyle = isDark ? '#272727' : '#d9d5cc';
  roundRectPath(ctx, m, m, cw - m * 2, ch * 0.56, 8 * scale);
  ctx.fill();

  // Minimal mountain silhouette inside keepsake frame
  ctx.fillStyle = isDark ? '#3a3a3a' : '#b8b2a6';
  ctx.beginPath();
  ctx.moveTo(m, m + ch * 0.56);
  ctx.lineTo(m + (cw - m * 2) * 0.35, m + ch * 0.24);
  ctx.lineTo(m + (cw - m * 2) * 0.62, m + ch * 0.42);
  ctx.lineTo(m + (cw - m * 2) * 0.82, m + ch * 0.28);
  ctx.lineTo(cw - m, m + ch * 0.56);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = isDark ? '#f2f2f2' : '#111111';
  ctx.font = `700 ${Math.max(10, Math.round(13 * scale))}px -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.fillText(opts.title || 'Keepsake memory', m, ch * 0.78);
  ctx.fillStyle = isDark ? '#9c9c9c' : '#666666';
  ctx.font = `500 ${Math.max(9, Math.round(11 * scale))}px -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.fillText(opts.subtitle || 'Instant burn or shred on delete', m, ch * 0.89);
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
      if (job.renderer.slot) document.body.append(job.renderer.slot);
    }

    const elapsed = (ts - job.startAt) / 1000;
    const dur = job.mode === 'burn' ? BURN_SHRED_CFG.burnDuration : BURN_SHRED_CFG.shredDuration;
    const rawP = Math.min(1, elapsed / dur);

    job.renderer.draw(rawP, ts / 1000);

    if (job.mode === 'burn') {
      if (rawP < 0.86) emitFront(job, rawP, dt);
      burnEnergy = Math.max(burnEnergy, Math.sin(rawP * Math.PI));
    } else if (rawP < 0.78) {
      emitShredDust(job, dt);
    }

    if (rawP >= 1) {
      job.renderer.destroy();
      engine.jobs.splice(i, 1);
      job.onDone?.();
    }
  }

  stepParticles(dt, ts);

  if (engine.firelight) {
    engine.firelight.style.opacity = burnEnergy > 0.01 ? String((0.75 * burnEnergy).toFixed(3)) : '0';
  }

  if (engine.jobs.length > 0 || engine.particles.length > 0) {
    engine.raf = requestAnimationFrame(tick);
  } else {
    engine.raf = 0;
    engine.lastTs = 0;
    if (engine.firelight) engine.firelight.style.opacity = '0';
    engine.particleCtx?.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }
}

function scheduleJob(snap, mode, delayMs, onDone) {
  ensureGlobalLayers();
  const seed = Math.random() * 14;
  const renderer =
    mode === 'shred'
      ? makeShred(snap.canvas, snap.rect, BURN_SHRED_CFG.pad)
      : makeWebGLBurn(snap.canvas, snap.rect, BURN_SHRED_CFG.pad, seed);

  const area = snap.rect.width * snap.rect.height;
  const samples = area > 90000 ? 32 : area > 25000 ? 22 : 14;

  engine.jobs.push({
    mode,
    rect: snap.rect,
    seed,
    samples,
    dustColor: snap.dustColor,
    renderer,
    startAt: performance.now() + delayMs,
    mounted: false,
    onDone,
  });

  if (!engine.raf) {
    engine.lastTs = 0;
    engine.raf = requestAnimationFrame(tick);
  }
}

/* Trigger burn or shred immediately on deleted photo/video elements (call BEFORE React removes DOM nodes). */
export function destroyPhotosEffect(ids, opts = {}) {
  try {
    if (typeof window === 'undefined' || !Array.isArray(ids) || !ids.length) return;
    const bin = findBin();
    if (reduced()) {
      bumpBin(bin);
      opts.onDone?.();
      return;
    }

    const mode = normalizeDeleteEffect(opts.mode || getDeleteEffectMode());
    const jobs = [];
    for (const id of ids) {
      if (jobs.length >= BURN_SHRED_CFG.maxConcurrent) break;
      const el = findPhotoElement(id);
      if (!el) continue;
      const snap = captureSnapshot(el, opts);
      if (snap) jobs.push(snap);
    }

    if (!jobs.length) {
      bumpBin(bin);
      opts.onDone?.();
      return;
    }

    let remaining = jobs.length;
    jobs.forEach((snap, idx) => {
      scheduleJob(snap, mode, idx * BURN_SHRED_CFG.staggerMs, () => {
        remaining -= 1;
        if (remaining === 0) {
          bumpBin(bin);
          opts.onDone?.();
        }
      });
    });
  } catch {
    /* animation must never block a delete */
  }
}

/* Trigger burn or shred immediately on any single DOM element (Note card, Event card, or Settings preview). */
export function destroyElementEffect(el, opts = {}) {
  try {
    if (typeof window === 'undefined' || !el) {
      opts.onDone?.();
      return;
    }
    const bin = opts.bumpBin ? findBin() : null;
    if (reduced()) {
      if (bin) bumpBin(bin);
      opts.onDone?.();
      return;
    }

    const mode = normalizeDeleteEffect(opts.mode || getDeleteEffectMode());
    const snap = captureSnapshot(el, opts);
    if (!snap) {
      if (bin) bumpBin(bin);
      opts.onDone?.();
      return;
    }

    scheduleJob(snap, mode, 0, () => {
      if (bin) bumpBin(bin);
      opts.onDone?.();
    });
  } catch {
    opts.onDone?.();
  }
}

export function destroyAlbumEffect(albumId) {
  try {
    if (typeof window === 'undefined' || !albumId) return;
    const el = document.querySelector(`[data-album-id="${cssId(albumId)}"]`);
    if (el && isVisible(el.getBoundingClientRect())) {
      destroyElementEffect(el, { bumpBin: true });
    }
  } catch {
    /* ignore */
  }
}
