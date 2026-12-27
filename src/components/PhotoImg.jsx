'use client';
import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import VideoPlayer from './VideoPlayer';
import { fmtBytes, fmtDur, hash } from '../core/utils';

const FALL = ['#2a2a2a', '#3d3d3d', '#525252', '#666666', '#7a7a7a', '#8f8f8f'];

function PreviewArt({ isVideo = false, large = false }) {
  const s = large ? 68 : 34;
  if (isVideo) {
    return (
      <svg width={s} height={s} viewBox="0 0 64 64" fill="none" className="ph-art" aria-hidden="true">
        <rect x="8" y="14" width="48" height="36" rx="7" stroke="currentColor" strokeWidth="2.4" opacity="0.7" />
        <path d="M27 25.5L41 32L27 38.5V25.5Z" fill="currentColor" opacity="0.85" />
        <circle cx="16" cy="22" r="2" fill="currentColor" opacity="0.45" />
        <circle cx="48" cy="42" r="2" fill="currentColor" opacity="0.45" />
      </svg>
    );
  }
  return (
    <svg width={s} height={s} viewBox="0 0 64 64" fill="none" className="ph-art" aria-hidden="true">
      <rect x="8" y="12" width="48" height="40" rx="7" stroke="currentColor" strokeWidth="2.4" opacity="0.7" />
      <circle cx="22.5" cy="24.5" r="4" fill="currentColor" opacity="0.6" />
      <path d="M13 44L25.5 31.5L35 40.5L42.5 33.5L51 44H13Z" fill="currentColor" opacity="0.45" />
    </svg>
  );
}

/* Photos are <img>. A video becomes a real <video> only when shown full-size (the viewer); everywhere else, or with `still`, it is its poster frame.
   When APP_ROLE=web turns Telegram fallback streaming OFF, un-synced Telegram items (!b2) render a clean preview card + sync notice without hitting Telegram. */
