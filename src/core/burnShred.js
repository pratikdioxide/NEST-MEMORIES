'use client';
/* Tactile Monochrome Burn delete animation (instant click-triggered, theme-matched black & white flame):
   - WebGL shader flame front + curling charcoal/silver char + stark monochrome seam + rising white/black flames, embers, ash & smoke
   - Automatic Canvas 2D fallback if WebGL is unavailable
   - All measurements & snapshots happen synchronously before React unmounts deleted items. */

import {
  BURN_CFG,
  burnContourBands,
  burnField,
  burnThreshold,
  computeFittedRect,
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
uniform float u_dark;
uniform vec2 u_size;
uniform float u_pad;
uniform float u_scale;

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

  float paper = smoothstep(-0.003, 0.008, d) * card.a;
  float charM = smoothstep(0.0, 0.085, d);

  // Bold deep carbon char edge so light and dark cards both show an unmistakable burnt border
  vec3 charBase = mix(vec3(0.03, 0.03, 0.035), vec3(0.04, 0.04, 0.045), u_dark);
  vec3 cCol = mix(charBase, card.rgb, charM);
  vec3 rimTint = mix(vec3(0.01, 0.01, 0.01), vec3(0.85, 0.87, 0.90), u_dark);
  cCol = mix(cCol, rimTint, exp(-max(d, 0.0) * 52.0) * (1.0 - charM * 0.65) * 0.48);

  float seam = exp(-abs(d) * 200.0);
  float core = exp(-abs(d) * 620.0);
  float fringe = exp(-abs(d) * 32.0) * smoothstep(-0.04, 0.06, d);
  float edgeGlow = seam * card.a;

  // Taller licking monochrome flame tongues rising in consumed region
  float ft = u_t * 2.75;
  float fn = fbm(vec2(uv.x * 12.5 + u_seed, uv.y * 7.2 + ft));
  float fd = d + (fn - 0.5) * 0.22 + 0.045;
  float flam = exp(-abs(fd) * 58.0) * smoothstep(-0.34, -0.004, d) * smoothstep(0.045, -0.02, d) * card.a;
  float flCore = smoothstep(0.36, 0.82, fn);

  float fade = smoothstep(1.0, 0.91, u_p);

  // Strict Black & White theme-matched flame palette (zero yellow/orange):
  // Light theme (u_dark=0): deep jet-black soot outer flames with stark white incandescent core
  // Dark theme  (u_dark=1): cool silver outer flame mist with brilliant crisp pure-white core
  vec3 outerSeam = mix(vec3(0.04, 0.04, 0.045), vec3(0.90, 0.91, 0.94), u_dark);
  vec3 innerCore = vec3(1.0, 1.0, 1.0);
  vec3 fringeCol = mix(vec3(0.03, 0.03, 0.035), vec3(0.82, 0.84, 0.88), u_dark);
  vec3 flameOuter = mix(vec3(0.03, 0.03, 0.035), vec3(0.68, 0.70, 0.75), u_dark);
  vec3 flameInner = vec3(1.0, 1.0, 1.0);

  vec3 col = cCol * paper;
  col += outerSeam * edgeGlow * mix(0.95, 1.25, u_dark);
  col += innerCore * core * card.a * mix(1.05, 1.25, u_dark);
  col += fringeCol * fringe * 0.36 * card.a;
  col += mix(flameOuter, flameInner, flCore) * flam * 1.15;

  float alpha = clamp(paper + edgeGlow * 0.95 + flam * 0.88, 0.0, 1.0) * fade;
  gl_FragColor = vec4(col * alpha, alpha);
}`;

const isDarkTheme = () => typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark';
const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const isVisible = (r) => r && r.width > 8 && r.height > 8 && r.bottom > 0 && r.right > 0 && r.top < window.innerHeight && r.left < window.innerWidth;
const cssId = (id) => (window.CSS && CSS.escape ? CSS.escape(String(id)) : String(id).replace(/["\\]/g, '\\$&'));

/* Global active engine state (only runs rAF when burn jobs or particles exist). */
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

function spawnParticle(type, x, y, vx, vy, size, life) {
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
  });
  trimParticleQueue(engine.particles, BURN_CFG.maxParticles);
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

function stepParticles(dt, ts) {
  syncParticleCanvasSize();
  const ctx = engine.particleCtx;
  if (!ctx) return;
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  const dark = isDarkTheme();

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
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * 2.6);
      if (dark) {
        g.addColorStop(0, `rgba(255,255,255,${a})`);
        g.addColorStop(0.45, `rgba(212,212,216,${a * 0.65})`);
        g.addColorStop(1, 'rgba(140,140,148,0)');
      } else {
        g.addColorStop(0, `rgba(255,255,255,${a})`);
        g.addColorStop(0.35, `rgba(28,28,30,${a * 0.85})`);
        g.addColorStop(1, 'rgba(17,17,17,0)');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * 2.6, 0, Math.PI * 2);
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
      ctx.fillStyle = dark ? `rgba(218,218,222,${a * 0.65})` : `rgba(20,20,22,${a})`;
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
      if (dark) {
        g.addColorStop(0, `rgba(220,220,225,${a})`);
        g.addColorStop(1, 'rgba(220,220,225,0)');
      } else {
        g.addColorStop(0, `rgba(18,18,20,${a})`);
        g.addColorStop(1, 'rgba(18,18,20,0)');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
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

/* Taint-safe Canvas 2D monochrome burn renderer for cross-origin media (e.g. Backblaze B2 / CDN redirects).
   Never calls getImageData, toDataURL, or WebGL texImage2D on sourceCanvas, so it NEVER throws SecurityError
   while still burning the real visible photo with organic jagged edges, char border, white seam, and flames. */
function makeTaintedCanvasBurn(sourceCanvas, rect, pad, seed) {
  const cv = document.createElement('canvas');
  cv.className = 'bs-canvas bs-burn-canvas';
  cv.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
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

  // Seeded column anchors along the burning edge for rising flame tongues that lick outside the card border
  const flameCount = Math.max(10, Math.min(28, Math.round(rect.width / 10)));
  const flamePhase = Array.from({ length: flameCount }, (_, i) => ({
    u: (i + 0.5) / flameCount,
    phase: seed * 2.1 + i * 1.73,
    tall: 0.7 + ((Math.sin(i * 12.9898 + seed * 7.13) * 43758.5453) % 1 + 1) % 1 * 0.9,
  }));

  return {
    el: cv,
    draw(progress, timeSec) {
      const dark = isDarkTheme();
      const thr = burnThreshold(progress);
      const fade = progress > 0.91 ? Math.max(0, 1 - (progress - 0.91) / 0.09) : 1;

      for (let i = 0; i < fieldW * fieldH; i += 1) {
        const idx = i * 4;
        const d = fieldGrid[i] - thr;
        const bands = burnContourBands(d);

        // Paper alpha mask (white opaque where unburnt, transparent where burnt)
        const pa = Math.round(bands.paper * 255);
        maskData[idx] = 255;
        maskData[idx + 1] = 255;
        maskData[idx + 2] = 255;
        maskData[idx + 3] = pa;

        // Char border + monochrome incandescent seam (strictly masked to photo via source-atop)
        const charA = bands.char * 0.92;
        const glowA = Math.min(1, bands.seam * 0.92 + bands.core * 0.85);
        if (glowA > 0.02) {
          const seamBase = dark ? 232 : 24;
          const v = Math.round(seamBase + (255 - seamBase) * Math.min(1, bands.core * 1.25));
          fxData[idx] = v;
          fxData[idx + 1] = v;
          fxData[idx + 2] = v;
          fxData[idx + 3] = Math.round(glowA * 255);
        } else if (charA > 0.02) {
          const c = dark ? 14 : 10;
          fxData[idx] = c;
          fxData[idx + 1] = c;
          fxData[idx + 2] = c;
          fxData[idx + 3] = Math.round(charA * 255);
        } else {
          fxData[idx + 3] = 0;
        }
      }

      mCtx.putImageData(maskImg, 0, 0);
      fCtx.putImageData(fxImg, 0, 0);

      // Composite real photo + char/seam rim clipped to the photo's rounded corners + organic jagged cut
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

      // Draw rising monochrome flame tongues along active contour points into the pad margin
      if (progress < 0.94) {
        const energy = Math.sin(Math.min(1, progress) * Math.PI);
        for (let k = 0; k < flamePhase.length; k += 1) {
          const fp = flamePhase[k];
          const gx = Math.min(fieldW - 1, Math.max(0, Math.round(fp.u * (fieldW - 1))));
          // Find the lowest burning contour pixel in this column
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
          const x = pad + fp.u * rect.width + wave * 6;
          const y = pad + activeY * rect.height;
          const h = (12 + 22 * fp.tall * (0.55 + 0.45 * energy)) * (0.75 + 0.35 * Math.sin(timeSec * 12 + fp.phase));
          const r = 4.5 + 4.5 * fp.tall;

          const grad = ctx.createRadialGradient(x, y - h * 0.25, 0, x, y - h * 0.42, Math.max(r, h * 0.85));
          if (dark) {
            grad.addColorStop(0, `rgba(255,255,255,${0.86 * energy})`);
            grad.addColorStop(0.32, `rgba(218,222,230,${0.55 * energy})`);
            grad.addColorStop(1, 'rgba(140,145,156,0)');
          } else {
            grad.addColorStop(0, `rgba(255,255,255,${0.92 * energy})`);
            grad.addColorStop(0.28, `rgba(22,22,24,${0.72 * energy})`);
            grad.addColorStop(1, 'rgba(12,12,14,0)');
          }
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.ellipse(x, y - h * 0.34, r * 1.15, h * 0.66, wave * 0.22, 0, Math.PI * 2);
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

/* WebGL monochrome burn renderer with automatic 2D pixel / taint-safe fallback and strict context cleanup. */
function makeWebGLBurn(sourceCanvas, rect, pad, seed) {
  if (isCanvasTainted(sourceCanvas)) {
    return makeTaintedCanvasBurn(sourceCanvas, rect, pad, seed);
  }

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
  const cleanup = () => {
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
  };

  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  try {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
  } catch {
    cleanup();
    return makeTaintedCanvasBurn(sourceCanvas, rect, pad, seed);
  }

  const uTex = gl.getUniformLocation(prog, 'u_tex');
  const uP = gl.getUniformLocation(prog, 'u_p');
  const uT = gl.getUniformLocation(prog, 'u_t');
  const uSeed = gl.getUniformLocation(prog, 'u_seed');
  const uDark = gl.getUniformLocation(prog, 'u_dark');
  const uSize = gl.getUniformLocation(prog, 'u_size');
  const uPad = gl.getUniformLocation(prog, 'u_pad');
  const uScale = gl.getUniformLocation(prog, 'u_scale');

  gl.uniform1i(uTex, 0);
  gl.uniform1f(uSeed, seed);
  gl.uniform2f(uSize, rect.width, rect.height);
  gl.uniform1f(uPad, pad);
  gl.uniform1f(uScale, BURN_CFG.noiseScale);

  gl.viewport(0, 0, cv.width, cv.height);
  gl.clearColor(0, 0, 0, 0);

  return {
    el: cv,
    draw(progress, timeSec) {
      if (gl.isContextLost()) return;
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(uDark, isDarkTheme() ? 1.0 : 0.0);
      gl.uniform1f(uP, progress);
      gl.uniform1f(uT, timeSec);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    destroy: cleanup,
  };
}

/* Pure Canvas 2D monochrome pixel burn fallback if WebGL is disabled/unavailable. */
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
  if (!ctx) return makeTaintedCanvasBurn(sourceCanvas, rect, pad, seed);
  let baseData;
  try {
    ctx.drawImage(sourceCanvas, 0, 0, w, h);
    baseData = ctx.getImageData(0, 0, w, h);
  } catch {
    cv.remove();
    return makeTaintedCanvasBurn(sourceCanvas, rect, pad, seed);
  }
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
      const dark = isDarkTheme();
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
          const v = dark ? Math.round(170 + glow * 85) : Math.round(25 + glow * 225);
          dst[idx] = v;
          dst[idx + 1] = v;
          dst[idx + 2] = v;
          dst[idx + 3] = Math.round(Math.min(1, glow * 1.15) * a0 * fade * 255);
        } else if (d < 0.068) {
          const k = (d - 0.022) / 0.046;
          const charVal = dark ? 24 : 14;
          dst[idx] = Math.round(src[idx] * k + charVal * (1 - k));
          dst[idx + 1] = Math.round(src[idx + 1] * k + charVal * (1 - k));
          dst[idx + 2] = Math.round(src[idx + 2] * k + charVal * (1 - k));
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

  const maxSide = BURN_CFG.maxSide;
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
    paintNoteCard(ctx, cw, ch, scale, el, opts);
    painted = true;
  }

  if (!painted && el.classList.contains('ecard')) {
    paintEventCard(ctx, cw, ch, scale, el, cs);
    painted = true;
  }

  if (!painted && el.classList.contains('rd-card')) {
    paintTrashCard(ctx, cw, ch, scale, el);
    painted = true;
  }

  if (!painted && opts.previewCard) {
    paintPreviewCard(ctx, cw, ch, scale, opts);
    painted = true;
  }

  if (!painted) {
    const bg = cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' ? cs.backgroundColor : '#262626';
    const g = ctx.createLinearGradient(0, 0, cw, ch);
    g.addColorStop(0, bg);
    g.addColorStop(1, '#141414');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cw, ch);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath();
    ctx.arc(cw / 2, ch / 2, Math.min(cw, ch) * 0.14, 0, Math.PI * 2);
    ctx.fill();
  }

  return { canvas: cv, rect };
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

function paintTrashCard(ctx, cw, ch, scale, el) {
  const dark = isDarkTheme();
  ctx.fillStyle = dark ? '#161616' : '#ffffff';
  ctx.fillRect(0, 0, cw, ch);
  ctx.strokeStyle = dark ? '#2d2d2d' : '#dedede';
  ctx.lineWidth = Math.max(1, scale);
  roundRectPath(ctx, 0.5, 0.5, cw - 1, ch - 1, 14 * scale);
  ctx.stroke();

  const img = el.querySelector('img');
  const thumbW = Math.min(ch - 16 * scale, 72 * scale);
  const tx = 10 * scale;
  const ty = (ch - thumbW) / 2;
  ctx.save();
  roundRectPath(ctx, tx, ty, thumbW, thumbW, (el.classList.contains('rd-circle') ? thumbW / 2 : 10 * scale));
  ctx.clip();
  if (img && img.complete && img.naturalWidth > 0) {
    try {
      ctx.save();
      ctx.translate(tx, ty);
      drawCoverImage(ctx, img, thumbW, thumbW, img.naturalWidth, img.naturalHeight, 'cover');
      ctx.restore();
    } catch {
      ctx.fillStyle = dark ? '#2a2a2a' : '#e5e5e5';
      ctx.fillRect(tx, ty, thumbW, thumbW);
    }
  } else {
    ctx.fillStyle = dark ? '#2a2a2a' : '#e5e5e5';
    ctx.fillRect(tx, ty, thumbW, thumbW);
  }
  ctx.restore();

  const title = el.querySelector('strong')?.textContent?.trim() || 'Deleted item';
  const sub = el.querySelector('small')?.textContent?.trim() || '';
  const x = tx + thumbW + 12 * scale;
  const maxW = Math.max(40, cw - x - 16 * scale);
  ctx.fillStyle = dark ? '#f0f0f0' : '#141414';
  ctx.font = `700 ${Math.round(14 * scale)}px system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = 'top';
  wrapLines(ctx, title, maxW, 1).forEach((ln) => ctx.fillText(ln, x, ty + 6 * scale));
  if (sub) {
    ctx.fillStyle = dark ? '#a0a0a0' : '#666666';
    ctx.font = `500 ${Math.round(12 * scale)}px system-ui, -apple-system, sans-serif`;
    wrapLines(ctx, sub, maxW, 1).forEach((ln) => ctx.fillText(ln, x, ty + 28 * scale));
  }
}

