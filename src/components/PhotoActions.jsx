'use client';
import { useState } from 'react';
import Icon from './Icon';
import { copyPhoto, downloadPhotos } from '../core/download';
import { useLibrary } from '../core/store';
import { useSession } from '../core/session';
import { ownerOf } from '../core/users';

/* Admin only: share the selected photos with Ashish (they appear in his lobby, view-only), or take them back. */
export function ShareButtons({ photos, to = 'ashish', onDone }) {
  const me = useSession();
  const { actions } = useLibrary();
  if (me?.role !== 'admin') return null;
  const mine = photos.filter((p) => ownerOf(p) !== to); // what Ashish added himself is already his
  const anyShared = mine.some((p) => (p.sharedWith || []).includes(to));
  const go = (on) => { if (!mine.length) return; actions.sharePhotos(mine.map((p) => p.id), to, on); onDone?.(); };
  return (
    <>
      <button type="button" className="btn btn-sun btn-sm" disabled={!mine.length} onClick={() => go(true)}><Icon name="share" size={15} />Share with Ashish</button>
      <button type="button" className="btn btn-ghost btn-sm" disabled={!anyShared} onClick={() => go(false)}><Icon name="eyeoff" size={15} />Unshare</button>
    </>
  );
}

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
