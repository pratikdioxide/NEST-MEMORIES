'use client';
import { useEffect, useRef, useState } from 'react';
import Icon from '../../components/Icon';
import GuestUploadDialog from '../../components/GuestUploadDialog';
import { USERS } from '../../core/users';

/* Secret sign-in: the page shows only the word NEST.
   Tap N three times → Pratik (bird flies right). Tap T three times → Ashish (bird flies left). The bird bursts out of the letter and flies away,
   then a thin cut runs down the middle of the big word, the two halves slowly part, and the person's name shows in the gap above the password field.
   Secret upload (no login): tap E three times → upload window for Pratik's lobby, tap S three times → upload window for Ashish's lobby. */
const WORD = ['N', 'E', 'S', 'T'];
const WHO = { N: 'pratik', T: 'ashish' };
const UPLOAD = { E: 'pratik', S: 'ashish' };
const DIR = { N: 1, T: -1 }; // N: bird flies off to the right, T: off to the left
const TAPS = 3;
const NATIVE_HEADING = -28; // the bird in /nest-icon.svg faces up-right (degrees, CSS y-down)

const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);

const CUT = 0.52; // where the cut runs through the word, as a fraction of its height (same value as --cut in the CSS)
const SEG = { A: 0.3, B: 0.74 }; // flight time split: hop + swoop (0 to A), the horizontal pass over the word (A to B), then away (B to 1)
const bez = (p0, p1, p2, p3, t) => { const u = 1 - t; return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3; };

/* Builds the flight: the bird hops out of its letter, swoops down to the near end of the word, flies straight along the cut line
   to the far end (the cut follows it), then climbs away off the screen. `word` is the word's box. */
function planFlight(x0, y0, W, H, size, dir, word) {
  const yMid = word.top + word.height * CUT;
  const xs = dir > 0 ? word.left : word.right;   // where the pass starts
  const xe = dir > 0 ? word.right : word.left;   // where it ends
  const xo = dir > 0 ? W + size * 1.6 : -size * 1.6;
  const yo = -size * 1.6;
  const N = 160;
  const raw = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    let x, y;
    if (t <= SEG.A) {            // hop up out of the letter, then swoop in level with the cut line
      const u = easeOut(t / SEG.A) * 0.2 + (t / SEG.A) * 0.8;
      x = bez(x0, x0 - dir * size * 0.5, xs - dir * H * 0.28, xs, u);
      y = bez(y0, y0 - H * 0.3, yMid - H * 0.02, yMid, u);
    } else if (t <= SEG.B) {     // the pass: straight and level, at an even speed
      const u = (t - SEG.A) / (SEG.B - SEG.A);
      x = lerp(xs, xe, u);
      y = yMid + Math.sin(u * Math.PI * 3) * 3;
    } else {                     // climb away
      const u = (t - SEG.B) / (1 - SEG.B);
      const e = u * u;
      x = lerp(xe, xo, e);
      y = lerp(yMid, yo, e) - Math.sin(u * Math.PI) * H * 0.05;
    }
    raw.push({ t, x, y });
  }
  // heading from neighbouring points, unwrapped so it never spins backwards, then smoothed
  const ang = [];
  let prev = 0;
  for (let i = 0; i <= N; i++) {
    const a = raw[Math.min(N, i + 1)];
    const b = raw[Math.max(0, i - 1)];
    let deg = (Math.atan2(a.y - b.y, dir * (a.x - b.x)) * 180) / Math.PI; // measured as if flying right; the bird is mirrored for left
    if (i > 0) { while (deg - prev > 180) deg -= 360; while (deg - prev < -180) deg += 360; }
    ang.push(deg); prev = deg;
  }
  const sm = ang.map((_, i) => {
    let s = 0, c = 0;
    for (let k = -5; k <= 5; k++) { const j = i + k; if (j >= 0 && j <= N) { s += ang[j]; c++; } }
    return s / c;
  });
  return raw.map((pt, i) => {
    const t = pt.t;
    const scale = t < 0.2 ? lerp(0.3, 1.1, easeOut(t / 0.2)) : lerp(1.1, 0.7, (t - 0.2) / 0.8);
    const opacity = t < 0.05 ? t / 0.05 : t > 0.93 ? Math.max(0, (1 - t) / 0.07) : 1;
    return { ...pt, rot: sm[i] - NATIVE_HEADING, scale, opacity };
  });
}

