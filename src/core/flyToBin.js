'use client';
/* Delete animation: each deleted photo / video pops out of its tile, folds along its centre crease into the Nest bird,
   and the bird flies along an arc into the "Recently deleted" bin. Pure Web Animations API, no libraries.
   Everything is measured and cloned synchronously, so call flyPhotosToBin(ids) BEFORE the photos leave the DOM. */

const MAX_BIRDS = 8;      // a 300-photo delete still only launches 8 birds, so the page never lags
const STAGGER = 70;       // ms between launches
const FLIGHT = 800;       // ms the bird needs to reach the bin
const MAX_SIDE = 240;     // a huge source (the lightbox image) is shrunk to this before it folds
const BIRD_TILT = -28;    // /nest-icon.svg faces up-right (CSS degrees, y down)

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const visible = (r) => r.width > 8 && r.height > 8 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
const cssId = (id) => (window.CSS && CSS.escape ? CSS.escape(String(id)) : String(id).replace(/["\\]/g, '\\$&'));

function bezierY(x) { // same ease as the flight curve, so the dotted trail stays under the bird
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let t = x;
  for (let i = 0; i < 6; i++) {
    const u = 1 - t;
    const bx = 3 * u * u * t * 0.2 + 3 * u * t * t * 0.35 + t * t * t;
    const dbx = 3 * u * u * 0.2 + 6 * u * t * 0.15 + 3 * t * t * 0.65;
    if (Math.abs(dbx) < 1e-6) break;
    t = Math.max(0, Math.min(1, t - (bx - x) / dbx));
  }
  const u = 1 - t;
  return 3 * u * u * t * 0.65 + 3 * u * t * t + t * t * t;
}

function findBin() { // the sidebar bin on desktop, the account button (its menu holds "Recently deleted") on phones
  for (const el of document.querySelectorAll('[data-bin-target]')) {
    const r = el.getBoundingClientRect();
    if (visible(r)) return el;
  }
  return null;
}

function findSource(id) { // the biggest visible element showing this photo (the lightbox image beats the tile behind it)
  let best = null, area = 0;
  for (const el of document.querySelectorAll(`[data-photo-id="${cssId(id)}"]`)) {
    const r = el.getBoundingClientRect();
    if (!visible(r)) continue;
    if (r.width * r.height > area) { best = el; area = r.width * r.height; }
  }
  return best;
}

function makeFace(el) { // a plain div that looks like the source, so the tile's own CSS cannot interfere
  const face = document.createElement('div');
  face.className = 'flyer-face';
  const cs = getComputedStyle(el);
  const src = el.tagName === 'IMG' ? el.currentSrc || el.src : '';
  if (src) face.style.backgroundImage = `url("${src}")`;
  else { face.style.backgroundImage = cs.backgroundImage; face.style.backgroundColor = cs.backgroundColor; }
  return face;
}

function bump(bin) {
  bin.animate(
    [{ transform: 'scale(1)' }, { transform: 'scale(1.3,.8)' }, { transform: 'scale(.9,1.12)' }, { transform: 'scale(1)' }],
    { duration: 380, easing: 'ease-out' }
  );
}

function launch(job, bin, delay) {
  const { rect: a, face: faceSrc } = job;
  const b = bin.getBoundingClientRect();
  const k = Math.min(1, MAX_SIDE / Math.max(a.width, a.height));
  const w = a.width * k, h = a.height * k;
  const sx = a.left + a.width / 2, sy = a.top + a.height / 2;
  const ex = b.left + b.width / 2, ey = b.top + b.height / 2;
  const x = ex - sx, y = ey - sy;
  const arc = Math.max(90, Math.min(190, Math.hypot(x, y) * 0.28));
  const cx = (sx + ex) / 2, cy = (sy + ey) / 2 - 2 * arc;
  const angle0 = (Math.atan2(y - 4 * arc, x) * 180) / Math.PI;
  const pop = 140, fold = 280, flightStart = pop + fold, reveal = 200;

  const flyer = document.createElement('div');
  flyer.className = 'flyer';
  flyer.setAttribute('aria-hidden', 'true');
  Object.assign(flyer.style, { left: sx - w / 2 + 'px', top: sy - h / 2 + 'px', width: w + 'px', height: h + 'px' });
  const shadow = document.createElement('div'); shadow.className = 'flyer-shadow';
  const paper = document.createElement('div'); paper.className = 'flyer-paper';
  const left = document.createElement('div'); left.className = 'flyer-half left';
  const right = document.createElement('div'); right.className = 'flyer-half right';
  left.append(faceSrc.cloneNode(true)); right.append(faceSrc.cloneNode(true));
  const crease = document.createElement('div'); crease.className = 'flyer-crease';
  paper.append(left, right, crease);
  const plane = document.createElement('div'); plane.className = 'flyer-plane';
  const bird = document.createElement('i'); bird.className = 'flyer-bird';
  plane.append(bird);
  flyer.append(shadow, paper, plane);
  flyer.style.visibility = 'hidden';
  document.body.append(flyer);

  const trailSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  trailSvg.setAttribute('class', 'flyer-trail'); trailSvg.setAttribute('aria-hidden', 'true');
  const trailPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  trailSvg.append(trailPath); document.body.append(trailSvg);

  let raf = 0, done = false, flight = null;
  const anims = [];
  const cleanup = () => {
    done = true; cancelAnimationFrame(raf);
    flyer.remove(); trailSvg.remove();
    window.removeEventListener('resize', abort);
  };
  const abort = () => { if (done) return; cleanup(); bump(bin); anims.forEach((an) => an.cancel()); };
  window.addEventListener('resize', abort);

  const run = () => {
    if (done) return;
    flyer.style.visibility = 'visible';
    anims.push(paper.animate(
      [{ transform: 'translateY(0) scale(1) rotate(0deg)' },
       { transform: 'translateY(-4%) scale(1.045) rotate(-.8deg)', offset: 0.7 },
       { transform: 'translateY(-3.6%) scale(1.04) rotate(-.7deg)' }],
      { duration: pop + 40, easing: 'cubic-bezier(.2,.75,.3,1)', fill: 'forwards' }));
    const foldEase = 'cubic-bezier(.6,.04,.25,1)';
    const lf = left.animate(
      [{ transform: 'rotateY(0deg)', opacity: 1 }, { transform: 'rotateY(-64deg)', opacity: 1, offset: 0.78 }, { transform: 'rotateY(-82deg)', opacity: 0 }],
      { duration: fold, delay: pop, easing: foldEase, fill: 'forwards' });
    const rf = right.animate(
      [{ transform: 'rotateY(0deg)', opacity: 1 }, { transform: 'rotateY(64deg)', opacity: 1, offset: 0.78 }, { transform: 'rotateY(82deg)', opacity: 0 }],
      { duration: fold, delay: pop, easing: foldEase, fill: 'forwards' });
    anims.push(lf, rf);
    Promise.all([lf.finished, rf.finished]).then(() => { paper.style.display = 'none'; }).catch(() => {});
    anims.push(crease.animate(
      [{ opacity: 0, transform: 'scaleY(.15)' }, { opacity: 0.85, transform: 'scaleY(1)', offset: 0.55 }, { opacity: 0, transform: 'scaleY(1)' }],
      { duration: fold, delay: pop, easing: 'ease-in-out' }));
    anims.push(shadow.animate(
      [{ opacity: 0, transform: 'scale(.65)' }, { opacity: 0.48, transform: 'scale(1)', offset: 0.3 }, { opacity: 0.28, transform: 'scale(.9)', offset: 0.7 }, { opacity: 0, transform: 'scale(.5)' }],
      { duration: pop + fold, easing: 'ease-out', fill: 'forwards' }));
    // the bird unfolds from the crease and turns toward the bin; it keeps flapping all the way
    const rot = angle0 - BIRD_TILT;
    anims.push(plane.animate(
      [{ opacity: 0, transform: 'rotate(0deg) scale(.04,.65)' },
       { opacity: 1, transform: `rotate(${rot + 3}deg) scale(1.06,.98)`, offset: 0.55 },
       { opacity: 1, transform: `rotate(${rot - 1}deg) scale(.97,1.02)`, offset: 0.8 },
       { opacity: 1, transform: `rotate(${rot}deg) scale(1)` }],
      { duration: reveal, delay: flightStart - 120, easing: 'cubic-bezier(.2,.8,.25,1)', fill: 'forwards' }));
    anims.push(bird.animate(
      [{ transform: 'scaleY(1)' }, { transform: 'scaleY(.7)' }],
      { duration: 120, delay: flightStart - 120, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' }));

    const frames = Array.from({ length: 46 }, (_, i) => {
      const t = i / 45;
      const ang = (Math.atan2(y - 4 * arc * (1 - 2 * t), x) * 180) / Math.PI;
      return {
        transform: `translate(${x * t}px,${y * t - 4 * arc * t * (1 - t)}px) scale(${1 - 0.84 * t}) rotate(${ang - angle0}deg)`,
        opacity: t > 0.94 ? 1 - (t - 0.94) / 0.06 : 1,
      };
    });
    flight = flyer.animate(frames, { duration: FLIGHT, delay: flightStart, easing: 'cubic-bezier(.2,.65,.35,1)', fill: 'forwards' });
    anims.push(flight);

    const draw = () => {
      if (done) return;
      const local = Math.max(0, Math.min(FLIGHT, (flight.currentTime || 0) - flightStart));
      const p = local / FLIGHT, q = Math.max(0, Math.min(1, bezierY(p))), u = 1 - q;
      const px = u * u * sx + 2 * u * q * cx + q * q * ex, py = u * u * sy + 2 * u * q * cy + q * q * ey;
      trailPath.setAttribute('d', `M${sx} ${sy}Q${sx + q * (cx - sx)} ${sy + q * (cy - sy)} ${px} ${py}`);
      trailSvg.style.opacity = String(Math.min(1, p * 12));
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    flight.finished.then(() => {
      cleanup();
      bump(bin);
    }).catch(() => cleanup());
  };
  setTimeout(run, delay);
}

export function flyPhotosToBin(ids) {
  try {
    if (typeof window === 'undefined' || !Array.isArray(ids) || !ids.length) return;
    const bin = findBin();
    if (!bin) return;
    if (reduced()) { bump(bin); return; }
    const jobs = [];
    for (const id of ids) {
      if (jobs.length >= MAX_BIRDS) break;
      const el = findSource(id);
      if (!el) continue;
      jobs.push({ rect: el.getBoundingClientRect(), face: makeFace(el) }); // measured + cloned now, before the tile disappears
    }
    jobs.forEach((job, i) => launch(job, bin, i * STAGGER));
  } catch (e) { /* the animation must never block a delete */ }
}
