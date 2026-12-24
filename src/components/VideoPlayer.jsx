'use client';
/* Custom monochrome YouTube/Hotstar-style video player for Nest.
   - Streams videos in cached byte ranges (preload="auto", smooth buffer display)
   - Progress bar hover & touch-scrub thumbnail previews powered by 2-second 5x5 sprite sheets
   - Play/pause, ±10s skip + double-tap seek, volume slider, playback speed, PiP, Fullscreen */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon';
import { formatVideoTime, lookupSpriteCue } from '../core/videoSprites.mjs';
import { loadOrBuildSprites, revokeVaultSpriteUrls } from '../core/spriteGenerator';

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export default function VideoPlayer({
  photo,
  src,
  poster,
  className = '',
  style,
  alt,
  autoPlay = false,
  isVaulted = false,
  onError,
}) {
  const videoSrc = src || photo?.src || '';
  const videoPoster = poster ?? (photo?.thumb || undefined);
  const photoId = photo?.id || '';
  const durationHint = Number(photo?.duration) > 0 ? Number(photo.duration) : 0;

  const wrapRef = useRef(null);
  const videoRef = useRef(null);
  const trackRef = useRef(null);
  const hideTimerRef = useRef(null);
  const tapTimerRef = useRef(null);
  const lastTapRef = useRef({ time: 0, side: null });
  const vaultSpritesRef = useRef(null);

  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [ended, setEnded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(durationHint);
  const [buffered, setBuffered] = useState([]); // [{ startPct, widthPct }]
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [speed, setSpeed] = useState(1);
  const [speedOpen, setSpeedOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [flash, setFlash] = useState(null); // { id, kind: 'play' | 'pause' | 'back' | 'fwd', label }

  // Progress bar hover / scrub preview state
  const [hover, setHover] = useState(null); // { time, pct, x, trackW }
  const [dragging, setDragging] = useState(false);
  const [spriteState, setSpriteState] = useState({ index: null, progress: 0, ready: false });

  const canPiP = typeof document !== 'undefined' && Boolean(document.pictureInPictureEnabled);

  const triggerFlash = useCallback((kind, label = '') => {
    setFlash({ id: Date.now() + Math.random(), kind, label });
  }, []);

  useEffect(() => {
    if (!flash) return undefined;
    const t = setTimeout(() => setFlash(null), 560);
    return () => clearTimeout(t);
  }, [flash]);

  const scheduleHideControls = useCallback((isPlayingNow) => {
    clearTimeout(hideTimerRef.current);
    if (!isPlayingNow) {
      setControlsVisible(true);
      return;
    }
    hideTimerRef.current = setTimeout(() => {
      setControlsVisible(false);
      setSpeedOpen(false);
    }, 2400);
  }, []);

  const wakeControls = useCallback(() => {
    setControlsVisible(true);
    scheduleHideControls(playing && !dragging && !speedOpen);
  }, [playing, dragging, speedOpen, scheduleHideControls]);

  useEffect(() => {
    scheduleHideControls(playing && !dragging && !speedOpen);
    return () => clearTimeout(hideTimerRef.current);
  }, [playing, dragging, speedOpen, scheduleHideControls]);

  // Reset state cleanly whenever the video source changes
  useEffect(() => {
    setFailed(false);
    setPlaying(false);
    setBuffering(false);
    setEnded(false);
    setCurrentTime(0);
    setDuration(durationHint);
    setBuffered([]);
    setHover(null);
    setDragging(false);
    setSpeedOpen(false);
    setControlsVisible(true);
    setSpriteState({ index: null, progress: 0, ready: false });
  }, [videoSrc, durationHint]);

  // Cleanly abort video network stream on unmount to keep server load low
  useEffect(() => {
    const v = videoRef.current;
    return () => {
      clearTimeout(hideTimerRef.current);
      clearTimeout(tapTimerRef.current);
      if (v) {
        v.pause();
        v.removeAttribute('src');
        v.load();
      }
      if (isVaulted && vaultSpritesRef.current) {
        revokeVaultSpriteUrls(vaultSpritesRef.current);
        vaultSpritesRef.current = null;
      }
    };
  }, [isVaulted]);

  // Build / load 2-second 5x5 sprite sheets after initial metadata delay so main video starts first
  const photoVersion = Number(photo?.ev) || 0;
  useEffect(() => {
    if (!videoSrc || failed) return undefined;
    const ac = new AbortController();
    const timer = setTimeout(() => {
      loadOrBuildSprites({
        photoId,
        src: videoSrc,
        version: photoVersion,
        durationHint: duration || durationHint,
        size: Number(photo?.size) || 0,
        isVaulted,
        signal: ac.signal,
        onUpdate: (next) => {
          if (ac.signal.aborted) return;
          if (isVaulted) vaultSpritesRef.current = next.index;
          setSpriteState(next);
        },
      });
    }, 350);

    return () => {
      clearTimeout(timer);
      ac.abort();
      if (isVaulted && vaultSpritesRef.current) {
        revokeVaultSpriteUrls(vaultSpritesRef.current);
        vaultSpritesRef.current = null;
      }
    };
  }, [photoId, videoSrc, photoVersion, isVaulted, failed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Track fullscreen changes
  useEffect(() => {
    const onFs = () => setFullscreen(Boolean(document.fullscreenElement && wrapRef.current?.contains(document.fullscreenElement) || document.fullscreenElement === wrapRef.current));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const updateBuffered = useCallback(() => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(v.duration) || v.duration <= 0) return;
    const dur = v.duration;
    const ranges = [];
    for (let i = 0; i < v.buffered.length; i += 1) {
      const s = Math.max(0, v.buffered.start(i));
      const e = Math.min(dur, v.buffered.end(i));
      if (e > s) {
        ranges.push({
          startPct: (s / dur) * 100,
          widthPct: ((e - s) / dur) * 100,
        });
      }
    }
    setBuffered(ranges);
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v || failed) return;
    if (v.paused || v.ended) {
      if (v.ended) v.currentTime = 0;
      v.play().then(() => {
        setPlaying(true);
        setEnded(false);
        triggerFlash('play');
      }).catch(() => {});
    } else {
      v.pause();
      setPlaying(false);
      triggerFlash('pause');
    }
  }, [failed, triggerFlash]);

  const seekBy = useCallback((delta) => {
    const v = videoRef.current;
    if (!v) return;
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : duration;
    const next = Math.max(0, Math.min(dur || 0, (v.currentTime || 0) + delta));
    v.currentTime = next;
    setCurrentTime(next);
    setEnded(false);
    triggerFlash(delta < 0 ? 'back' : 'fwd', `${delta < 0 ? '-' : '+'}${Math.abs(delta)}s`);
    wakeControls();
  }, [duration, triggerFlash, wakeControls]);

  const seekTo = useCallback((sec) => {
    const v = videoRef.current;
    if (!v) return;
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : duration;
    const next = Math.max(0, Math.min(dur || 0, sec));
    v.currentTime = next;
    setCurrentTime(next);
    setEnded(false);
  }, [duration]);

  const toggleMute = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.muted || v.volume === 0) {
      v.muted = false;
      const nextVol = volume > 0.05 ? volume : 0.8;
      v.volume = nextVol;
      setMuted(false);
      setVolume(nextVol);
    } else {
      v.muted = true;
      setMuted(true);
    }
    wakeControls();
  }, [volume, wakeControls]);

  const changeVolume = useCallback((val) => {
    const v = videoRef.current;
    if (!v) return;
    const next = Math.max(0, Math.min(1, Number(val)));
    v.volume = next;
    v.muted = next === 0;
    setVolume(next);
    setMuted(next === 0);
    wakeControls();
  }, [wakeControls]);

  const changeSpeed = useCallback((rate) => {
    const v = videoRef.current;
    if (v) v.playbackRate = rate;
    setSpeed(rate);
    setSpeedOpen(false);
    wakeControls();
  }, [wakeControls]);

  const togglePiP = useCallback(async () => {
    const v = videoRef.current;
    if (!v || !canPiP) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else await v.requestPictureInPicture();
    } catch {}
  }, [canPiP]);

  const toggleFullscreen = useCallback(async () => {
    const wrap = wrapRef.current;
    const v = videoRef.current;
    if (!wrap) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (wrap.requestFullscreen) {
        await wrap.requestFullscreen();
      } else if (v?.webkitEnterFullscreen) {
        v.webkitEnterFullscreen();
      }
    } catch {}
  }, []);

  // Scoped keyboard shortcuts (Space/K play/pause, J/L ±10s, M mute) without breaking Lightbox
  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        seekBy(-10);
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        seekBy(10);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        toggleMute();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, seekBy, toggleMute]);

  // Surface tap / double-tap logic (YouTube/Hotstar UX)
  const handleStageClick = (e) => {
    if (e.target.closest('.vp-controls, .vp-center-play, .vp-speed-pop')) return;
    const rect = wrapRef.current?.getBoundingClientRect();
    const relX = rect ? (e.clientX - rect.left) / Math.max(1, rect.width) : 0.5;
    const side = relX < 0.3 ? 'left' : relX > 0.7 ? 'right' : 'center';
    const now = Date.now();
    const prev = lastTapRef.current;

    if (now - prev.time < 280 && prev.side === side) {
      clearTimeout(tapTimerRef.current);
      lastTapRef.current = { time: 0, side: null };
      if (side === 'left') seekBy(-10);
      else if (side === 'right') seekBy(10);
      else toggleFullscreen();
      return;
    }

    lastTapRef.current = { time: now, side };
    clearTimeout(tapTimerRef.current);
    tapTimerRef.current = setTimeout(() => {
      togglePlay();
    }, 200);
  };

  // Compute time & geometry from pointer position on the progress bar
  const computeScrubFromClientX = useCallback((clientX) => {
    const el = trackRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const x = Math.max(0, Math.min(width, clientX - rect.left));
    const pct = x / width;
    const dur = duration > 0 ? duration : (videoRef.current?.duration || 0);
    const time = Number.isFinite(dur) && dur > 0 ? pct * dur : 0;
    return { x, trackW: width, pct, time };
  }, [duration]);

  const onTrackPointerMove = (e) => {
    const info = computeScrubFromClientX(e.clientX);
    if (!info) return;
    setHover(info);
    if (dragging) {
      seekTo(info.time);
    }
    wakeControls();
  };

  const onTrackPointerDown = (e) => {
    e.stopPropagation();
    const info = computeScrubFromClientX(e.clientX);
    if (!info) return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    setDragging(true);
    setHover(info);
    seekTo(info.time);
    wakeControls();
  };

  const onTrackPointerUp = (e) => {
    if (!dragging) return;
    e.stopPropagation();
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
    setDragging(false);
    if (e.pointerType === 'touch') setHover(null);
  };

  const onTrackPointerLeave = () => {
    if (!dragging) setHover(null);
  };

  const onTrackKeyDown = (e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      seekBy(-5);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      seekBy(5);
    }
  };

  const playedPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const effectiveHover = hover;

  // Lookup matching sprite cell in O(1) from the 2-second 5x5 sprite index
  const previewCue = useMemo(() => {
    if (!effectiveHover || !spriteState.index) return null;
    return lookupSpriteCue(spriteState.index, effectiveHover.time);
  }, [effectiveHover, spriteState.index]);

  const previewLayout = useMemo(() => {
    if (!effectiveHover) return null;
    const rawW = previewCue?.tileW || spriteState.index?.tileW || 160;
    const rawH = previewCue?.tileH || spriteState.index?.tileH || 90;
    const scale = effectiveHover.trackW < 440 ? Math.min(1, 132 / rawW) : 1;
    const boxW = Math.round(rawW * scale);
    const boxH = Math.round(rawH * scale);
    const pad = 6;
    const half = boxW / 2;
    const left = Math.max(half + pad, Math.min(effectiveHover.trackW - half - pad, effectiveHover.x));
    const bgPosition = previewCue ? `-${Math.round(previewCue.x * scale)}px -${Math.round(previewCue.y * scale)}px` : undefined;
    const bgSize = previewCue ? `${Math.round(previewCue.sheetW * scale)}px ${Math.round(previewCue.sheetH * scale)}px` : undefined;
    return { boxW, boxH, left, bgPosition, bgSize };
  }, [effectiveHover, previewCue, spriteState.index]);

  if (failed) {
    return (
      <div data-photo-id={photoId || undefined} className={`vid-fail ${className}`} style={style} role="alert">
        <p>{photo?.tgOnly ? 'Waiting for Backblaze B2 sync' : 'This video can’t be played in the browser.'}</p>
        {photo?.tgOnly ? (
          <small>This video is safely archived in Telegram. Turn on Render Worker to sync it to Backblaze B2 for web playback.</small>
        ) : photoId ? (
          <a className="btn btn-primary btn-sm" href={`/api/media/${photoId}?download=1`} download>
            Download it instead
          </a>
        ) : null}
      </div>
    );
  }

  return (
    <div
      ref={wrapRef}
      data-photo-id={photoId || undefined}
      className={`vp ${className} ${controlsVisible || !playing ? 'vp-show' : 'vp-hide'} ${fullscreen ? 'vp-fs' : ''} ${dragging ? 'vp-scrubbing' : ''}`}
      style={style}
      onPointerMove={wakeControls}
      onClick={handleStageClick}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
    >
      <video
        ref={videoRef}
        src={videoSrc}
        poster={videoPoster}
        className="vp-video"
        playsInline
        autoPlay={autoPlay}
        preload="auto"
        controlsList="nodownload"
        aria-label={alt ?? (photo?.caption || 'Video')}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDuration(d);
          updateBuffered();
        }}
        onTimeUpdate={(e) => {
          if (!dragging) setCurrentTime(e.currentTarget.currentTime || 0);
        }}
        onProgress={updateBuffered}
        onPlay={() => { setPlaying(true); setEnded(false); setBuffering(false); }}
        onPause={() => { setPlaying(false); setBuffering(false); }}
        onEnded={() => { setPlaying(false); setEnded(true); setBuffering(false); setControlsVisible(true); }}
        onWaiting={() => setBuffering(true)}
        onCanPlay={() => { setBuffering(false); updateBuffered(); }}
        onPlaying={() => setBuffering(false)}
        onRateChange={(e) => setSpeed(e.currentTarget.playbackRate || 1)}
        onVolumeChange={(e) => { setMuted(e.currentTarget.muted); setVolume(e.currentTarget.volume); }}
        onError={() => { setFailed(true); onError?.(); }}
      />

      {/* Center play button when paused/initial/ended */}
      {!playing && !buffering && (
        <button
          type="button"
          className="vp-center-play"
          onClick={(e) => { e.stopPropagation(); togglePlay(); }}
          aria-label={ended ? 'Replay video' : 'Play video'}
        >
          <Icon name={ended ? 'refresh' : 'play'} size={28} strokeWidth={2.2} />
        </button>
      )}

      {/* Buffering spinner */}
      {buffering && (
        <div className="vp-spin" aria-label="Buffering video" role="status">
          <span />
        </div>
      )}

      {/* Double-tap / play-pause transient feedback */}
      {flash && (
        <div key={flash.id} className={`vp-flash vp-flash-${flash.kind}`} aria-hidden="true">
          <Icon
            name={flash.kind === 'play' ? 'play' : flash.kind === 'pause' ? 'pause' : flash.kind === 'back' ? 'skipBack' : 'skipFwd'}
            size={22}
          />
          {flash.label && <span>{flash.label}</span>}
        </div>
      )}

      {/* Bottom sleek monochrome control bar */}
      <div className="vp-controls" onClick={(e) => e.stopPropagation()}>
        {/* Interactive scrubber + YouTube/Hotstar sprite-sheet thumbnail preview */}
        <div
          ref={trackRef}
          className="vp-track-wrap"
          role="slider"
          tabIndex={0}
          aria-label="Seek video"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration || 0)}
          aria-valuenow={Math.round(currentTime || 0)}
          aria-valuetext={`${formatVideoTime(currentTime)} of ${formatVideoTime(duration)}`}
          onPointerMove={onTrackPointerMove}
          onPointerDown={onTrackPointerDown}
          onPointerUp={onTrackPointerUp}
          onPointerCancel={onTrackPointerUp}
          onPointerLeave={onTrackPointerLeave}
          onKeyDown={onTrackKeyDown}
        >
          {/* Floating sprite-sheet preview tooltip */}
          {effectiveHover && previewLayout && (
            <div
              className="vp-preview"
              style={{ left: `${previewLayout.left}px`, width: `${previewLayout.boxW}px` }}
              aria-hidden="true"
            >
              <div
                className={`vp-preview-img ${previewCue || spriteState.index?.mode === 'poster' ? 'has-sprite' : 'is-loading'}`}
                style={
                  previewCue
                    ? {
                        width: `${previewLayout.boxW}px`,
                        height: `${previewLayout.boxH}px`,
                        backgroundImage: `url(${previewCue.url})`,
                        backgroundPosition: previewLayout.bgPosition,
                        backgroundSize: previewLayout.bgSize,
                      }
                    : {
                        width: `${previewLayout.boxW}px`,
                        height: `${previewLayout.boxH}px`,
                        ...(videoPoster ? { backgroundImage: `url(${videoPoster})`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}),
                      }
                }
              >
                {!previewCue && !videoPoster && <Icon name="video" size={20} />}
              </div>
              <span className="vp-preview-time">{formatVideoTime(effectiveHover.time)}</span>
            </div>
          )}

          <div className="vp-track">
            {/* Downloaded buffered chunks visualization */}
            {buffered.map((b, i) => (
              <span
                key={i}
                className="vp-buf"
                style={{ left: `${b.startPct}%`, width: `${b.widthPct}%` }}
              />
            ))}
            {/* Hover indicator line */}
            {effectiveHover && (
              <span className="vp-hover-fill" style={{ width: `${effectiveHover.pct * 100}%` }} />
            )}
            {/* Played progress */}
            <span className="vp-played" style={{ width: `${playedPct}%` }} />
            {/* Scrub knob */}
            <span className="vp-knob" style={{ left: `${playedPct}%` }} />
          </div>
        </div>

        {/* Control buttons row */}
        <div className="vp-bar">
          <div className="vp-left">
            <button
              type="button"
              className="vp-btn"
              onClick={togglePlay}
              aria-label={playing ? 'Pause' : 'Play'}
              title={playing ? 'Pause (Space)' : 'Play (Space)'}
            >
              <Icon name={playing ? 'pause' : 'play'} size={18} />
            </button>

            <button
              type="button"
              className="vp-btn vp-skip"
              onClick={() => seekBy(-10)}
              aria-label="Rewind 10 seconds"
              title="Back 10s (J)"
            >
              <Icon name="skipBack" size={16} />
              <small>10</small>
            </button>

            <button
              type="button"
              className="vp-btn vp-skip"
              onClick={() => seekBy(10)}
              aria-label="Forward 10 seconds"
              title="Forward 10s (L)"
            >
              <Icon name="skipFwd" size={16} />
              <small>10</small>
            </button>

            <div className="vp-vol">
              <button
                type="button"
                className="vp-btn"
                onClick={toggleMute}
                aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'}
                title={muted || volume === 0 ? 'Unmute (M)' : 'Mute (M)'}
              >
                <Icon name={muted || volume === 0 ? 'volumeOff' : volume < 0.5 ? 'volumeLow' : 'volume'} size={17} />
              </button>
              <input
                type="range"
                className="vp-vol-slider"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                aria-label="Volume"
                onChange={(e) => changeVolume(e.target.value)}
              />
            </div>

            <span className="vp-time" aria-live="off">
              <b>{formatVideoTime(currentTime)}</b>
              <i>/</i>
              <span>{formatVideoTime(duration)}</span>
            </span>
          </div>

          <div className="vp-right">
            <div className="vp-speed-wrap">
              <button
                type="button"
                className={`vp-btn vp-speed-btn ${speed !== 1 ? 'on' : ''}`}
                onClick={() => setSpeedOpen((o) => !o)}
                aria-expanded={speedOpen}
                aria-label="Playback speed"
                title="Playback speed"
              >
                {speed}x
              </button>
              {speedOpen && (
                <div className="vp-speed-pop" role="menu" aria-label="Playback speed">
                  {SPEEDS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      role="menuitemradio"
                      aria-checked={speed === r}
                      className={speed === r ? 'on' : ''}
                      onClick={() => changeSpeed(r)}
                    >
                      {r === 1 ? 'Normal' : `${r}x`}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {canPiP && (
              <button
                type="button"
                className="vp-btn vp-pip"
                onClick={togglePiP}
                aria-label="Picture in picture"
                title="Picture in Picture"
              >
                <Icon name="pip" size={17} />
              </button>
            )}

            <button
              type="button"
              className="vp-btn"
              onClick={toggleFullscreen}
              aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              title={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            >
              <Icon name={fullscreen ? 'minimize' : 'maximize'} size={17} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}