'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import UserCircle from './UserCircle';
import ImageEditor from './ImageEditor';
import VideoRotator from './VideoRotator';
import { CopyButton, DownloadButton } from './PhotoActions';
import { useProfiles } from '../core/profiles';
import { userByName } from '../core/users';
import { fmtBytes, fmtDate, plural } from '../core/utils';
import { takenDate, takenTime } from '../core/photoDate';

function VaultCommentBox({ photoId, comments, onAdd, onDelete }) {
  const { get } = useProfiles();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  const list = useMemo(
    () => comments.filter((c) => c.targetId === photoId).sort((a, b) => String(a.at || '').localeCompare(String(b.at || ''))),
    [comments, photoId],
  );

  const submit = async (e) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean || busy) return;
    setBusy(true);
    try {
      const ok = await onAdd(photoId, clean);
      if (ok) setText('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="comments">
      {list.length === 0 ? (
        <p className="comments-empty">No comments yet. Add a private note on this item.</p>
      ) : (
        <ul className="comment-list">
          {list.map((c) => {
            const who = get(c.authorId) || userByName(c.author);
            const shown = who ? get(who.id).name : c.author;
            return (
              <li key={c.id} className="comment">
                {who ? <UserCircle user={who.id} size="md" /> : <span className="avatar" aria-hidden="true">{String(c.author || '?').slice(0, 1)}</span>}
                <div className="comment-body">
                  <div className="comment-head"><strong>{shown}</strong><time dateTime={c.at}>{fmtDate(c.at)}</time></div>
                  <p>{c.text}</p>
                </div>
                <button
                  type="button"
                  className="icon-btn tiny"
                  onClick={() => onDelete(c.id)}
                  aria-label="Delete comment"
                  title="Delete comment"
                >
                  <Icon name="trash" size={15} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <form className="comment-form" onSubmit={submit}>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Comment on this item"
          aria-label="Comment on this item"
          maxLength={400}
          disabled={busy}
        />
        <button className="btn btn-orange btn-sm" type="submit" disabled={busy || !text.trim()}>Post</button>
      </form>
    </div>
  );
}

/* Edit the date/time (and caption for a single item) of Vault photos/videos — no Circles inside Private Vault. */
export function VaultDateModal({ photos, onSave, onClose }) {
  const many = photos.length > 1;
  const first = photos[0];
  const [date, setDate] = useState(many ? '' : takenDate(first?.takenAt));
  const [time, setTime] = useState(many ? '' : takenTime(first?.takenAt));
  const [caption, setCaption] = useState(many ? '' : first?.caption || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [closing, setClosing] = useState(false);
  const closeRef = useRef(null);

  const requestClose = () => {
    if (closing) return;
    setClosing(true);
    setTimeout(onClose, 180);
  };
  closeRef.current = requestClose;

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') closeRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (typeof document === 'undefined' || !photos.length) return null;

  const days = [...new Set(photos.map((p) => takenDate(p.takenAt)))].sort();
  const dateChanged = many ? Boolean(date) : date !== takenDate(first?.takenAt) || time !== takenTime(first?.takenAt);
  const captionChanged = !many && caption.trim() !== (first?.caption || '');
  const valid = many ? Boolean(date) : Boolean(date);

  const submit = async (e) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError('');
    try {
      const err = await onSave({
        ids: photos.map((p) => p.id),
        date: dateChanged ? date : null,
        time: !many && dateChanged ? (time || '12:00') : null,
        caption: captionChanged ? caption.trim() : undefined,
      });
      if (err) setError(err);
      else requestClose();
    } finally {
      setBusy(false);
    }
  };

  const thumbs = photos.slice(0, 5);

  return createPortal(
    <div className={`modal pv-modal-root ${closing ? 'closing' : ''}`} role="dialog" aria-modal="true" aria-labelledby="pv-date-title">
      <div className="lb-scrim" onClick={requestClose} />
      <div className="modal-card sm">
        <div className="modal-head">
          <h2 id="pv-date-title">{many ? `Edit date (${plural(photos.length, 'item')})` : 'Edit details'}</h2>
          <button type="button" className="icon-btn" onClick={requestClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <form className="modal-form" onSubmit={submit}>
          <div className="modal-body">
            <div className="mv-thumbs" aria-hidden="true">
              {thumbs.map((p) => <span key={p.id} className="mv-thumb"><PhotoImg photo={p} badge="sm" isVaulted /></span>)}
              {photos.length > thumbs.length && <span className="mv-thumb mv-more">+{photos.length - thumbs.length}</span>}
            </div>

            {!many && (
              <label className="lbl">
                <span>Caption</span>
                <input
                  className="field"
                  value={caption}
                  maxLength={2000}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="Add a caption (optional)"
                />
              </label>
            )}

            <div className="pe-date">
              <span className="lbl-t"><Icon name="calendar" size={15} />Date taken</span>
              {many ? (
                <>
                  <p className="hint" style={{ marginTop: 4 }}>
                    {days.length === 1 ? `All on ${fmtDate(days[0])}.` : `Between ${fmtDate(days[0])} and ${fmtDate(days[days.length - 1])}.`} Pick a day to update them all (each keeps its own time of day).
                  </p>
                  <div className="row2">
                    <label className="lbl">
                      <span>Set one day for all</span>
                      <input className="field" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                    </label>
                    <span />
                  </div>
                </>
              ) : (
                <div className="row2">
                  <label className="lbl">
                    <span>Date</span>
                    <input className="field" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
                  </label>
                  <label className="lbl">
                    <span>Time</span>
                    <input className="field" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
                  </label>
                </div>
              )}
            </div>
            {error && <p className="pv-err" role="alert" style={{ marginTop: 10 }}>{error}</p>}
          </div>
          <div className="modal-foot">
            <button type="button" className="btn btn-ghost" onClick={requestClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={busy || !valid}>
              {busy ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

/* Full-featured Vault Lightbox portaled to document.body (always sits above sidebar & rails).
   Matches Nest's main Lightbox layout and actions (size, name, date, caption, crop/edit, video rotate, move, comments, download, copy, unvault, delete),
   intentionally omitting Favourite and Circles which do not apply inside Private Vault. */
export default function VaultLightbox({
  photos,
  index,
  folderName,
  comments,
  hasSubModal,
  onChangeIndex,
  onClose,
  onMove,
  onRestore,
  onDelete,
  onUpdateCaption,
  onEditDate,
  onReplaceImage,
  onRotateVideo,
  onAddComment,
  onDeleteComment,
}) {
  const [closing, setClosing] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [imgEdit, setImgEdit] = useState(null);
  const [vidEdit, setVidEdit] = useState(null);
  const railRef = useRef(null);
  const touch = useRef(null);
  const swiped = useRef(false);

  const safeIndex = Math.max(0, Math.min(index, photos.length - 1));
  const photo = photos[safeIndex];

  const requestClose = () => {
    if (closing) return;
    setClosing(true);
    setTimeout(onClose, 180);
  };

  const go = (d) => {
    if (!photos.length) return;
    onChangeIndex((safeIndex + d + photos.length) % photos.length);
  };

  const onTouchStart = (e) => {
    const t = e.touches[0];
    touch.current = { x: t.clientX, y: t.clientY };
    swiped.current = false;
  };
  const onTouchEnd = (e) => {
    const s0 = touch.current;
    touch.current = null;
    if (!s0) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s0.x;
    const dy = t.clientY - s0.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      swiped.current = true;
      go(dx < 0 ? 1 : -1);
    }
  };
  const tap = (d) => () => {
    if (swiped.current) {
      swiped.current = false;
      return;
    }
    go(d);
  };

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (hasSubModal || imgEdit || vidEdit) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
        if (e.key === 'Escape') e.target.blur();
        return;
      }
      if (e.key === 'Escape') {
        if (sheet) setSheet(false);
        else requestClose();
      }
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    const el = railRef.current?.querySelector('[data-active="true"]');
    if (el) el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }, [safeIndex]);

  if (typeof document === 'undefined' || !photo) return null;

  const commentCount = comments.filter((c) => c.targetId === photo.id).length;
  const locationLabel = folderName || 'Vault Lobby';

  return createPortal(
    <div className={`lb pv-lb-portal ${closing ? 'closing' : ''}`} role="dialog" aria-modal="true" aria-label="Vault media viewer">
      <div className="lb-scrim" onClick={requestClose} />
      <div className={`lb-card${sheet ? ' sheet-open' : ''}`}>
        <div className="lb-main">
          <div className="lb-bar">
            <div className="lb-title">
              <strong>{folderName || 'Private Vault'}</strong>
              <span>
                {safeIndex + 1} of {photos.length}
                {photo.size > 0 ? ` · ${fmtBytes(photo.size)}` : ''}
              </span>
            </div>
            <div className="lb-bar-r">
              <button
                type="button"
                className="icon-btn lb-more"
                onClick={() => setSheet((v) => !v)}
                aria-label="Item details and actions"
                aria-expanded={sheet}
              >
                <Icon name="more" size={20} />
              </button>
              <button type="button" className="icon-btn" onClick={requestClose} aria-label="Close viewer">
                <Icon name="close" />
              </button>
            </div>
          </div>

          <div className="lb-stage" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
            {photos.length > 1 && (photos.length <= 20 ? (
              <div className="lb-prog" aria-hidden="true">
                {photos.map((p, i) => <i key={p.id} className={i <= safeIndex ? 'on' : ''} />)}
              </div>
            ) : (
              <div className="lb-prog lb-prog-one" aria-hidden="true">
                <i className="on" style={{ width: `${((safeIndex + 1) / photos.length) * 100}%` }} />
              </div>
            ))}
            <PhotoImg
              key={photo.id}
              photo={photo}
              full
              eager
              isVaulted
              className="lb-img"
              alt={photo.caption || photo.name || 'Vault item'}
            />
            {photos.length > 1 && (
              <>
                <button
                  type="button"
                  className={`lb-zone lb-zone-prev${photo.kind === 'video' ? ' vid' : ''}`}
                  onClick={tap(-1)}
                  aria-label="Previous item"
                />
                <button
                  type="button"
                  className={`lb-zone lb-zone-next${photo.kind === 'video' ? ' vid' : ''}`}
                  onClick={tap(1)}
                  aria-label="Next item"
                />
              </>
            )}
          </div>

          {photos.length > 1 && (
            <div className="lb-rail" ref={railRef}>
              {photos.map((p, i) => (
                <button
                  key={p.id}
                  type="button"
                  data-active={i === safeIndex}
                  className={`lb-thumb ${i === safeIndex ? 'on' : ''}`}
                  onClick={() => onChangeIndex(i)}
                  aria-label={`Item ${i + 1}`}
                >
                  <PhotoImg photo={p} badge="sm" isVaulted />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="lb-sheet-scrim" onClick={() => setSheet(false)} />
        <aside className="lb-side">
          <button type="button" className="lb-sheet-handle" onClick={() => setSheet(false)} aria-label="Close details" />
          <div className="tabs" role="tablist">
            <button type="button" role="tab" aria-selected="true" className="on">
              {photo.kind === 'video' ? 'Video' : 'Photo'}
              {commentCount > 0 && <i>{commentCount}</i>}
            </button>
          </div>

          <div className="lb-panel">
            <div className="lb-meta">
              <span className="chip"><Icon name="calendar" size={14} />{fmtDate(photo.takenAt)}</span>
              {photo.size > 0 && <span className="chip"><Icon name="layers" size={14} />{fmtBytes(photo.size)}</span>}
              <span className="chip">
                <Icon name={folderName ? 'folder' : 'lobby'} size={14} />
                {locationLabel}
              </span>
              {photo.name && (
                <span className="chip pv-chip-name" title={photo.name}>
                  <Icon name={photo.kind === 'video' ? 'video' : 'image'} size={14} />
                  <span>{photo.name}</span>
                </span>
              )}
            </div>

            <input
              className="field"
              key={`${photo.id}-${photo.caption || ''}`}
              defaultValue={photo.caption || ''}
              placeholder="Add a caption"
              aria-label="Caption"
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
              onBlur={(e) => {
                const next = e.target.value.trim();
                if (next !== (photo.caption || '')) onUpdateCaption(photo.id, next);
              }}
            />

            <div className="lb-actions" role="toolbar" aria-label="Vault item actions">
              <DownloadButton photos={[photo]} className="lb-act" />
              <CopyButton photo={photo} className="lb-act" />
              {photo.kind === 'image' && (
                <button
                  type="button"
                  className="lb-act"
                  disabled={photo.pending}
                  onClick={() => { setSheet(false); setImgEdit({ id: photo.id, src: photo.src, name: photo.name }); }}
                >
                  <Icon name="crop" size={19} /><span>Edit</span>
                </button>
              )}
              {photo.kind === 'video' && (
                <button
                  type="button"
                  className="lb-act"
                  disabled={photo.pending}
                  onClick={() => { setSheet(false); setVidEdit(photo); }}
                >
                  <Icon name="rotr" size={19} /><span>Rotate</span>
                </button>
              )}
              <button
                type="button"
                className="lb-act"
                onClick={() => { setSheet(false); onEditDate([photo.id]); }}
              >
                <Icon name="calendar" size={19} /><span>Date</span>
              </button>
              <button
                type="button"
                className="lb-act"
                onClick={() => { setSheet(false); onMove([photo.id], photo.vaultFolderId || null); }}
              >
                <Icon name="folder" size={19} /><span>Move</span>
              </button>
              <button
                type="button"
                className="lb-act"
                title="Remove from Private Vault"
                onClick={() => onRestore([photo.id])}
              >
                <Icon name="unlock" size={19} /><span>Unvault</span>
              </button>
              <button
                type="button"
                className="lb-act danger"
                onClick={() => onDelete([photo.id])}
              >
                <Icon name="trash" size={19} /><span>Delete</span>
              </button>
            </div>

            <div className="lb-comments">
              <h3 className="lb-h">Comments</h3>
              <VaultCommentBox
                photoId={photo.id}
                comments={comments}
                onAdd={onAddComment}
                onDelete={onDeleteComment}
              />
            </div>
          </div>
        </aside>
      </div>

      {imgEdit && (
        <ImageEditor
          source={imgEdit.src}
          name={imgEdit.name}
          onCancel={() => setImgEdit(null)}
          onSave={(file, dim) => {
            const targetId = imgEdit.id;
            setImgEdit(null);
            onReplaceImage(targetId, file, dim);
          }}
        />
      )}

      {vidEdit && (
        <VideoRotator
          photo={vidEdit}
          onCancel={() => setVidEdit(null)}
          onSave={(payload) => {
            const targetId = vidEdit.id;
            setVidEdit(null);
            onRotateVideo(targetId, payload);
          }}
        />
      )}
    </div>,
    document.body,
  );
}
