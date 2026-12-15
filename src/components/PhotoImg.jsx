'use client';
import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import VideoPlayer from './VideoPlayer';
import { fmtBytes, fmtDur, hash } from '../core/utils';

const FALL = ['#2a2a2a', '#3d3d3d', '#525252', '#666666', '#7a7a7a', '#8f8f8f'];

/* Photos are <img>. A video becomes a real <video> only when shown full-size (the viewer); everywhere else, or with `still`, it is its poster frame.
   A video preview carries a small play + length badge in its corner (`badge`: 'md' default, 'sm' for small thumbnails, 'none' for tiny ones or big stills).
   The parent of a preview must be position: relative (all the tiles are). */
export default function PhotoImg({ photo, full = false, still = false, eager = false, className = '', alt, style, badge = 'md', showSize = false, isVaulted = false }) {
  const [failed, setFailed] = useState(false);
  const isVideo = photo.kind === 'video';
  const src = full && !(isVideo && still) ? photo.src : photo.thumb || photo.src;
  useEffect(() => setFailed(false), [src]);
  // When a tile goes away (scrolled far off, or you left the page) an image that has not finished downloading is cancelled,
  // so it stops taking a slot in the browser's queue and the next page is not stuck behind it.
  const imgEl = useRef(null);
  const holdImg = (el) => { if (el) imgEl.current = el; };
  useEffect(() => () => { const el = imgEl.current; if (el && !el.complete) el.removeAttribute('src'); }, []);
  const tag = isVideo && !full && badge !== 'none'
    ? <span className={`vid-badge ${badge === 'sm' ? 'sm' : ''}`} aria-label={fmtDur(photo.duration) ? `Video, ${fmtDur(photo.duration)}` : 'Video'}><Icon name="play" size={badge === 'sm' ? 8 : 12} />{fmtDur(photo.duration)}</span>
    : null;
  const sizeTag = showSize && !full && Number(photo.size) > 0 ? <span className="size-badge" aria-label={`File size ${fmtBytes(photo.size)}`}>{fmtBytes(photo.size)}</span> : null;
  if (full && isVideo && !still) {
    if (photo.pending) {
      const a = FALL[hash(photo.id) % FALL.length];
      const b = FALL[(hash(photo.id) >> 3) % FALL.length];
      return (
        <div className={`vid-pending-stage ${className}`} style={style} role="status" aria-label={photo.pendingLabel || 'Saving rotated video'}>
          {photo.thumb && !failed ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={photo.thumb} alt={alt ?? (photo.caption || 'Video')} draggable="false" onError={() => setFailed(true)} />
          ) : (
            <div className="ph-fallback vid-ph" style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}>
              <Icon name="video" size={32} />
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
  if (!full && isVideo && !photo.thumb) {
    // No stored preview: a plain tile with a play mark. (A real <video> element per tile would download part of every clip.)
    const a = FALL[hash(photo.id) % FALL.length];
    const b = FALL[(hash(photo.id) >> 3) % FALL.length];
    return (
      <>
        <div data-photo-id={photo.id} className={`ph-fallback vid-ph ${className}`} style={{ ...style, background: `linear-gradient(135deg, ${a}, ${b})` }} role="img" aria-label={alt ?? (photo.caption || 'Video')}>
          <Icon name="play" size={22} />
        </div>
        {tag}
        {sizeTag}
        {photo.pending && <span className="ph-pending" role="status" aria-label={photo.pendingLabel || 'Saving your edit'}><i /></span>}
      </>
    );
  }
  if (failed) {
    const a = FALL[hash(photo.id) % FALL.length];
    const b = FALL[(hash(photo.id) >> 3) % FALL.length];
    return (
      <>
        <div data-photo-id={photo.id} className={`ph-fallback ${className}`} style={{ ...style, background: `linear-gradient(135deg, ${a}, ${b})` }} role="img" aria-label={alt || photo.caption || 'Photo'} />
        {tag}
        {sizeTag}
        {photo.pending && <span className="ph-pending" role="status" aria-label={photo.pendingLabel || 'Saving your edit'}><i /></span>}
      </>
    );
  }
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={holdImg} data-photo-id={photo.id} src={src} alt={alt ?? (photo.caption || 'Photo')} className={className} style={style}
        loading={eager ? 'eager' : 'lazy'} decoding="async" draggable="false" onError={() => setFailed(true)} />
      {tag}
      {sizeTag}
      {photo.pending && <span className="ph-pending" role="status" aria-label={photo.pendingLabel || 'Saving your edit'}><i /></span>}
    </>
  );
}