function paintNoteCard(ctx, cw, ch, scale, el, opts) {
  const dark = isDarkTheme();
  ctx.fillStyle = dark ? '#141414' : '#ffffff';
  ctx.fillRect(0, 0, cw, ch);
  ctx.strokeStyle = dark ? '#2a2a2a' : '#e0e0e0';
  ctx.lineWidth = Math.max(1, scale);
  roundRectPath(ctx, 0.5, 0.5, cw - 1, ch - 1, 14 * scale);
  ctx.stroke();

  const pad = 14 * scale;
  const fg = dark ? '#f2f2f2' : '#111111';
  const muted = dark ? '#9a9a9a' : '#666666';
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
  const dark = isDarkTheme();
  ctx.fillStyle = cs.backgroundColor || (dark ? '#141414' : '#ffffff');
  ctx.fillRect(0, 0, cw, ch);
  const imgs = el.querySelectorAll('img');
  if (imgs.length && imgs[0].complete && imgs[0].naturalWidth > 0) {
    try {
      drawCoverImage(ctx, imgs[0], cw, ch * 0.62, imgs[0].naturalWidth, imgs[0].naturalHeight, 'cover');
    } catch { /* ignore */ }
  }
  const title = el.querySelector('.ecard-title')?.textContent || 'Event';
  ctx.fillStyle = dark ? '#f2f2f2' : '#111111';
  ctx.font = `700 ${Math.max(11, Math.round(14 * scale))}px -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.fillText(title.slice(0, 32), 14 * scale, ch * 0.78);
}

function paintPreviewCard(ctx, cw, ch, scale, opts) {
  const dark = isDarkTheme();
  const g = ctx.createLinearGradient(0, 0, cw, ch);
  if (dark) {
    g.addColorStop(0, '#1d1d1d');
    g.addColorStop(1, '#0e0e0e');
  } else {
    g.addColorStop(0, '#faf9f7');
    g.addColorStop(1, '#ebe9e4');
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, cw, ch);

  ctx.strokeStyle = dark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.14)';
  ctx.lineWidth = Math.max(1, scale);
  roundRectPath(ctx, 1, 1, cw - 2, ch - 2, 12 * scale);
  ctx.stroke();

  const m = 12 * scale;
  ctx.fillStyle = dark ? '#272727' : '#d9d5cc';
  roundRectPath(ctx, m, m, cw - m * 2, ch * 0.56, 8 * scale);
  ctx.fill();

  ctx.fillStyle = dark ? '#3a3a3a' : '#b8b2a6';
  ctx.beginPath();
  ctx.moveTo(m, m + ch * 0.56);
  ctx.lineTo(m + (cw - m * 2) * 0.35, m + ch * 0.24);
  ctx.lineTo(m + (cw - m * 2) * 0.62, m + ch * 0.42);
  ctx.lineTo(m + (cw - m * 2) * 0.82, m + ch * 0.28);
  ctx.lineTo(cw - m, m + ch * 0.56);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = dark ? '#f2f2f2' : '#111111';
  ctx.font = `700 ${Math.max(10, Math.round(13 * scale))}px -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.fillText(opts.title || 'Sample keepsake', m, ch * 0.78);
  ctx.fillStyle = dark ? '#9c9c9c' : '#666666';
  ctx.font = `500 ${Math.max(9, Math.round(11 * scale))}px -apple-system, BlinkMacSystemFont, sans-serif`;
  ctx.fillText(opts.subtitle || 'Monochrome burn on delete', m, ch * 0.89);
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
    }

    const elapsed = (ts - job.startAt) / 1000;
    const rawP = Math.min(1, elapsed / BURN_CFG.burnDuration);

    try {
      job.renderer.draw(rawP, ts / 1000);
    } catch (err) {
      console.warn('[burn] draw failed:', err);
      job.renderer.destroy();
      engine.jobs.splice(i, 1);
      job.onDone?.();
      continue;
    }

    if (rawP < 0.86) emitFront(job, rawP, dt);
    burnEnergy = Math.max(burnEnergy, Math.sin(rawP * Math.PI));

    if (rawP >= 1) {
      job.renderer.destroy();
      engine.jobs.splice(i, 1);
      job.onDone?.();
    }
  }

  stepParticles(dt, ts);

  if (engine.firelight) {
    engine.firelight.style.opacity = burnEnergy > 0.01 ? String((0.72 * burnEnergy).toFixed(3)) : '0';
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

function scheduleJob(snap, delayMs, onDone) {
  ensureGlobalLayers();
  const seed = Math.random() * 14;
  const renderer = makeWebGLBurn(snap.canvas, snap.rect, BURN_CFG.pad, seed);

  const area = snap.rect.width * snap.rect.height;
  const samples = area > 90000 ? 32 : area > 25000 ? 22 : 14;

  engine.jobs.push({
    rect: snap.rect,
    seed,
    samples,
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

/* Trigger monochrome burn immediately on deleted photo/video elements (call BEFORE React removes DOM nodes). */
export function destroyPhotosEffect(ids, opts = {}) {
  try {
    if (typeof window === 'undefined' || !Array.isArray(ids) || !ids.length) return;
    const bin = findBin();
    if (reduced()) {
      bumpBin(bin);
      opts.onDone?.();
      return;
    }

    const jobs = [];
    for (const id of ids) {
      if (jobs.length >= BURN_CFG.maxConcurrent) break;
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
      scheduleJob(snap, idx * BURN_CFG.staggerMs, () => {
        remaining -= 1;
        if (remaining === 0) {
          bumpBin(bin);
          opts.onDone?.();
        }
      });
    });
  } catch (err) {
    /* animation must never block a delete */
    console.warn('[burn] photo effect failed:', err);
    opts.onDone?.();
  }
}

/* Trigger monochrome burn immediately on any single DOM element (Note card, Event card, or Settings preview). */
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

    const snap = captureSnapshot(el, opts);
    if (!snap) {
      if (bin) bumpBin(bin);
      opts.onDone?.();
      return;
    }

    scheduleJob(snap, 0, () => {
      if (bin) bumpBin(bin);
      opts.onDone?.();
    });
  } catch (err) {
    console.warn('[burn] element effect failed:', err);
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
  } catch (err) {
    console.warn('[burn] album effect failed:', err);
  }
}
