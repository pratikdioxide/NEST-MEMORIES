'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';

/* Photo editor for phones and computers: rotate (90° steps and a fine slider), crop (aspect shapes) and zoom (pinch, wheel or slider).
   `source` is a File / Blob, or a URL on this site. Save hands back a new File (the edited picture at its full resolution). */

const ASPECTS = [
  { id: 'orig', label: 'Original', r: 0 },
  { id: '1:1', label: 'Square', r: 1 },
  { id: '4:3', label: '4:3', r: 4 / 3 },
  { id: '3:4', label: '3:4', r: 3 / 4 },
  { id: '16:9', label: '16:9', r: 16 / 9 },
  { id: '9:16', label: '9:16', r: 9 / 16 },
];
const MAX_OUT = 4096; // longest side of the saved picture
const MAX_PREVIEW = 1800; // the working copy used while you drag
const PAD = 14;
const rad = (d) => (d * Math.PI) / 180;

export default function ImageEditor({ source, name = 'photo.jpg', onSave, onCancel }) {
  const [img, setImg] = useState(null); // { el, w, h }
  const [error, setError] = useState('');
  const [rot90, setRot90] = useState(0);
  const [fine, setFine] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [aspect, setAspect] = useState('orig');
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [saving, setSaving] = useState(false);
  const root = useRef(null);
  const stage = useRef(null);
  const cv = useRef(null);
  const work = useRef(null); // downscaled copy for smooth dragging
  const mime = useRef('image/jpeg');
  const pointers = useRef(new Map());
  const gesture = useRef(null);

  /* load the picture */
  useEffect(() => {
    let dead = false;
    let url = '';
    (async () => {
      try {
        let blob = source;
        if (typeof source === 'string') {
          const r = await fetch(source, { credentials: 'same-origin' });
          if (!r.ok) throw new Error('load');
          blob = await r.blob();
        }
        mime.current = blob.type === 'image/png' ? 'image/png' : 'image/jpeg';
        url = URL.createObjectURL(blob);
        const el = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
        if (dead) return;
        const w = el.naturalWidth, h = el.naturalHeight;
        const k = Math.min(1, MAX_PREVIEW / Math.max(w, h));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
        c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
        work.current = c;
        setImg({ el, w, h });
      } catch (e) { if (!dead) setError('This picture can’t be opened for editing.'); }
    })();
    return () => { dead = true; if (url) URL.revokeObjectURL(url); };
  }, [source]);

  /* keep the stage size */
  useEffect(() => {
    const el = stage.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    root.current?.focus();
    return () => { document.body.style.overflow = prev; };
  }, []);
  const onKeyDown = (e) => { e.nativeEvent.stopPropagation(); if (e.key === 'Escape' && !saving) onCancel(); }; // keys belong to the editor, not the viewer behind it

  const theta = rad(rot90 * 90 + fine);

  /* the crop frame (centred in the stage) */
  const frame = useMemo(() => {
    if (!img || !box.w || !box.h) return null;
    const mw = Math.max(40, box.w - PAD * 2), mh = Math.max(40, box.h - PAD * 2);
    const odd = rot90 % 2 !== 0;
    const a = aspect === 'orig' ? (odd ? img.h / img.w : img.w / img.h) : ASPECTS.find((x) => x.id === aspect).r;
    let cw = mw, ch = mw / a;
    if (ch > mh) { ch = mh; cw = mh * a; }
    return { cw, ch };
  }, [img, box, rot90, aspect]);

  /* smallest scale at which the image still covers the whole frame */
  const minScale = useMemo(() => {
    if (!img || !frame) return 1;
    const c = Math.cos(theta), s = Math.sin(theta);
    let m = 0;
    for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const x = (sx * frame.cw) / 2, y = (sy * frame.ch) / 2;
      const vx = x * c + y * s, vy = -x * s + y * c;
      m = Math.max(m, (2 * Math.abs(vx)) / img.w, (2 * Math.abs(vy)) / img.h);
    }
    return m || 1;
  }, [img, frame, theta]);

  const scale = minScale * zoom;

  /* keep the image covering the frame */
  const clampPan = useCallback((p, s, th, fr) => {
    if (!img || !fr) return p;
    const c = Math.cos(th), sn = Math.sin(th);
    let x = p.x, y = p.y;
    for (let it = 0; it < 8; it++) {
      let moved = false;
      for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const dx = (sx * fr.cw) / 2 - x, dy = (sy * fr.ch) / 2 - y;
        const vx = dx * c + dy * sn, vy = -dx * sn + dy * c;
        const ex = Math.abs(vx) - (img.w * s) / 2, ey = Math.abs(vy) - (img.h * s) / 2;
        if (ex > 0.01) { x += Math.sign(vx) * ex * c; y += Math.sign(vx) * ex * sn; moved = true; }
        if (ey > 0.01) { x += Math.sign(vy) * ey * -sn; y += Math.sign(vy) * ey * c; moved = true; }
      }
      if (!moved) break;
    }
    return { x, y };
  }, [img]);

  useEffect(() => { setPan((p) => { const n = clampPan(p, scale, theta, frame); return n.x === p.x && n.y === p.y ? p : n; }); }, [scale, theta, frame, clampPan]);

  /* draw */
  useEffect(() => {
    const c = cv.current;
    if (!c || !img || !frame || !work.current) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(box.w * dpr); c.height = Math.round(box.h * dpr);
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, box.w, box.h);
    const cx = box.w / 2, cy = box.h / 2;
    const k = img.w / work.current.width;
    g.save();
    g.translate(cx + pan.x, cy + pan.y);
    g.rotate(theta);
    g.scale(scale * k, scale * k);
    g.imageSmoothingQuality = 'high';
    g.drawImage(work.current, -work.current.width / 2, -work.current.height / 2);
    g.restore();
    const fx = cx - frame.cw / 2, fy = cy - frame.ch / 2;
    const cs = root.current ? getComputedStyle(root.current) : null;
    g.save();
    g.globalAlpha = 0.72;
    g.fillStyle = (cs && cs.getPropertyValue('--surface-2').trim()) || '#f0f0f0';
    g.beginPath();
    g.rect(0, 0, box.w, box.h);
    g.rect(fx, fy, frame.cw, frame.ch);
    g.fill('evenodd');
    g.restore();
    g.save();
    g.shadowColor = 'rgba(0,0,0,.45)'; g.shadowBlur = 4;
    g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = 1;
    g.beginPath();
    for (let i = 1; i < 3; i++) {
      g.moveTo(fx + (frame.cw * i) / 3, fy); g.lineTo(fx + (frame.cw * i) / 3, fy + frame.ch);
      g.moveTo(fx, fy + (frame.ch * i) / 3); g.lineTo(fx + frame.cw, fy + (frame.ch * i) / 3);
    }
    g.stroke();
    g.strokeStyle = '#fff'; g.lineWidth = 2;
    g.strokeRect(fx, fy, frame.cw, frame.ch);
    g.lineWidth = 4; g.lineCap = 'round';
    const L = Math.min(22, frame.cw / 4, frame.ch / 4);
    g.beginPath();
    for (const [px, py, dx, dy] of [[fx, fy, 1, 1], [fx + frame.cw, fy, -1, 1], [fx, fy + frame.ch, 1, -1], [fx + frame.cw, fy + frame.ch, -1, -1]]) {
      g.moveTo(px + dx * L, py); g.lineTo(px, py); g.lineTo(px, py + dy * L);
    }
    g.stroke();
    g.restore();
  }, [img, frame, box, pan, scale, theta]);

  /* drag to move, pinch / wheel to zoom */
  const setZoomClamped = (z) => setZoom(Math.min(4, Math.max(1, z)));
  const dist = () => { const [a, b] = [...pointers.current.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const onDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    gesture.current = pointers.current.size === 2 ? { d: dist(), z: zoom } : { x: e.clientX, y: e.clientY, p: pan };
  };
  const onMove = (e) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const gs = gesture.current;
    if (!gs) return;
    if (pointers.current.size >= 2 && gs.d) setZoomClamped(gs.z * (dist() / gs.d));
    else if (gs.p) setPan(clampPan({ x: gs.p.x + e.clientX - gs.x, y: gs.p.y + e.clientY - gs.y }, scale, theta, frame));
  };
  const onUp = (e) => {
    pointers.current.delete(e.pointerId);
    const rest = [...pointers.current.values()][0];
    gesture.current = rest ? { x: rest.x, y: rest.y, p: pan } : null;
  };
  const wheelRef = useRef(null);
  wheelRef.current = (e) => { e.preventDefault(); setZoomClamped(zoom * Math.exp(-e.deltaY * 0.0015)); };
  useEffect(() => {
    const c = cv.current;
    if (!c) return undefined;
    const h = (e) => wheelRef.current(e);
    c.addEventListener('wheel', h, { passive: false });
    return () => c.removeEventListener('wheel', h);
  }, []);

  const turn = (d) => { setRot90((r) => (r + d + 4) % 4); setPan({ x: 0, y: 0 }); };
  const reset = () => { setRot90(0); setFine(0); setZoom(1); setPan({ x: 0, y: 0 }); setAspect('orig'); };
  const dirty = rot90 !== 0 || fine !== 0 || zoom > 1.001 || aspect !== 'orig' || Math.abs(pan.x) + Math.abs(pan.y) > 0.5;

  const save = async () => {
    if (!img || !frame || saving || !dirty) return;
    setSaving(true);
    try {
      let k = 1 / scale; // one source pixel = one saved pixel
      const longest = Math.max(frame.cw, frame.ch) * k;
      if (longest > MAX_OUT) k *= MAX_OUT / longest;
      const w = Math.max(1, Math.round(frame.cw * k)), h = Math.max(1, Math.round(frame.ch * k));
      const out = document.createElement('canvas');
      out.width = w; out.height = h;
      const g = out.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.translate(w / 2 + pan.x * k, h / 2 + pan.y * k);
      g.rotate(theta);
      g.scale(scale * k, scale * k);
      g.drawImage(img.el, -img.w / 2, -img.h / 2);
      const type = mime.current;
      const blob = await new Promise((res) => out.toBlob(res, type, 0.92));
      if (!blob) throw new Error('encode');
      const base = String(name).replace(/\.[^.]+$/, '') || 'photo';
      const file = new File([blob], `${base}.${type === 'image/png' ? 'png' : 'jpg'}`, { type, lastModified: Date.now() });
      await onSave(file, { w, h }); // may upload; the caller closes the editor when done
    } catch (e) {
      setError(e?.message || 'Could not save the edit. Try again.');
      setSaving(false);
    }
  };

  const ready = Boolean(img && frame);
  return createPortal(
    <div className="modal ie" role="dialog" aria-modal="true" aria-labelledby="ie-title" ref={root} tabIndex={-1} onKeyDown={onKeyDown}>
      <div className="lb-scrim" onClick={() => !saving && onCancel()} />
      <div className="modal-card ie-card">
        <div className="modal-head">
          <h2 id="ie-title">Edit photo</h2>
          <button type="button" className="icon-btn" onClick={onCancel} disabled={saving} aria-label="Close"><Icon name="close" /></button>
        </div>
        <div className="ie-body">
          <div className="ie-stage" ref={stage}>
            {!ready && !error && <p className="ie-msg">Opening…</p>}
            {error && <p className="ie-msg">{error}</p>}
            <canvas ref={cv} style={{ width: box.w, height: box.h, visibility: ready ? 'visible' : 'hidden' }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
          </div>
          <div className="ie-panel">
            <div className="ie-group">
              <span className="lbl-t">Rotate</span>
              <div className="ie-row">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => turn(-1)} disabled={!ready}><Icon name="rotl" size={16} />Left</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => turn(1)} disabled={!ready}><Icon name="rotr" size={16} />Right</button>
                <button type="button" className="btn btn-quiet btn-sm" onClick={reset} disabled={!ready || !dirty}><Icon name="refresh" size={16} />Reset</button>
              </div>
            </div>
            <label className="ie-slide"><span className="lbl-t">Zoom</span>
              <input type="range" min="1" max="4" step="0.01" value={zoom} disabled={!ready} onChange={(e) => setZoomClamped(Number(e.target.value))} aria-label="Zoom" />
              <output>{Math.round(zoom * 100)}%</output>
            </label>
            <label className="ie-slide"><span className="lbl-t">Straighten</span>
              <input type="range" min="-45" max="45" step="0.5" value={fine} disabled={!ready} onChange={(e) => setFine(Number(e.target.value))} aria-label="Straighten" />
              <output>{fine > 0 ? '+' : ''}{fine}°</output>
            </label>
            <div className="ie-group">
              <span className="lbl-t">Crop shape</span>
              <div className="ie-aspects" role="radiogroup" aria-label="Crop shape">
                {ASPECTS.map((a) => (
                  <button key={a.id} type="button" role="radio" aria-checked={aspect === a.id} className={`dest-opt ie-chip ${aspect === a.id ? 'on' : ''}`} disabled={!ready} onClick={() => { setAspect(a.id); setPan({ x: 0, y: 0 }); }}>
                    {a.id === 'orig' && <Icon name="crop" size={15} />}{a.label}
                  </button>
                ))}
              </div>
            </div>
            <p className="hint ie-hint">Drag the photo to move it. Pinch or scroll to zoom.</p>
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={saving}>Cancel</button>
          <button type="button" className="btn btn-orange" onClick={save} disabled={!ready || !dirty || saving}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}