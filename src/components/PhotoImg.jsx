'use client';
import { useEffect, useState } from 'react';
import { hash } from '../core/utils';

const FALL = ['#2a2a2a', '#3d3d3d', '#525252', '#666666', '#7a7a7a', '#8f8f8f'];

export default function PhotoImg({ photo, full = false, eager = false, className = '', alt, style }) {
  const [failed, setFailed] = useState(false);
  const src = full ? photo.src : photo.thumb || photo.src;
  useEffect(() => setFailed(false), [src]);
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
