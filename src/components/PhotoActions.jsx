'use client';
import { useState } from 'react';
import Icon from './Icon';
import { copyPhoto, downloadPhotos } from '../core/download';

/* Download the original file(s). */
export function DownloadButton({ photos, className = 'btn btn-ghost btn-sm', label = 'Download' }) {
  return (
    <button type="button" className={className} disabled={!photos.length} onClick={() => downloadPhotos(photos)}>
      <Icon name="download" size={15} />{label}
    </button>
  );
}

/* Copy one photo (as a picture) or one video (its link). */
export function CopyButton({ photo, className = 'btn btn-ghost btn-sm' }) {
  const [state, setState] = useState('');
  const go = async () => {
    try { setState(await copyPhoto(photo)); } catch (e) { setState('failed'); }
    setTimeout(() => setState(''), 2200);
  };
  return (
    <button type="button" className={className} disabled={!photo} onClick={go} aria-live="polite">
      <Icon name={state && state !== 'failed' ? 'check' : 'copy'} size={15} />
      {state === 'image' ? 'Copied' : state === 'link' ? 'Link copied' : state === 'failed' ? 'Could not copy' : 'Copy'}
    </button>
  );
}
