'use client';
import { useState } from 'react';
import Icon from './Icon';
import { copyPhoto, downloadPhotos } from '../core/download';
import { useLibrary } from '../core/store';
import { useSession } from '../core/session';
import { ownerOf } from '../core/users';

/* Admin only: hand the selected photos to Ashish. They become his own (he can move, edit and delete them) and still show for you everywhere; Unshare takes back what you handed over. */
export function ShareButtons({ photos, to = 'ashish', onDone }) {
  const me = useSession();
  const { actions } = useLibrary();
  if (me?.role !== 'admin') return null;
  const toGive = photos.filter((p) => ownerOf(p) !== to);
  const toTake = photos.filter((p) => ownerOf(p) === to && p.sharedFrom === me.id);
  const give = () => {
    if (!toGive.length) return;
    if (!window.confirm(`Share ${toGive.length === 1 ? 'this item' : `${toGive.length} items`} with Ashish?\n\nAshish will own ${toGive.length === 1 ? 'it' : 'them'}: he can move, edit and delete ${toGive.length === 1 ? 'it' : 'them'}. You will still see ${toGive.length === 1 ? 'it' : 'them'} everywhere.`)) return;
    actions.sharePhotos(toGive.map((p) => p.id), to, true); onDone?.();
  };
  const take = () => { if (toTake.length) { actions.sharePhotos(toTake.map((p) => p.id), to, false); onDone?.(); } };
  return (
    <>
      <button type="button" className="btn btn-sun btn-sm" disabled={!toGive.length} onClick={give}><Icon name="share" size={15} />Share with Ashish</button>
      <button type="button" className="btn btn-ghost btn-sm" disabled={!toTake.length} onClick={take}><Icon name="eyeoff" size={15} />Take back</button>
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