export default function PhotoImg({ photo, full = false, still = false, eager = false, className = '', alt, style, badge = 'md', showSize = false, isVaulted = false }) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const isVideo = photo.kind === 'video';
  const isTgOnly = Boolean(photo.tgOnly);
  const hasB2Thumb = Boolean(photo.b2Th && photo.thumb);
  const src = full && !(isVideo && still) ? photo.src : photo.thumb || photo.src;
  useEffect(() => {
    setFailed(false);
    setLoaded(false);
    const el = imgEl.current;
    if (el && el.complete && el.naturalWidth > 0 && el.getAttribute('src') === src) setLoaded(true);
  }, [src, photo.id, photo.tgOnly]);

  // When a tile goes away (scrolled far off, or you left the page) an image that has not finished downloading is cancelled,
  // so it stops taking a slot in the browser's queue and the next page is not stuck behind it.
  const imgEl = useRef(null);
  const holdImg = (el) => {
    if (el) {
      imgEl.current = el;
      if (el.complete && el.naturalWidth > 0) setLoaded(true);
    }
  };
  useEffect(() => () => { const el = imgEl.current; if (el && !el.complete) el.removeAttribute('src'); }, []);

  const tag = isVideo && !full && badge !== 'none'
    ? <span className={`vid-badge ${badge === 'sm' ? 'sm' : ''}`} aria-label={fmtDur(photo.duration) ? `Video, ${fmtDur(photo.duration)}` : 'Video'}><Icon name="play" size={badge === 'sm' ? 8 : 12} />{fmtDur(photo.duration)}</span>
    : null;
  const sizeTag = showSize && !full && Number(photo.size) > 0 ? <span className="size-badge" aria-label={`File size ${fmtBytes(photo.size)}`}>{fmtBytes(photo.size)}</span> : null;
  const a = FALL[hash(photo.id) % FALL.length];
  const b = FALL[(hash(photo.id) >> 3) % FALL.length];

  // Full viewer: un-synced Telegram-only item when web TG streaming is off
  if (full && isTgOnly) {
    if (hasB2Thumb && !failed) {
      return (
        <div className={`ph-stage-wrap ${className}`} style={style}>
          {!loaded && <span className="sk ph-sk is-full" aria-hidden="true" />}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img ref={holdImg} data-photo-id={photo.id} src={photo.thumb} alt={alt ?? (photo.caption || 'Preview')}
            className={`ph-img ${loaded ? 'is-loaded' : 'is-loading'}`} draggable="false"
            onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
          <div className="ph-sync-banner" role="status">
            <Icon name="alert" size={16} strokeWidth={2.2} />
            <div>
              <strong>Preview only · Archived in Telegram</strong>
              <span>Telegram streaming is off on web. Turn on Render Worker to sync this {isVideo ? 'video' : 'photo'} to Backblaze B2.</span>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className={`ph-stage-preview ${className}`} style={{ ...style, background: `linear-gradient(145deg, ${a}, ${b})` }} role="status">
        <PreviewArt isVideo={isVideo} large />
        <div className="ph-stage-copy">
          <strong>Waiting for Backblaze B2 sync</strong>
          <p>
            This {isVideo ? 'video' : 'photo'} is safely archived in Telegram. Telegram direct streaming is off on Vercel — turn on Render Worker to sync it and generate its preview in Backblaze B2.
          </p>
          {(photo.name || Number(photo.size) > 0) && (
            <small>{[photo.name, Number(photo.size) > 0 ? fmtBytes(photo.size) : ''].filter(Boolean).join(' · ')}</small>
          )}
        </div>
      </div>
    );
  }

  if (full && isVideo && !still) {
    if (photo.pending) {
      return (
        <div className={`vid-pending-stage ${className}`} style={style} role="status" aria-label={photo.pendingLabel || 'Saving rotated video'}>
          {photo.thumb && !failed ? (
            <>
              {!loaded && <span className="sk ph-sk is-full" aria-hidden="true" />}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img ref={holdImg} src={photo.thumb} alt={alt ?? (photo.caption || 'Video')}
                className={`ph-img ${loaded ? 'is-loaded' : 'is-loading'}`} draggable="false"
                onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
            </>
          ) : (
            <div className="ph-fallback vid-ph" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}>
              <PreviewArt isVideo large />
            </div>
          )}
          <span className="ph-pending" aria-hidden="true"><i /></span>
          <span className="vid-pending-label"><em aria-hidden="true" />{photo.pendingLabel || 'Rotating & saving…'}</span>
        </div>
      );
    }
    return (
      <VideoPlayer key={`${photo.id}-${photo.ev || 0}`} photo={photo} isVaulted={isVaulted || Boolean(photo.vaultOwner)} className={className} style={style} alt={alt} />
    );
  }

  // Grid tiles: show crisp preview card when TG-only (without B2 thumb), when video has no thumb yet, or when image failed
  const tileBlockedTg = !full && isTgOnly && !hasB2Thumb;
  const videoNoThumb = !full && isVideo && !photo.thumb;
  if (tileBlockedTg || videoNoThumb || failed) {
    if (full) {
      return (
        <div className={`ph-stage-preview ${className}`} style={{ ...style, background: `linear-gradient(145deg, ${a}, ${b})` }} role="status">
          <PreviewArt isVideo={isVideo} large />
          <div className="ph-stage-copy">
            <strong>Preview unavailable right now</strong>
            <p>Could not load this {isVideo ? 'video' : 'photo'} from Backblaze B2 yet.</p>
            {(photo.name || Number(photo.size) > 0) && (
              <small>{[photo.name, Number(photo.size) > 0 ? fmtBytes(photo.size) : ''].filter(Boolean).join(' · ')}</small>
            )}
          </div>
        </div>
      );
    }
    const syncNote = isTgOnly ? 'Waiting B2' : (videoNoThumb ? '' : 'No preview');
    return (
      <>
        <div
          data-photo-id={photo.id}
          className={`ph-fallback ph-preview-card ${isVideo ? 'vid-ph' : ''} ${className}`.trim()}
          style={{ ...style, background: `linear-gradient(135deg, ${a}, ${b})` }}
          role="img"
          aria-label={alt ?? (photo.caption || (isVideo ? 'Video preview pending' : 'Photo preview pending'))}
        >
          <PreviewArt isVideo={isVideo} />
          {badge === 'md' && syncNote && (
            <span className="ph-preview-badge">{syncNote}</span>
          )}
        </div>
        {tag}
        {sizeTag}
        {photo.pending && <span className="ph-pending" role="status" aria-label={photo.pendingLabel || 'Saving your edit'}><i /></span>}
      </>
    );
  }

  return (
    <>
      {!loaded && <span className={`sk ph-sk ${full ? 'is-full' : ''}`} aria-hidden="true" />}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={holdImg} data-photo-id={photo.id} src={src} alt={alt ?? (photo.caption || (isVideo ? 'Video' : 'Photo'))}
        className={`ph-img ${loaded ? 'is-loaded' : 'is-loading'} ${className}`.trim()} style={style}
        loading={eager ? 'eager' : 'lazy'} decoding="async" draggable="false"
        onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
      {tag}
      {sizeTag}
      {photo.pending && <span className="ph-pending" role="status" aria-label={photo.pendingLabel || 'Saving your edit'}><i /></span>}
    </>
  );
}