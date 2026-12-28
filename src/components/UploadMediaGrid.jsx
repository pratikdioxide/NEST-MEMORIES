'use client';
/* Shared gallery-style multi-upload grid used everywhere uploading happens (UploadDialog & GuestUploadDialog).
   - Square All Photos-style grid with crisp cover previews
   - Top-left: vertical 3-dot button opening popover / mobile sheet for Caption, Date, Time, Undo & Remove
   - Top-right: Crop button on images (opens existing ImageEditor)
   - Bottom-left: Video duration badge (e.g. ▶ 0:42) probed automatically via loadedmetadata */
import { useEffect, useState } from 'react';
import Icon from './Icon';
import { isVideo } from '../core/media';
import { SOURCE_LABEL } from '../core/photoDate';
import { fmtDur } from '../core/utils';

export default function UploadMediaGrid({
  files,
  busy = false,
  fst = [],
  fpct = [],
  onEdit,
  onSetWhen,
  onResetWhen,
  onSetCaption,
  onRemove,
}) {
  const [menuId, setMenuId] = useState(null);
  const [durations, setDurations] = useState({});

  const active = menuId ? files.find((f) => f.id === menuId) || null : null;
  const activeIdx = active ? files.findIndex((f) => f.id === active.id) : -1;

  // Close menu if the active file was removed or upload starts
  useEffect(() => {
    if (menuId && !files.some((f) => f.id === menuId)) setMenuId(null);
  }, [files, menuId]);
  useEffect(() => {
    if (busy && menuId) setMenuId(null);
  }, [busy, menuId]);

  // Close popover on Escape
  useEffect(() => {
    if (!menuId) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMenuId(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [menuId]);

  const stateOf = (i) => (busy ? fst[i] || 'wait' : '');

  const onVideoMeta = (id, e) => {
    const dur = e?.currentTarget?.duration;
    if (Number.isFinite(dur) && dur > 0) {
      setDurations((cur) => (cur[id] === dur ? cur : { ...cur, [id]: dur }));
    }
  };

  return (
    <>
      <div className="up-grid" role="list" aria-label="Selected photos and videos">
        {files.map((f, i) => {
          const vid = isVideo(f.file);
          const st = stateOf(i);
          const pct = fpct[i] || 0;
          const dur = vid ? durations[f.id] : 0;
          const hasCap = Boolean(f.caption && f.caption.trim());
          const hasCustomDate = Boolean(f.edited);
          return (
            <div
              key={f.id}
              role="listitem"
              className={`up-tile ${st ? `is-${st}` : ''} ${menuId === f.id ? 'is-menu-open' : ''}`}
            >
              {vid ? (
                <video
                  src={`${f.url}#t=0.1`}
                  muted
                  playsInline
                  preload="metadata"
                  onLoadedMetadata={(e) => onVideoMeta(f.id, e)}
                />
              ) : (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={f.url} alt={f.file.name} draggable={false} />
              )}

              {/* Top-left: 3-dot button to open Caption, Date & Time editor */}
              <button
                type="button"
                className="up-tile-btn up-tile-dots"
                disabled={Boolean(busy)}
                aria-label={`Details for ${f.file.name}`}
                aria-expanded={menuId === f.id}
                aria-haspopup="dialog"
                title="Caption, date & time"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuId((cur) => (cur === f.id ? null : f.id));
                }}
              >
                <Icon name="moreVert" size={16} strokeWidth={2.2} />
              </button>

              {/* Top-right: Crop button for images */}
              {!vid && (
                <button
                  type="button"
                  className="up-tile-btn up-tile-crop"
                  disabled={Boolean(busy)}
                  aria-label={`Crop ${f.file.name}`}
                  title="Crop & edit"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit?.(f.id);
                  }}
                >
                  <Icon name="crop" size={15} strokeWidth={2.3} />
                </button>
              )}

              {/* Bottom-left: video duration badge */}
              {vid && (
                <span className="up-tile-dur" aria-label={dur > 0 ? `Duration ${fmtDur(dur)}` : 'Video'}>
                  <Icon name="play" size={9} strokeWidth={0} />
                  <span>{dur > 0 ? fmtDur(dur) : 'Video'}</span>
                </span>
              )}

              {/* Bottom-right: subtle indicator when caption or custom date was set */}
              {!st && (hasCap || hasCustomDate || f.pictureEdited) && (
                <span className="up-tile-meta" aria-label="Details edited" title={[f.pictureEdited ? 'Cropped' : '', hasCap ? 'Caption added' : '', hasCustomDate ? 'Date edited' : ''].filter(Boolean).join(' · ')}>
                  {hasCap ? <Icon name="chat" size={10} strokeWidth={2.4} /> : <Icon name="edit" size={10} strokeWidth={2.4} />}
                </span>
              )}

              {/* Upload progress overlay */}
              {st && (
                <div className={`up-tile-ov is-${st}`} aria-live="polite">
                  {st === 'done' && <Icon name="check" size={20} strokeWidth={3} />}
                  {st === 'fail' && <Icon name="alert" size={20} strokeWidth={2.4} />}
                  {st === 'live' && <span className="up-tile-pct">{pct}%</span>}
                  {st === 'wait' && <span className="up-tile-pct">Waiting</span>}
                </div>
              )}
              {st === 'live' && (
                <span className="up-tile-bar" style={{ width: `${pct}%` }} aria-hidden="true" />
              )}
            </div>
          );
        })}
      </div>

      {/* Caption, Date & Time sheet/popover opened by the top-left 3-dot button */}
      {active && (
        <div
          className="up-pop-wrap"
          role="dialog"
          aria-modal="true"
          aria-label={`Details for ${active.file.name}`}
          onClick={() => setMenuId(null)}
        >
          <div className="up-pop" onClick={(e) => e.stopPropagation()}>
            <div className="up-pop-head">
              <div className="up-pop-thumb">
                {isVideo(active.file) ? (
                  <video src={`${active.url}#t=0.1`} muted playsInline preload="metadata" />
                ) : (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={active.url} alt="" />
                )}
              </div>
              <div className="up-pop-title">
                <strong title={active.file.name}>{active.file.name}</strong>
                <span>
                  {active.detecting
                    ? 'Reading date…'
                    : `${active.pictureEdited ? 'Edited · ' : ''}${SOURCE_LABEL[active.source] || 'Date set'}`}
                  {isVideo(active.file) && durations[active.id] > 0 ? ` · ${fmtDur(durations[active.id])}` : ''}
                </span>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setMenuId(null)}
                aria-label="Close details"
              >
                <Icon name="close" size={18} />
              </button>
            </div>

            <div className="up-pop-body">
              <label className="lbl">
                <span>Caption (optional)</span>
                <textarea
                  className="field up-pop-cap"
                  rows={3}
                  maxLength={2000}
                  value={active.caption || ''}
                  placeholder="Write a caption for this memory…"
                  onChange={(e) => onSetCaption?.(active.id, e.target.value)}
                />
              </label>

              <div className="up-pop-when">
                <label className="lbl">
                  <span>Date</span>
                  <input
                    className="field"
                    type="date"
                    value={active.date}
                    onChange={(e) => onSetWhen?.(active.id, { date: e.target.value })}
                  />
                </label>
                <label className="lbl">
                  <span>Time</span>
                  <input
                    className="field"
                    type="time"
                    value={active.time}
                    onChange={(e) => onSetWhen?.(active.id, { time: e.target.value || '12:00' })}
                  />
                </label>
              </div>
            </div>

            <div className="up-pop-foot">
              <button
                type="button"
                className="btn btn-ghost btn-sm up-pop-rm"
                onClick={() => {
                  const rmId = active.id;
                  setMenuId(null);
                  onRemove?.(rmId);
                }}
              >
                <Icon name="trash" size={15} />Remove
              </button>
              <div className="up-pop-right">
                {active.edited && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onResetWhen?.(active.id)}
                  >
                    Undo date
                  </button>
                )}
                {!isVideo(active.file) && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      const editTarget = active.id;
                      setMenuId(null);
                      onEdit?.(editTarget);
                    }}
                  >
                    <Icon name="crop" size={14} />Crop
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={activeIdx < 0}
                  onClick={() => setMenuId(null)}
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
