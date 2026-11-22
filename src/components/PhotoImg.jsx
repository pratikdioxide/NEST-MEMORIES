'use client';
import { useEffect, useState } from 'react';
import { hash } from '../core/utils';

const FALL = ['#2a2a2a', '#3d3d3d', '#525252', '#666666', '#7a7a7a', '#8f8f8f'];

/* Photos are <img>. A video becomes a real <video> only when shown full-size (the viewer); everywhere else, or with `still`, it is its poster frame. */
export default function PhotoImg({ photo, full = false, still = false, eager = false, className = '', alt, style }) {
  const [failed, setFailed] = useState(false);
  const isVideo = photo.kind === 'video';
  const src = full && !(isVideo && still) ? photo.src : photo.thumb || photo.src;
  useEffect(() => setFailed(false), [src]);
  if (failed && full && isVideo && !still) {
    // The browser can't play this one (often an iPhone HEVC clip). Say so and offer the file.
    return (
      <div className={`vid-fail ${className}`} style={style} role="alert">
        <p>This video can’t be played in the browser.</p>
        <a className="btn btn-primary btn-sm" href={`/api/media/${photo.id}?download=1`} download>Download it instead</a>
      </div>
    );
  }
  if (full && isVideo && !still) {
    return (
      <video src={photo.src} poster={photo.thumb || undefined} className={className} style={style} controls playsInline preload="metadata" controlsList="nodownload"
        aria-label={alt ?? (photo.caption || 'Video')} onError={() => setFailed(true)} />
    );
  }
  if (!full && isVideo && !photo.thumb && !failed) {
    // No stored preview: the browser shows the first frame of the video itself.
    return (
      <video src={`${photo.src}#t=0.1`} className={className} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', ...style }}
        muted playsInline preload="metadata" aria-label={alt ?? (photo.caption || 'Video')} onError={() => setFailed(true)} />
    );
  }
  if (failed) {
    const a = FALL[hash(photo.id) % FALL.length];
    const b = FALL[(hash(photo.id) >> 3) % FALL.length];
    return <div className={`ph-fallback ${className}`} style={{ ...style, background: `linear-gradient(135deg, ${a}, ${b})` }} role="img" aria-label={alt || photo.caption || 'Photo'} />;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt ?? (photo.caption || 'Photo')} className={className} style={style}
      loading={eager ? 'eager' : 'lazy'} decoding="async" draggable="false" onError={() => setFailed(true)} />
  );
}
