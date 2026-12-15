'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import { fmtBytes, fmtDur } from '../core/utils';

/* Dedicated video rotator modal (rotate only — no crop/zoom), matching ImageEditor's layout and animations.
   Rotates smoothly with continuous angle interpolation and auto-fit scaling, plays live preview,
   and hands back { degrees, localThumb, w, h } so Lightbox shows the rotated preview + shimmer loader immediately while saving. */

const PAD = 24;
const ANGLES = [
  { deg: 0, label: '0°', desc: 'Original orientation' },
  { deg: 90, label: '90°', desc: '90° clockwise' },
  { deg: 180, label: '180°', desc: '180° upside down' },
  { deg: 270, label: '270°', desc: '90° counter-clockwise' },
];

function drawRotatedToBlobUrl(sourceEl, sw, sh, deg) {
  return new Promise((resolve) => {
    try {
      const swap = deg === 90 || deg === 270;
      const maxSide = 960;
      const scale = Math.min(1, maxSide / Math.max(sw, sh));
      const dw = Math.max(1, Math.round((swap ? sh : sw) * scale));
      const dh = Math.max(1, Math.round((swap ? sw : sh) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = dw;
      canvas.height = dh;
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(null);
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(dw / 2, dh / 2);
      ctx.rotate((deg * Math.PI) / 180);
      ctx.drawImage(sourceEl, (-sw * scale) / 2, (-sh * scale) / 2, sw * scale, sh * scale);
      canvas.toBlob((blob) => resolve(blob ? URL.createObjectURL(blob) : null), 'image/jpeg', 0.88);
    } catch {
      resolve(null);
    }
  });
}

async function captureRotatedPoster(videoEl, posterUrl, deg) {
  if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
    const url = await drawRotatedToBlobUrl(videoEl, videoEl.videoWidth, videoEl.videoHeight, deg);
    if (url) return url;
  }
  if (!posterUrl) return null;
  try {
    const res = await fetch(posterUrl, { credentials: 'same-origin' });
    if (!res.ok) return null;
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise((ok, bad) => {
        const el = new Image();
        el.onload = () => ok(el);
        el.onerror = bad;
        el.src = objUrl;
      });
      return await drawRotatedToBlobUrl(img, img.naturalWidth, img.naturalHeight, deg);
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  } catch {
    return null;
  }
}

export default function VideoRotator({ photo, onSave, onCancel }) {
  const [displayDeg, setDisplayDeg] = useState(0); // continuous degrees so clockwise/ccw animations never snap backward
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [meta, setMeta] = useState({
    w: Number(photo?.w) > 1 ? Number(photo.w) : 16,
    h: Number(photo?.h) > 1 ? Number(photo.h) : 9,
    duration: Number(photo?.duration) > 0 ? Number(photo.duration) : 0,
    loaded: false,
  });
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [curTime, setCurTime] = useState(0);
  const [videoErr, setVideoErr] = useState(false);
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState(false);
  const [pulse, setPulse] = useState(null); // { id, text }

  const rootRef = useRef(null);
  const stageRef = useRef(null);
  const videoRef = useRef(null);
  const pulseTimer = useRef(null);

  const normDeg = ((displayDeg % 360) + 360) % 360;
  const dirty = normDeg !== 0;
  const swapped = normDeg === 90 || normDeg === 270;
  const outW = swapped ? meta.h : meta.w;
  const outH = swapped ? meta.w : meta.h;
  const hasRealDims = (Number(photo?.w) > 1 && Number(photo?.h) > 1) || meta.loaded;

  const requestClose = useCallback(() => {
    if (saving || closing) return;
    setClosing(true);
    setTimeout(onCancel, 180);
  }, [saving, closing, onCancel]);

  const showAnglePulse = useCallback((nextNorm) => {
    clearTimeout(pulseTimer.current);
    const label = nextNorm === 0 ? '0°' : nextNorm === 90 ? '90° CW' : nextNorm === 180 ? '180°' : '90° CCW';
    setPulse({ id: Date.now() + Math.random(), text: label });
    pulseTimer.current = setTimeout(() => setPulse(null), 760);
  }, []);

  const turnBy = useCallback((delta) => {
    if (saving) return;
    setDisplayDeg((d) => {
      const next = d + delta;
      showAnglePulse(((next % 360) + 360) % 360);
      return next;
    });
  }, [saving, showAnglePulse]);

  const jumpTo = useCallback((targetNorm) => {
    if (saving) return;
    setDisplayDeg((d) => {
      const cur = ((d % 360) + 360) % 360;
      let diff = targetNorm - cur;
      if (diff > 180) diff -= 360;
      if (diff < -180) diff += 360;
      if (diff === 0) return d;
      showAnglePulse(targetNorm);
      return d + diff;
    });
  }, [saving, showAnglePulse]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || videoErr) return;
    if (v.paused || v.ended) {
      if (v.ended) v.currentTime = 0;
      v.play().then(() => setPlaying(true)).catch(() => {});
    } else {
      v.pause();
      setPlaying(false);
    }
  }, [videoErr]);

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setMuted(v.muted);
  }, []);

  // Track stage dimensions for exact auto-fit scaling at every angle
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    rootRef.current?.focus();
    const v = videoRef.current;
    return () => {
      clearTimeout(pulseTimer.current);
      document.body.style.overflow = prev;
      if (v) {
        v.pause();
        v.removeAttribute('src');
        v.load();
      }
    };
  }, []);

  const onKeyDown = (e) => {
    e.nativeEvent.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); requestClose(); return; }
    if (saving) return;
    if (e.key === 'l' || e.key === 'L' || e.key === '[') { e.preventDefault(); turnBy(-90); }
    else if (e.key === 'r' || e.key === 'R' || e.key === ']') { e.preventDefault(); turnBy(90); }
    else if (e.key === ' ') { e.preventDefault(); togglePlay(); }
  };

  // Compute unrotated frame size + smooth scale factor so the rotated video always fits inside the stage cleanly
  const geom = useMemo(() => {
    const availW = Math.max(80, box.w - PAD * 2);
    const availH = Math.max(80, box.h - PAD * 2 - 46); // leave room for bottom playback strip
    const rw = Math.max(1, meta.w);
    const rh = Math.max(1, meta.h);
    const baseScale = Math.min(availW / rw, availH / rh);
    const baseW = Math.max(40, rw * baseScale);
    const baseH = Math.max(40, rh * baseScale);
    const fitScale = swapped
      ? Math.min(availW / baseH, availH / baseW)
      : 1;
    return { baseW, baseH, fitScale };
  }, [box.w, box.h, meta.w, meta.h, swapped]);

  const handleSave = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    try {
      const v = videoRef.current;
      if (v && !v.paused) v.pause();
      const localThumb = await captureRotatedPoster(v, photo?.thumb, normDeg);
      onSave({
        degrees: normDeg,
        localThumb,
        w: Math.round(outW),
        h: Math.round(outH),
      });
    } catch {
      setSaving(false);
    }
  };

  const angleInfo = ANGLES.find((a) => a.deg === normDeg) || ANGLES[0];

  return createPortal(
    <div
      className={`modal ie vr ${closing ? 'closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="vr-title"
      ref={rootRef}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div className="lb-scrim" onClick={requestClose} />
      <div className="modal-card ie-card vr-card">
        <div className="modal-head">
          <div>
            <h2 id="vr-title">Rotate video</h2>
            {photo?.name && <p className="up-sub vr-sub">{photo.name}</p>}
          </div>
          <button type="button" className="icon-btn" onClick={requestClose} disabled={saving} aria-label="Close">
            <Icon name="close" />
          </button>
        </div>

        <div className="ie-body vr-body">
          <div className={`ie-stage vr-stage ${pulse ? 'is-turning' : ''}`} ref={stageRef}>
            {/* Subtle alignment guide cross that appears briefly while rotating */}
            <div className="vr-guides" aria-hidden="true" />

            <div className="vr-viewport">
              <div
                className="vr-frame"
                style={{
                  width: `${geom.baseW}px`,
                  height: `${geom.baseH}px`,
                  transform: `rotate(${displayDeg}deg) scale(${geom.fitScale})`,
                }}
              >
                {!videoErr ? (
                  <video
                    ref={videoRef}
                    src={photo?.src}
                    poster={photo?.thumb || undefined}
                    className="vr-video"
                    playsInline
                    muted={muted}
                    loop
                    preload="metadata"
                    onClick={togglePlay}
                    onLoadedMetadata={(e) => {
                      const v = e.currentTarget;
                      setMeta({
                        w: v.videoWidth || meta.w,
                        h: v.videoHeight || meta.h,
                        duration: Number.isFinite(v.duration) && v.duration > 0 ? v.duration : meta.duration,
                        loaded: true,
                      });
                    }}
                    onTimeUpdate={(e) => setCurTime(e.currentTarget.currentTime || 0)}
                    onPlay={() => setPlaying(true)}
                    onPause={() => setPlaying(false)}
                    onError={() => setVideoErr(true)}
                  />
                ) : photo?.thumb ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={photo.thumb} alt={photo?.name || 'Video preview'} className="vr-video" draggable={false} />
                ) : (
                  <div className="vr-fallback" role="img" aria-label={photo?.name || 'Video preview'}>
                    <Icon name="video" size={32} />
                    <span>{photo?.name || 'Video'}</span>
                  </div>
                )}
              </div>
            </div>

            {pulse && (
              <div key={pulse.id} className="vr-angle-pop" aria-live="polite">
                {pulse.text}
              </div>
            )}

            {/* Compact floating preview controls */}
            {!videoErr && (
              <div className="vr-controls">
                <button
                  type="button"
                  className="vr-ctrl-btn"
                  onClick={togglePlay}
                  aria-label={playing ? 'Pause preview' : 'Play preview'}
                >
                  <Icon name={playing ? 'pause' : 'play'} size={15} />
                </button>
                <span className="vr-time">
                  {fmtDur(curTime) || '0:00'}
                  {meta.duration > 0 ? ` / ${fmtDur(meta.duration)}` : ''}
                </span>
                <button
                  type="button"
                  className="vr-ctrl-btn"
                  onClick={toggleMute}
                  aria-label={muted ? 'Unmute preview' : 'Mute preview'}
                >
                  <Icon name={muted ? 'volumeOff' : 'volume'} size={15} />
                </button>
              </div>
            )}
          </div>

          <div className="ie-panel vr-panel">
            <div className="vr-readout">
              <div className="vr-dial" aria-hidden="true">
                <span className="vr-dial-frame" style={{ transform: `rotate(${displayDeg}deg)` }}>
                  <i />
                </span>
              </div>
              <div className="vr-readout-text">
                <strong>{angleInfo.desc}</strong>
                <p>
                  {hasRealDims && (
                    <>
                      <span>{Math.round(outW)}×{Math.round(outH)}</span>
                      <span aria-hidden="true"> · </span>
                    </>
                  )}
                  {meta.duration > 0 && (
                    <>
                      <span>{fmtDur(meta.duration)}</span>
                      <span aria-hidden="true"> · </span>
                    </>
                  )}
                  {Number(photo?.size) > 0 && <span>{fmtBytes(photo.size)}</span>}
                </p>
              </div>
            </div>

            <div className="ie-group">
              <span className="lbl-t">Rotate</span>
              <div className="ie-row vr-actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => turnBy(-90)}
                  disabled={saving}
                  title="Rotate 90° left (L)"
                >
                  <Icon name="rotl" size={16} />Left
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => turnBy(90)}
                  disabled={saving}
                  title="Rotate 90° right (R)"
                >
                  <Icon name="rotr" size={16} />Right
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => turnBy(180)}
                  disabled={saving}
                  title="Rotate 180°"
                >
                  180°
                </button>
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={() => jumpTo(0)}
                  disabled={saving || !dirty}
                >
                  <Icon name="refresh" size={15} />Reset
                </button>
              </div>
            </div>

            <div className="ie-group">
              <span className="lbl-t">Angle</span>
              <div className="vr-angles" role="radiogroup" aria-label="Target rotation angle">
                {ANGLES.map((a) => (
                  <button
                    key={a.deg}
                    type="button"
                    role="radio"
                    aria-checked={normDeg === a.deg}
                    className={`dest-opt vr-angle-btn ${normDeg === a.deg ? 'on' : ''}`}
                    disabled={saving}
                    onClick={() => jumpTo(a.deg)}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            </div>

            <p className="hint ie-hint">
              Saves a new rotated copy of this video and updates its preview automatically. Shortcuts: L / R to rotate, Space to play.
            </p>
          </div>
        </div>

        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={requestClose} disabled={saving}>Cancel</button>
          <button type="button" className="btn btn-orange" onClick={handleSave} disabled={!dirty || saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