function fly(layer, origin, dir, word) {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const size = Math.max(70, Math.min(170, origin.width * 1.05));
  const x0 = origin.left + origin.width / 2;
  const y0 = origin.top + origin.height / 2;
  const DUR = 3000;
  const pts = planFlight(x0, y0, W, H, size, dir, word);

  // ripple where the letter lets go of the bird
  const ring = document.createElement('span');
  ring.className = 'fly-ring';
  ring.style.cssText = `left:${x0}px;top:${y0}px;width:${size}px;height:${size}px`;
  layer.appendChild(ring);
  ring.animate([{ transform: 'translate(-50%,-50%) scale(0.3)', opacity: 0.55 }, { transform: 'translate(-50%,-50%) scale(2.4)', opacity: 0 }], { duration: 900, easing: 'cubic-bezier(.2,.7,.2,1)' }).onfinish = () => ring.remove();

  // the bird: outer = path, inner = wing beat
  const bird = document.createElement('span');
  bird.className = 'fly-bird';
  bird.style.cssText = `width:${size}px;height:${size}px`;
  const flap = document.createElement('span');
  flap.className = 'fly-flap';
  bird.appendChild(flap);
  layer.appendChild(bird);

  bird.animate(
    pts.map((p) => ({ offset: p.t, opacity: p.opacity, transform: `translate(${p.x - size / 2}px, ${p.y - size / 2}px) scale(${dir}, 1) rotate(${p.rot}deg) scale(${p.scale})` })),
    { duration: DUR, easing: 'linear', fill: 'forwards' }
  ).onfinish = () => bird.remove();

  // wing beat: fast flapping while taking off and looping, easing into a glide
  const fk = [];
  let phase = 0;
  const M = 220;
  for (let i = 0; i <= M; i++) {
    const t = i / M;
    const hz = t < 0.45 ? lerp(8, 6, t / 0.45) : lerp(6, 1.4, Math.min(1, (t - 0.45) / 0.4));
    phase += (hz * (DUR / 1000) * Math.PI * 2) / M;
    const depth = t < 0.6 ? 0.5 : lerp(0.5, 0.12, Math.min(1, (t - 0.6) / 0.3));
    const s = 1 - depth * Math.abs(Math.sin(phase));
    fk.push({ offset: t, transform: `rotate(45deg) scaleX(${s.toFixed(3)}) rotate(-45deg) translateY(${(Math.sin(phase) * -2).toFixed(2)}%)` });
  }
  flap.animate(fk, { duration: DUR, easing: 'linear', fill: 'forwards' });

  // a few feathers drift off along the way
  for (let k = 0; k < 12; k++) {
    const t = 0.06 + k * 0.05;
    const pt = pts[Math.min(pts.length - 1, Math.round(t * (pts.length - 1)))];
    setTimeout(() => {
      const f = document.createElement('span');
      f.className = 'fly-feather';
      const dx = (Math.random() - 0.5) * 70;
      const dy = 50 + Math.random() * 80;
      const r0 = Math.random() * 360;
      f.style.cssText = `left:${pt.x}px;top:${pt.y}px`;
      layer.appendChild(f);
      f.animate(
        [{ transform: `translate(-50%,-50%) rotate(${r0}deg) scale(${0.7 + Math.random() * 0.6})`, opacity: 0.6 },
         { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${r0 + (Math.random() - 0.5) * 220}deg) scale(0.8)`, opacity: 0 }],
        { duration: 1500 + Math.random() * 700, easing: 'cubic-bezier(.3,.6,.4,1)' }
      ).onfinish = () => f.remove();
    }, t * DUR);
  }
  return DUR;
}

export default function LoginPage() {
  const [user, setUser] = useState(null);       // null until N×3 or T×3
  const [panel, setPanel] = useState(false);    // password field visible
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [shake, setShake] = useState(0);
  const [away, setAway] = useState(-1);         // index of the letter the bird flew out of
  const [cut, setCut] = useState(false);         // the thin cut runs down the middle of the word
  const [split, setSplit] = useState(false);     // the two halves of the word have parted
  const [name, setName] = useState('');          // the name shown in the gap (kept while the gap closes again)
  const [fromRight, setFromRight] = useState(false); // the cut runs right to left (bird from T)
  const [uploadFor, setUploadFor] = useState(null); // 'pratik' | 'ashish' while the secret upload window is open

  const layer = useRef(null);
  const wordRef = useRef(null);
  const panelRef = useRef(null);
  const letterEls = useRef([]);   // top half of each letter
  const letterEls2 = useRef([]);  // bottom half of each letter
  const clicks = useRef({ letter: '', n: 0, t: 0 });
  const timers = useRef([]);
  const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.current.push(id); };
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const tap = (i) => {
    const letter = WORD[i];
    const el = letterEls.current[i];
    if (user || uploadFor) return;
    for (const e of [el, letterEls2.current[i]]) {
      e?.animate(
        [{ transform: 'none' }, { transform: 'translateY(4px) scale(1.04, 0.95)', offset: 0.3 }, { transform: 'translateY(-6px) scale(0.98, 1.04)', offset: 0.65 }, { transform: 'none' }],
        { duration: 340, easing: 'cubic-bezier(.3,.7,.3,1)' }
      );
    }
    const c = clicks.current;
    const now = Date.now();
    if (c.letter === letter && now - c.t < 1800) c.n += 1; else { c.letter = letter; c.n = 1; }
    c.t = now;
    if (c.n < TAPS) return;
    c.n = 0;
    if (UPLOAD[letter]) { setUploadFor(UPLOAD[letter]); return; } // E x3 / S x3: the secret uploader
    const who = WHO[letter];
    if (!who) return;
    setUser(who);
    setName(USERS[who].name);
    setError('');
    setPassword('');
    setAway(i);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !layer.current || !el) { setSplit(true); setPanel(true); setAway(-1); return; }
    const dir = DIR[letter] || 1;
    setFromRight(dir < 0);
    const word = wordRef.current.getBoundingClientRect();
    const dur = fly(layer.current, el.getBoundingClientRect(), dir, word);
    const pass0 = dur * SEG.A, pass1 = dur * SEG.B;
    later(() => setCut(true), pass0);                 // the bird reaches the word: the cut line follows it across
    later(() => setSplit(true), pass1);               // the bird has crossed the whole word: top and bottom halves slowly part
    later(() => setPanel(true), pass1 + 1500);        // then the password field
    later(() => setAway(-1), Math.min(dur, 2600));
  };

  const reset = () => {
    if (busy) return;
    setPanel(false); setSplit(false); setCut(false); setPassword(''); setError(''); setShow(false); setAway(-1);
    clicks.current = { letter: '', n: 0, t: 0 };
    later(() => { setUser(null); setName(''); }, 1400); // the gap closes first, then the name goes
  };

  // Esc, or a click outside the password box (while it is empty), goes back to the plain word
  useEffect(() => {
    if (!panel) return;
    const onKey = (e) => { if (e.key === 'Escape') reset(); };
    const onDown = (e) => { if (!password && panelRef.current && !panelRef.current.contains(e.target)) reset(); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onDown); };
  });

  const submit = async (e) => {
    e.preventDefault();
    if (busy || !password || !user) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user, password }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || 'Could not sign in. Try again.'); setShake((s) => s + 1); setBusy(false); return; }
      const next = new URLSearchParams(window.location.search).get('next');
      window.location.assign(next && next.startsWith('/') && !next.startsWith('//') ? next : '/');
    } catch (err) {
      setError('No connection. Try again.');
      setShake((s) => s + 1);
      setBusy(false);
    }
  };

  return (
    <div className="lg">
      <div className="lg-pattern" aria-hidden="true" />
      <div className="lg-fly" ref={layer} aria-hidden="true" />

      <h1 className="sr-only">Nest</h1>
      <div className="lg-stage">
        <div className={`lg-word ${cut ? 'cut' : ''} ${split ? 'split' : ''} ${fromRight ? 'from-right' : ''}`} ref={wordRef} aria-hidden="true">
          {['top', 'bot'].map((part) => (
            <span key={part} className={`lg-layer lg-${part}`}>
              {WORD.map((ch, i) => (
                <button key={ch} type="button" tabIndex={-1} className={`lg-letter ${away === i ? 'gone' : ''}`} style={{ '--i': i }}
                  ref={(el) => { (part === 'top' ? letterEls : letterEls2).current[i] = el; }} onClick={() => tap(i)}>{ch}</button>
              ))}
            </span>
          ))}
          <span className="lg-cut" />
          {name && <span className="lg-name">{name}</span>}
        </div>

        {panel && user && (
          <form className="lg-panel" ref={panelRef} onSubmit={submit} noValidate>
            <input className="sr-only" type="text" name="username" value={user} readOnly autoComplete="username" tabIndex={-1} aria-hidden="true" />
            <div className={`lg-field ${shake ? 'shake' : ''}`} key={shake}>
              <input type={show ? 'text' : 'password'} value={password} onChange={(e) => { setPassword(e.target.value); setError(''); }}
                placeholder="Password" aria-label={`Password for ${USERS[user].name}`} autoComplete="current-password" autoFocus
                aria-invalid={Boolean(error)} aria-describedby={error ? 'lg-err' : undefined} />
              <button type="button" className="lg-eye" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
                <Icon name={show ? 'eyeoff' : 'eye'} size={18} />
              </button>
              <button type="submit" className="lg-go" disabled={busy || !password} aria-label="Sign in">
                {busy ? <span className="lg-spin" /> : <Icon name="arrow" size={19} strokeWidth={2.4} />}
              </button>
            </div>
            <p className="lg-err" id="lg-err" role="alert">{error}</p>
          </form>
        )}
      </div>

      {uploadFor && <GuestUploadDialog who={uploadFor} onClose={() => { setUploadFor(null); clicks.current = { letter: '', n: 0, t: 0 }; }} />}
    </div>
  );
}