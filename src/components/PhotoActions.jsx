'use client';
import { useState } from 'react';
import Icon from './Icon';
import { copyPhoto, downloadPhotos } from '../core/download';
import { downloadZip } from '../core/zip';
import { useLibrary } from '../core/store';
import { useSession } from '../core/session';
import { ownerOf } from '../core/users';
import { confirmDialog } from '../core/confirm';
import { moveIdsToVault } from '../core/vaultClient';

/* Move selected photos/videos into the user's PIN-locked Private Vault. */
export function VaultSelButton({ photos, onDone }) {
  const me = useSession();
  const { refresh } = useLibrary();
  const eligible = photos.filter((p) => me?.role === 'admin' || ownerOf(p) === me?.id);
  if (!me) return null;
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      disabled={!eligible.length}
      onClick={() => moveIdsToVault(eligible.map((p) => p.id), { refresh, onDone })}
      title="Hide selected items in your PIN-locked Private Vault"
    >
      <Icon name="lock" size={15} />Vault
    </button>
  );
}

/* Admin only: hand the selected photos to Ashish. They become his own (he can move, edit and delete them) and still show for you everywhere; Unshare takes back what you handed over. */
export function ShareButtons({ photos, to = 'ashish', onDone }) {
  const me = useSession();
  const { actions } = useLibrary();
  if (me?.role !== 'admin') return null;
  const toGive = photos.filter((p) => ownerOf(p) !== to);
  const toTake = photos.filter((p) => ownerOf(p) === to && p.sharedFrom === me.id);
  const give = async () => {
    if (!toGive.length) return;
    const one = toGive.length === 1;
    if (!(await confirmDialog({ title: `Share ${one ? 'this item' : `${toGive.length} items`} with Ashish?`, text: `Ashish will own ${one ? 'it' : 'them'}: he can move, edit and delete ${one ? 'it' : 'them'}. You will still see ${one ? 'it' : 'them'} everywhere.`, confirmLabel: 'Share', icon: 'share' }))) return;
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
  const ready = photos.filter((p) => !p?.tgOnly);
  const blocked = photos.length > 0 && ready.length === 0;
  return (
    <button type="button" className={className} disabled={!photos.length || blocked} title={blocked ? 'Waiting for Backblaze B2 sync' : undefined} onClick={() => downloadPhotos(ready)}>
      <Icon name="download" size={className.includes('lb-act') ? 19 : 15} />{className.includes('lb-act') ? <span>{label}</span> : label}
    </button>
  );
}

/* Download the selection as one zip (the folder name inside is the zip's name). */
export function ZipButton({ photos, name = 'Nest memories', className = 'btn btn-ghost btn-sm', label = 'Zip' }) {
  return (
    <button type="button" className={className} disabled={photos.length < 1} onClick={() => downloadZip(name, photos.map((p) => ({ id: p.id, folder: '' })))} title="Download the selection as one zip file">
      <Icon name="zip" size={15} />{label}
    </button>
  );
}

/* Heart (or un-heart) the whole selection: if every one is already a favourite it removes them, otherwise it adds the rest. */
export function FavSelButton({ photos, onDone }) {
  const { favPhotoIds, actions } = useLibrary();
  const every = photos.length > 0 && photos.every((p) => favPhotoIds.has(p.id));
  return (
    <button type="button" className="btn btn-ghost btn-sm" disabled={!photos.length} onClick={() => { actions.setFavPhotos(photos.map((p) => p.id), !every); onDone?.(); }}>
      <Icon name="heart" size={15} className={every ? 'is-filled' : ''} />{every ? 'Unfavourite' : 'Favourite'}
    </button>
  );
}

/* Copy one photo (as a picture) or one video (its link). */
export function CopyButton({ photo, className = 'btn btn-ghost btn-sm' }) {
  const [state, setState] = useState('');
  const blocked = !photo || Boolean(photo.tgOnly);
  const go = async () => {
    try { setState(await copyPhoto(photo)); } catch (e) { setState('failed'); }
    setTimeout(() => setState(''), 2200);
  };
  return (
    <button type="button" className={`${className}${state && state !== 'failed' ? ' done' : ''}`} disabled={blocked} title={photo?.tgOnly ? 'Waiting for Backblaze B2 sync' : undefined} onClick={go} aria-live="polite">
      <Icon name={state && state !== 'failed' ? 'check' : 'copy'} size={className.includes('lb-act') ? 19 : 15} />
      {(() => { const txt = state === 'image' ? 'Copied' : state === 'link' ? 'Link copied' : state === 'failed' ? 'Failed' : 'Copy'; return className.includes('lb-act') ? <span>{txt}</span> : txt; })()}
    </button>
  );
}