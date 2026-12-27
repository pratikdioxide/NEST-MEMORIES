'use client';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import Icon from './Icon';
import PhotoImg from './PhotoImg';
import { QuickMenu, useQuickMenu } from './QuickMenu';
import VaultLightbox, { VaultDateModal } from './VaultLightbox';
import { useLibrary } from '../core/store';
import { useSession } from '../core/session';
import { confirmDialog } from '../core/confirm';
import { burnDelete, burnDeleteMany, slideSiblingsUp, snapshotSiblings } from '../core/burnShred';
import { notify } from '../core/toast';
import { downloadPhotos } from '../core/download';
import { MAX_BYTES, isImage, isVideo, isZip, uploadMany, uploadMedia } from '../core/media';
import { expandMediaFiles, formatZipStatsNote } from '../core/zipExtract.mjs';
import { detectTakenAt, makeTaken } from '../core/photoDate';
import { useSelectAll } from '../core/useSelectAll';
import { useRangeSelect } from '../core/useRangeSelect';
import { flattenVaultFolders, getFolderView, normalizeFolderName } from '../core/vaultFolders.mjs';
import { VAULT_PENDING_KEY, purgeSwThumbCache } from '../core/vaultClient';

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

function inflateVaultPhoto(p) {
  const vq = (first) => (p.ev ? `${first}v=${p.ev}` : '');
  return {
    ...p,
    vaultFolderId: p.vaultFolderId || null,
    src: `/api/media/${p.id}${vq('?')}`,
    thumb: p.th ? `/api/media/${p.id}?thumb=1${vq('&')}` : null,
  };
}

function formatFolderCounts(stats) {
  const parts = [];
  if (stats.directFolders > 0) {
    parts.push(`${stats.directFolders} ${stats.directFolders === 1 ? 'subfolder' : 'subfolders'}`);
  }
  if (stats.totalPhotos > 0) {
    parts.push(`${stats.totalPhotos} ${stats.totalPhotos === 1 ? 'item' : 'items'}`);
  }
  return parts.length ? parts.join(' · ') : 'Empty';
}

/* Shortest-column masonry layout matching PhotoGrid.jsx so Vault items keep their true aspect ratios with zero gaps. */
function dealVaultMasonry(items, cols) {
  const lanes = Array.from({ length: cols }, () => []);
  const heights = new Array(cols).fill(0);
  items.forEach((p, idx) => {
    let best = 0;
    for (let i = 1; i < cols; i++) {
      if (heights[i] < heights[best]) best = i;
    }
    lanes[best].push({ p, idx });
    const ratio = (Number(p.h) || 3) / (Number(p.w) || 4);
    heights[best] += Math.min(2.2, Math.max(0.42, ratio));
  });
  return lanes;
}

function useVaultLayout() {
  const read = () => {
    if (typeof window === 'undefined') return { cols: 5, isMobile: false };
    const w = window.innerWidth;
    return {
      cols: w >= 901 ? 5 : w >= 580 ? 3 : 2,
      isMobile: w <= 900,
    };
  };
  const [layout, setLayout] = useState(read);
  useEffect(() => {
    const onResize = () => setLayout(read());
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return layout;
}

function PinDots({ length, max = 8, error }) {
  const dots = Math.max(4, Math.min(max, Math.max(length, 4)));
  return (
    <div className={`pv-dots ${error ? 'is-err' : ''}`} aria-hidden="true">
      {Array.from({ length: dots }).map((_, i) => (
        <span key={i} className={`pv-dot ${i < length ? 'is-filled' : ''}`} />
      ))}
    </div>
  );
}

function PinKeypad({ value, onChange, onSubmit, disabled, submitLabel }) {
  const add = (d) => { if (!disabled && value.length < 8) onChange(value + d); };
  const back = () => { if (!disabled && value.length > 0) onChange(value.slice(0, -1)); };
  const clear = () => { if (!disabled) onChange(''); };

  return (
    <div className="pv-keypad" role="group" aria-label="PIN keypad">
      {DIGITS.map((d) => (
        <button key={d} type="button" className="pv-key" disabled={disabled} onClick={() => add(d)}>
          {d}
        </button>
      ))}
      <button type="button" className="pv-key pv-key-alt" disabled={disabled || !value.length} onClick={clear} aria-label="Clear PIN">
        Clear
      </button>
      <button type="button" className="pv-key" disabled={disabled} onClick={() => add('0')}>
        0
      </button>
      <button type="button" className="pv-key pv-key-alt" disabled={disabled || !value.length} onClick={back} aria-label="Delete digit">
        <Icon name="left" size={18} strokeWidth={2.2} />
      </button>
      <button
        type="button"
        className="btn btn-primary pv-key-submit"
        disabled={disabled || value.length < 4}
        onClick={onSubmit}
      >
        {submitLabel}
      </button>
    </div>
  );
}

function ChangePinModal({ onClose }) {
  const [currentPin, setCurrentPin] = useState('');
  const [nextPin, setNextPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (typeof document === 'undefined') return null;

  const cleanDigits = (v) => v.replace(/\D/g, '').slice(0, 8);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (currentPin.length < 4) { setError('Enter your current PIN.'); return; }
    if (nextPin.length < 4) { setError('New PIN must be 4 to 8 digits.'); return; }
    if (nextPin !== confirmPin) { setError('New PINs do not match.'); return; }
    setBusy(true);
    try {
      const r = await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'change-pin', currentPin, nextPin }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(d.error || 'Could not update password.');
      } else {
        notify({ key: 'vault-pin', type: 'success', title: 'Vault password updated' });
        onClose();
      }
    } catch {
      setError('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="modal pv-modal-root" role="dialog" aria-modal="true" aria-label="Change Vault password">
      <div className="lb-scrim" onClick={onClose} />
      <form className="modal-card pv-pin-modal" onSubmit={submit}>
        <div className="pv-pin-modal-head">
          <h3>Change Vault password</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" size={18} /></button>
        </div>
        <p className="card-sub">Use a 4 to 8 digit PIN. Only you can unlock your Private Vault.</p>
        <label className="lbl">
          <span>Current PIN</span>
          <input className="field" type="password" inputMode="numeric" pattern="[0-9]*" maxLength={8} value={currentPin} onChange={(e) => setCurrentPin(cleanDigits(e.target.value))} autoComplete="off" autoFocus />
        </label>
        <label className="lbl">
          <span>New PIN (4–8 digits)</span>
          <input className="field" type="password" inputMode="numeric" pattern="[0-9]*" maxLength={8} value={nextPin} onChange={(e) => setNextPin(cleanDigits(e.target.value))} autoComplete="off" />
        </label>
        <label className="lbl">
          <span>Confirm new PIN</span>
          <input className="field" type="password" inputMode="numeric" pattern="[0-9]*" maxLength={8} value={confirmPin} onChange={(e) => setConfirmPin(cleanDigits(e.target.value))} autoComplete="off" />
        </label>
        {error && <p className="pv-err" role="alert">{error}</p>}
        <div className="pv-pin-modal-foot">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Update password'}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

function VaultFolderNameModal({ mode, parentName, initialName = '', onSubmit, onClose }) {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (typeof document === 'undefined') return null;

  const title = mode === 'rename'
    ? 'Rename folder'
    : parentName
      ? 'New subfolder'
      : 'New folder';
  const subtitle = mode === 'rename'
    ? 'Choose a new name for this Vault folder.'
    : parentName
      ? `Will be created inside “${parentName}”.`
      : 'Organize private photos and videos inside your Vault.';

  const submit = async (e) => {
    e.preventDefault();
    const clean = normalizeFolderName(name);
    if (!clean) {
      setError('Enter a folder name.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const err = await onSubmit(clean);
      if (err) setError(err);
      else onClose();
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="modal pv-modal-root" role="dialog" aria-modal="true" aria-label={title}>
      <div className="lb-scrim" onClick={onClose} />
      <form className="modal-card pv-pin-modal" onSubmit={submit}>
        <div className="pv-pin-modal-head">
          <h3>{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" size={18} /></button>
        </div>
        <p className="card-sub">{subtitle}</p>
        <label className="lbl">
          <span>Folder name</span>
          <input
            className="field"
            type="text"
            maxLength={80}
            value={name}
            onChange={(e) => { setError(''); setName(e.target.value); }}
            placeholder="e.g. Personal docs, Trips…"
            autoComplete="off"
            autoFocus
          />
        </label>
        {error && <p className="pv-err" role="alert">{error}</p>}
        <div className="pv-pin-modal-foot">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !normalizeFolderName(name)}>
            {busy ? 'Saving…' : mode === 'rename' ? 'Save name' : 'Create folder'}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

function VaultMoveModal({ moveTarget, folders, photos, onMove, onCreateFolder, onClose }) {
  const isFolderMove = moveTarget.kind === 'folder';
  const excludeSubtreeOf = isFolderMove ? moveTarget.folder.id : null;
  const currentParentId = isFolderMove
    ? (moveTarget.folder.parentId || null)
    : (moveTarget.currentFolderId ?? undefined);

  const [destId, setDestId] = useState(currentParentId === undefined ? null : currentParentId);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const rows = useMemo(
    () => flattenVaultFolders(folders, photos, { excludeSubtreeOf }),
    [folders, photos, excludeSubtreeOf],
  );

  const rootCount = useMemo(() => {
    const validIds = new Set(folders.map((f) => f.id));
    return photos.filter((p) => !p.vaultFolderId || !validIds.has(p.vaultFolderId)).length;
  }, [folders, photos]);

  if (typeof document === 'undefined') return null;

  const title = isFolderMove
    ? `Move “${moveTarget.folder.name}”`
    : moveTarget.ids.length === 1
      ? 'Move item to folder'
      : `Move ${moveTarget.ids.length} items`;

  const submitMove = async () => {
    setBusy(true);
    setError('');
    try {
      const err = await onMove(destId);
      if (err) setError(err);
      else onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleQuickCreate = async (e) => {
    e.preventDefault();
    const clean = normalizeFolderName(newName);
    if (!clean) return;
    setBusy(true);
    setError('');
    try {
      const created = await onCreateFolder(clean, destId);
      if (created?.error) {
        setError(created.error);
      } else if (created?.folder) {
        setDestId(created.folder.id);
        setNewName('');
        setCreating(false);
      }
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="modal pv-modal-root" role="dialog" aria-modal="true" aria-label={title}>
      <div className="lb-scrim" onClick={onClose} />
      <div className="modal-card pv-move-modal">
        <div className="pv-pin-modal-head">
          <h3>{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" size={18} /></button>
        </div>
        <p className="card-sub">
          {isFolderMove
            ? 'Choose a parent folder, or place it at the top level of your Vault.'
            : 'Choose a folder, or move to Lobby (not inside any folder).'}
        </p>

        <div className="pv-move-list" role="radiogroup" aria-label="Destination folder">
          <button
            type="button"
            role="radio"
            aria-checked={destId === null}
            className={`pv-move-row ${destId === null ? 'is-on' : ''}`}
            onClick={() => setDestId(null)}
          >
            <span className="pv-move-ico"><Icon name="lobby" size={16} /></span>
            <span className="pv-move-lbl">
              <strong>{isFolderMove ? 'Vault (top level)' : 'Lobby'}</strong>
              <small>{isFolderMove ? 'Show in top Folders section' : `${rootCount} ${rootCount === 1 ? 'item' : 'items'} · No folder`}</small>
            </span>
            {destId === null && <span className="pv-move-chk"><Icon name="check" size={15} strokeWidth={2.6} /></span>}
          </button>

          {rows.map(({ folder, depth, disabled, stats }) => {
            const on = destId === folder.id;
            return (
              <button
                key={folder.id}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={disabled}
                className={`pv-move-row ${on ? 'is-on' : ''} ${disabled ? 'is-disabled' : ''}`}
                style={{ paddingLeft: `${12 + Math.min(depth, 5) * 18}px` }}
                onClick={() => !disabled && setDestId(folder.id)}
              >
                <span className="pv-move-ico"><Icon name="folder" size={16} /></span>
                <span className="pv-move-lbl">
                  <strong>{folder.name}</strong>
                  <small>{formatFolderCounts(stats)}</small>
                </span>
                {on && <span className="pv-move-chk"><Icon name="check" size={15} strokeWidth={2.6} /></span>}
              </button>
            );
          })}
        </div>

        {creating ? (
          <form className="pv-move-new" onSubmit={handleQuickCreate}>
            <input
              className="field"
              type="text"
              maxLength={80}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={destId ? 'New subfolder name…' : 'New folder name…'}
              autoFocus
            />
            <button type="submit" className="btn btn-primary btn-xs" disabled={busy || !normalizeFolderName(newName)}>Add</button>
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => { setCreating(false); setNewName(''); }}>Cancel</button>
          </form>
        ) : (
          <button type="button" className="pv-move-new-trigger" onClick={() => setCreating(true)}>
            <Icon name="plus" size={14} />
            <span>{destId ? 'New subfolder inside selected' : 'New folder'}</span>
          </button>
        )}

        {error && <p className="pv-err" role="alert">{error}</p>}
        <div className="pv-pin-modal-foot">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={submitMove}>
            {busy ? 'Moving…' : 'Move here'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function FolderCover({ covers }) {
  if (!covers || !covers.length) {
    return (
      <div className="pv-folder-cover is-empty" aria-hidden="true">
        <Icon name="folder" size={26} strokeWidth={1.8} />
      </div>
    );
  }
  if (covers.length === 1) {
    const p = covers[0];
    return (
      <div className="pv-folder-cover is-one" aria-hidden="true">
        <PhotoImg photo={p} badge="none" isVaulted />
      </div>
    );
  }
  const tiles = covers.slice(0, 4);
  return (
    <div className={`pv-folder-cover is-grid n-${tiles.length}`} aria-hidden="true">
      {tiles.map((p) => (
        <span key={p.id} className="pv-folder-cell">
          <PhotoImg photo={p} badge="none" isVaulted />
        </span>
      ))}
    </div>
  );
}

/* Smart viewport-aware folder 3-dot dropdown: measures open space around the trigger
   and opens on whichever vertical & horizontal side has more room, clamped inside the viewport. */
function VaultFolderSmartMenu({
  folder,
  anchorEl,
  onClose,
  onNewSubfolder,
  onRename,
  onMove,
  onDelete,
}) {
  const menuRef = useRef(null);
  const [pos, setPos] = useState(null);

  useLayoutEffect(() => {
    if (!anchorEl) return undefined;
    const place = () => {
      const anchor = anchorEl.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (anchor.width === 0 && anchor.height === 0) {
        onClose();
        return;
      }
      if (anchor.bottom < 0 || anchor.top > vh) {
        onClose();
        return;
      }
      const el = menuRef.current;
      const mw = el?.offsetWidth || 184;
      const mh = el?.offsetHeight || 196;
      const pad = 12;
      const gap = 6;

      const leftBound = vw >= 901 ? 256 : pad;
      const rightBound = vw >= 901 ? vw - 104 : vw - pad;
      const topBound = vw <= 900 ? 64 : pad;
      const bottomBound = vw <= 900 ? vh - 96 : vh - pad;

      const spaceBelow = bottomBound - anchor.bottom - gap;
      const spaceAbove = anchor.top - topBound - gap;
      const openUp = spaceAbove > spaceBelow;

      const spaceRight = rightBound - anchor.left;
      const spaceLeft = anchor.right - leftBound;
      const openRight = spaceRight >= spaceLeft;

      let top = openUp ? anchor.top - mh - gap : anchor.bottom + gap;
      let left = openRight ? anchor.left : anchor.right - mw;

      top = Math.max(pad, Math.min(Math.max(pad, vh - mh - pad), top));
      left = Math.max(pad, Math.min(Math.max(pad, vw - mw - pad), left));

      setPos({
        top: Math.round(top),
        left: Math.round(left),
        sideY: openUp ? 'top' : 'bottom',
        sideX: openRight ? 'right' : 'left',
        origin: `${openUp ? 'bottom' : 'top'} ${openRight ? 'left' : 'right'}`,
      });
    };

    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, { passive: true, capture: true });
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchorEl, onClose]);

  if (typeof document === 'undefined' || !folder || !anchorEl) return null;

  return createPortal(
    <div
      ref={menuRef}
      className="pv-more-menu pv-folder-menu pv-folder-menu-smart"
      role="menu"
      aria-label={`Options for ${folder.name}`}
      data-side-y={pos?.sideY || 'bottom'}
      data-side-x={pos?.sideX || 'left'}
      style={pos
        ? { top: `${pos.top}px`, left: `${pos.left}px`, transformOrigin: pos.origin }
        : { top: '-9999px', left: '-9999px', visibility: 'hidden' }}
    >
      <button
        type="button"
        role="menuitem"
        className="pv-menu-item"
        onClick={() => onNewSubfolder(folder)}
      >
        <Icon name="plus" size={15} /><span>New subfolder</span>
      </button>
      <button
        type="button"
        role="menuitem"
        className="pv-menu-item"
        onClick={() => onRename(folder)}
      >
        <Icon name="edit" size={15} /><span>Rename</span>
      </button>
      <button
        type="button"
        role="menuitem"
        className="pv-menu-item"
        onClick={() => onMove(folder)}
      >
        <Icon name="folder" size={15} /><span>Move to…</span>
      </button>
      <hr className="pv-menu-sep" />
      <button
        type="button"
        role="menuitem"
        className="pv-menu-item is-danger"
        onClick={() => onDelete(folder)}
      >
        <Icon name="trash" size={15} /><span>Delete folder</span>
      </button>
    </div>,
    document.body,
  );
}

/* Bottom-floating selection bar for Private Vault (desktop & mobile) */
function VaultSelDock({
  count,
  allOn,
  busy,
  onToggleAll,
  onClose,
  onMove,
  onDate,
  onDownload,
  onRestore,
  onDelete,
}) {
  if (typeof document === 'undefined' || !count) return null;

  return createPortal(
    <div className="pv-sel-dock" role="region" aria-label="Vault selection actions">
      <div className="pv-sel-bar">
        <div className="pv-sel-head">
          <button
            type="button"
            className="pv-sel-x"
            onClick={onClose}
            aria-label="Cancel selection"
          >
            <Icon name="close" size={16} strokeWidth={2.3} />
          </button>
          <strong className="pv-sel-count">{count} selected</strong>
          <button
            type="button"
            className="btn btn-ghost btn-xs pv-sel-all"
            onClick={onToggleAll}
          >
            {allOn ? 'Clear' : 'Select all'}
          </button>
        </div>

        <span className="pv-sel-sep" aria-hidden="true" />

        <div className="pv-sel-acts">
          <button
            type="button"
            className="btn btn-primary btn-sm pv-sel-act pv-sel-primary"
            disabled={busy}
            onClick={onMove}
          >
            <Icon name="folder" size={16} /><span>Move to</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm pv-sel-act"
            disabled={busy}
            onClick={onDate}
          >
            <Icon name="calendar" size={16} /><span>Date</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm pv-sel-act"
            onClick={onDownload}
          >
            <Icon name="download" size={16} /><span>Download</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm pv-sel-act"
            disabled={busy}
            onClick={onRestore}
          >
            <Icon name="unlock" size={16} /><span>Unvault</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm pv-sel-act pv-sel-danger"
            disabled={busy}
            onClick={onDelete}
          >
            <Icon name="trash" size={16} /><span>Delete</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function VaultTab({ embedded = false, onCountChange, headerSlotEl = null, mobileHeaderSlotEl = null }) {
  const me = useSession();
  const { refresh } = useLibrary();
  const { cols, isMobile } = useVaultLayout();
  const qm = useQuickMenu();

  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState({ hasPin: false, unlocked: false, count: 0, expiresAt: null });
  const [photos, setPhotos] = useState([]);
  const [folders, setFolders] = useState([]);
  const [comments, setComments] = useState([]);
  const [currentFolderId, setCurrentFolderId] = useState(null);
  const [pin, setPin] = useState('');
  const [setupStep, setSetupStep] = useState('create'); // 'create' | 'confirm'
  const [firstPin, setFirstPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [viewerIndex, setViewerIndex] = useState(null);
  const [changePinOpen, setChangePinOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [openFolderMenu, setOpenFolderMenu] = useState(null); // { folder, anchorEl } | null
  const [folderModal, setFolderModal] = useState(null); // { mode: 'create'|'rename', parentId, parentName, folder? }
  const [moveTarget, setMoveTarget] = useState(null); // { kind: 'photos', ids, currentFolderId } | { kind: 'folder', folder }
  const [dateModalIds, setDateModalIds] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null); // { mode?: 'extract'|'upload', zipName?, currentName?, total, done, pct }
  const [dragOver, setDragOver] = useState(false);

  const pinInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const headerActionsRef = useRef(null);
  const zipAbortRef = useRef(null);

  useEffect(() => () => { zipAbortRef.current?.abort(); }, []);

  const reportCount = useCallback((n) => {
    if (typeof onCountChange === 'function') onCountChange(Number(n || 0));
  }, [onCountChange]);

  const loadVault = useCallback(async () => {
    try {
      const r = await fetch('/api/vault', { cache: 'no-store' });
      if (!r.ok) throw new Error('load');
      const d = await r.json();
      const cnt = Number(d.count || 0);
      setStatus({ hasPin: Boolean(d.hasPin), unlocked: Boolean(d.unlocked), count: cnt, expiresAt: d.expiresAt || null });
      setPhotos((d.photos || []).map(inflateVaultPhoto));
      setFolders(Array.isArray(d.folders) ? d.folders : []);
      setComments(Array.isArray(d.comments) ? d.comments : []);
      reportCount(cnt);
    } catch {
      setError('Could not load Private Vault.');
    } finally {
      setLoading(false);
    }
  }, [reportCount]);

  useEffect(() => { loadVault(); }, [loadVault]);

  // Close popovers & dropdowns on outside click or Escape
  useEffect(() => {
    if (!infoOpen && !menuOpen && !openFolderMenu) return undefined;
    const onDown = (e) => {
      if (headerActionsRef.current && !headerActionsRef.current.contains(e.target)) {
        setInfoOpen(false);
        setMenuOpen(false);
      }
      if (
        openFolderMenu
        && !e.target.closest?.('.pv-folder-menu-wrap')
        && !e.target.closest?.('.pv-folder-menu-smart')
      ) {
        setOpenFolderMenu(null);
      }
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setInfoOpen(false);
        setMenuOpen(false);
        setOpenFolderMenu(null);
      }
    };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [infoOpen, menuOpen, openFolderMenu]);

  // Auto-lock right when the 15-minute unlock cookie expires.
  useEffect(() => {
    if (!status.unlocked || !status.expiresAt) return undefined;
    const ms = Math.max(1000, status.expiresAt - Date.now() + 500);
    const t = setTimeout(() => {
      setStatus((s) => ({ ...s, unlocked: false, expiresAt: null }));
      setPhotos([]);
      setFolders([]);
      setComments([]);
      setCurrentFolderId(null);
      setSelected(new Set());
      setViewerIndex(null);
      setInfoOpen(false);
      setMenuOpen(false);
      notify({ key: 'vault-lock', type: 'info', title: 'Private Vault locked automatically' });
    }, Math.min(ms, 2147483000));
    return () => clearTimeout(t);
  }, [status.unlocked, status.expiresAt]);

  // Flush any items queued to move into Vault before PIN setup completed.
  const flushPendingMoves = useCallback(async () => {
    try {
      const raw = sessionStorage.getItem(VAULT_PENDING_KEY);
      if (!raw) return;
      sessionStorage.removeItem(VAULT_PENDING_KEY);
      const ids = JSON.parse(raw);
      if (!Array.isArray(ids) || !ids.length) return;
      const r = await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add', ids }),
      });
      if (r.ok) {
        const d = await r.json().catch(() => ({}));
        purgeSwThumbCache();
        await refresh();
        await loadVault();
        if (d.count > 0) {
          notify({ key: 'vault-ok', type: 'success', title: d.count === 1 ? 'Moved to Private Vault' : `${d.count} items moved to Private Vault` });
        }
      }
    } catch {
      // ignore
    }
  }, [loadVault, refresh]);

  const handleSetupSubmit = useCallback(async () => {
    setError('');
    if (pin.length < 4) { setError('Enter at least 4 digits.'); return; }
    if (setupStep === 'create') {
      setFirstPin(pin);
      setPin('');
      setSetupStep('confirm');
      return;
    }
    if (pin !== firstPin) {
      setError('PINs do not match. Try again.');
      setPin('');
      setFirstPin('');
      setSetupStep('create');
      return;
    }
    setBusy(true);
    try {
      const r = await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'setup', pin }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(d.error || 'Could not create PIN.');
        setPin('');
        setSetupStep('create');
      } else {
        const cnt = Number(d.count || 0);
        setStatus({ hasPin: true, unlocked: true, count: cnt, expiresAt: d.expiresAt || null });
        setPhotos((d.photos || []).map(inflateVaultPhoto));
        setFolders(Array.isArray(d.folders) ? d.folders : []);
        setComments(Array.isArray(d.comments) ? d.comments : []);
        reportCount(cnt);
        setPin('');
        setFirstPin('');
        notify({ key: 'vault-pin', type: 'success', title: 'Private Vault PIN created' });
        await flushPendingMoves();
      }
    } catch {
      setError('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  }, [pin, setupStep, firstPin, flushPendingMoves, reportCount]);

  const handleUnlockSubmit = useCallback(async () => {
    setError('');
    if (pin.length < 4) { setError('Enter your 4–8 digit PIN.'); return; }
    setBusy(true);
    try {
      const r = await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'unlock', pin }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(d.error || 'Incorrect PIN.');
        setPin('');
      } else {
        const cnt = Number(d.count || 0);
        setStatus({ hasPin: true, unlocked: true, count: cnt, expiresAt: d.expiresAt || null });
        setPhotos((d.photos || []).map(inflateVaultPhoto));
        setFolders(Array.isArray(d.folders) ? d.folders : []);
        setComments(Array.isArray(d.comments) ? d.comments : []);
        reportCount(cnt);
        setPin('');
      }
    } catch {
      setError('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  }, [pin, reportCount]);

  // Allow keyboard numeric entry on the locked / setup gate
  useEffect(() => {
    if (loading || status.unlocked || changePinOpen) return undefined;
    const onKey = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (/^\d$/.test(e.key)) {
        e.preventDefault();
        setError('');
        setPin((p) => (p.length < 8 ? p + e.key : p));
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        setPin((p) => p.slice(0, -1));
      } else if (e.key === 'Enter' && pin.length >= 4 && !busy) {
        e.preventDefault();
        if (status.hasPin) handleUnlockSubmit();
        else handleSetupSubmit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [loading, status.unlocked, status.hasPin, changePinOpen, pin.length, busy, handleUnlockSubmit, handleSetupSubmit]);

  const view = useMemo(
    () => getFolderView(folders, photos, currentFolderId),
    [folders, photos, currentFolderId],
  );

  const visibleItems = view.items;
  const visibleOrder = useMemo(() => visibleItems.map((p) => p.id), [visibleItems]);
  const masonryLanes = useMemo(() => dealVaultMasonry(visibleItems, cols), [visibleItems, cols]);

  const commentCountMap = useMemo(() => {
    const map = new Map();
    for (const c of comments) {
      map.set(c.targetId, (map.get(c.targetId) || 0) + 1);
    }
    return map;
  }, [comments]);

  const range = useRangeSelect({ order: visibleOrder, sel: selected, setSel: setSelected });

  const stopSelecting = useCallback(() => {
    setSelected(new Set());
    range.forget();
  }, [range]);

  // Ctrl+A / Cmd+A selects all visible items in current folder/Lobby; Escape clears selection
  useSelectAll({
    enabled: status.unlocked && visibleItems.length > 0 && viewerIndex === null && !changePinOpen && !folderModal && !moveTarget && !dateModalIds,
    selecting: selected.size > 0,
    onSelectAll: () => setSelected(new Set(visibleOrder)),
    onEscape: stopSelecting,
  });

  // If the open folder was deleted elsewhere, fall back cleanly to Vault root
  useEffect(() => {
    if (currentFolderId && !view.currentFolder) {
      setCurrentFolderId(null);
    }
  }, [currentFolderId, view.currentFolder]);

  // Keep viewerIndex clamped when items change
  useEffect(() => {
    if (viewerIndex !== null && visibleItems.length === 0) {
      setViewerIndex(null);
    } else if (viewerIndex !== null && viewerIndex >= visibleItems.length) {
      setViewerIndex(visibleItems.length - 1);
    }
  }, [viewerIndex, visibleItems.length]);

  const openFolder = (folderId) => {
    setCurrentFolderId(folderId || null);
    stopSelecting();
    setViewerIndex(null);
    setOpenFolderMenu(null);
  };

  const lockNow = async () => {
    setMenuOpen(false);
    setInfoOpen(false);
    setBusy(true);
    try {
      await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'lock' }),
      });
    } finally {
      setStatus((s) => ({ ...s, unlocked: false, expiresAt: null }));
      setPhotos([]);
      setFolders([]);
      setComments([]);
      setCurrentFolderId(null);
      stopSelecting();
      setViewerIndex(null);
      setBusy(false);
    }
  };

  /* Direct upload into Private Vault (current folder or Lobby when at root) */
  const handleDirectUpload = async (fileList) => {
    if (uploadProgress) return;
    const raw = [...(fileList || [])].filter(Boolean);
    if (!raw.length) return;
    const hasZip = raw.some((f) => isZip(f));
    if (!hasZip && !raw.some((f) => isImage(f) || isVideo(f))) {
      notify({ key: 'vault-up', type: 'error', title: 'Only photos, videos, and .zip archives can be added.' });
      return;
    }

    const valid = [];
    const controller = new AbortController();
    zipAbortRef.current = controller;

    try {
      if (hasZip) {
        setUploadProgress({
          mode: 'extract',
          zipName: raw.find((f) => isZip(f))?.name || 'archive.zip',
          currentName: 'Reading archive…',
          done: 0,
          total: 0,
          pct: 8,
        });
      }
      const stats = await expandMediaFiles(raw, {
        isDirectMedia: (f) => isImage(f) || isVideo(f),
        maxFiles: 60,
        existingCount: 0,
        maxBytes: MAX_BYTES,
        signal: controller.signal,
        onProgress: (p) => {
          const pct = p.total > 0 ? Math.min(100, Math.round((p.done / p.total) * 100)) : 8;
          setUploadProgress({ mode: 'extract', zipName: p.zipName, currentName: p.currentName, done: p.done, total: p.total, pct });
        },
        onFile: (f) => { valid.push(f); },
      });
      const note = formatZipStatsNote(stats, 60);
      if (stats.cancelled) {
        notify({ key: 'vault-up-skip', type: 'info', title: 'Extraction stopped', text: valid.length ? `Uploading ${valid.length} extracted item${valid.length === 1 ? '' : 's'}.` : '' });
      } else if (note) {
        notify({ key: 'vault-up-skip', type: stats.zipErrors.length && !valid.length ? 'error' : 'info', title: stats.zipErrors.length && !valid.length ? 'Couldn’t read ZIP' : 'Some files skipped', text: note });
      }
      if (!valid.length) {
        if (!note && !stats.cancelled) {
          notify({ key: 'vault-up', type: 'error', title: hasZip ? 'No photos or videos found in this .zip file.' : 'Only photos, videos, and .zip archives can be added.' });
        }
        setUploadProgress(null);
        return;
      }
    } catch (e) {
      notify({ key: 'vault-up', type: 'error', title: e?.message || 'Could not read those files.' });
      setUploadProgress(null);
      return;
    } finally {
      if (zipAbortRef.current === controller) zipAbortRef.current = null;
    }

    const targetFolderId = view.currentFolderId;
    const states = valid.map(() => 'wait');
    const pcts = valid.map(() => 0);
    const updateBar = () => {
      const done = states.filter((x) => x === 'done' || x === 'fail').length;
      const pct = Math.min(100, Math.round(valid.reduce((acc, _, i) => acc + (states[i] === 'done' || states[i] === 'fail' ? 100 : pcts[i]), 0) / valid.length));
      setUploadProgress({ total: valid.length, done, pct });
    };
    updateBar();

    try {
      const takenList = await Promise.all(valid.map((f) => detectTakenAt(f).catch(() => null)));
      const res = await uploadMany(valid, {
        vault: true,
        onState: (i, st) => { states[i] = st; updateBar(); },
        onPct: (i, p) => { pcts[i] = p; updateBar(); },
      });

      const items = [];
      let lastErr = '';
      res.forEach((r, i) => {
        if (r.ok) {
          const dt = takenList[i];
          const takenAt = dt?.date ? makeTaken(dt.date, dt.time || '12:00') : new Date().toISOString();
          items.push({ ...r.value, takenAt, caption: '' });
        } else {
          lastErr = r.error || 'Upload failed.';
        }
      });

      if (!items.length) {
        notify({ key: 'vault-up', type: 'error', title: 'Could not add photos', text: lastErr || 'Please try again.' });
        return;
      }

      const saveRes = await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'upload', folderId: targetFolderId, items }),
      });
      const d = await saveRes.json().catch(() => ({}));
      if (!saveRes.ok) {
        notify({ key: 'vault-up', type: 'error', title: d.error || 'Could not save to Vault.' });
        return;
      }

      const added = (d.photos || []).map(inflateVaultPhoto);
      if (added.length) {
        setPhotos((prev) => [...added, ...prev]);
        setStatus((s) => {
          const nextCount = s.count + added.length;
          reportCount(nextCount);
          return { ...s, count: nextCount };
        });
        notify({
          key: 'vault-up-ok',
          type: 'success',
          title: added.length === 1 ? 'Added to Private Vault' : `${added.length} items added to Private Vault`,
          text: view.currentFolder ? `Saved inside “${view.currentFolder.name}”.` : 'Saved in Vault Lobby.',
        });
      }
    } catch {
      notify({ key: 'vault-up', type: 'error', title: 'Upload failed. Please try again.' });
    } finally {
      setUploadProgress(null);
    }
  };

  /* Folder CRUD */
  const createFolderAction = async (name, parentId = null) => {
    try {
      const r = await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create-folder', name, parentId }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) return { error: d.error || 'Could not create folder.' };
      if (d.folder) {
        setFolders((prev) => [...prev, d.folder]);
        notify({ key: 'vault-folder', type: 'success', title: `Folder “${d.folder.name}” created` });
      }
      return d;
    } catch {
      return { error: 'Could not reach the server.' };
    }
  };

  const renameFolderAction = async (id, name) => {
    try {
      const r = await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rename-folder', id, name }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) return d.error || 'Could not rename folder.';
      if (d.folder) {
        setFolders((prev) => prev.map((f) => (f.id === d.folder.id ? d.folder : f)));
        notify({ key: 'vault-folder', type: 'success', title: 'Folder renamed' });
      }
      return null;
    } catch {
      return 'Could not reach the server.';
    }
  };

  const deleteFolderAction = async (folder) => {
    setOpenFolderMenu(null);
    const parent = folder.parentId ? folders.find((f) => f.id === folder.parentId) : null;
    const destLabel = parent ? `“${parent.name}”` : 'Vault Lobby';
    const ok = await confirmDialog({
      title: `Delete folder “${folder.name}”?`,
      text: `Any photos, videos, and subfolders inside will safely move to ${destLabel}. Nothing will be deleted.`,
      confirmLabel: 'Delete folder',
      danger: true,
      icon: 'trash',
    });
    if (!ok) return;

    setBusy(true);
    try {
      const r = await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete-folder', id: folder.id }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        notify({ key: 'vault-err', type: 'error', title: d.error || 'Could not delete folder.' });
        return;
      }
      const nextParent = d.movedToParentId || null;
      setFolders((prev) => prev
        .filter((f) => f.id !== folder.id)
        .map((f) => (f.parentId === folder.id ? { ...f, parentId: nextParent } : f)));
      setPhotos((prev) => prev.map((p) => (p.vaultFolderId === folder.id ? { ...p, vaultFolderId: nextParent } : p)));
      if (currentFolderId === folder.id) setCurrentFolderId(nextParent);
      notify({ key: 'vault-folder', type: 'success', title: `Deleted “${folder.name}”`, text: `Contents moved to ${destLabel}.` });
    } finally {
      setBusy(false);
    }
  };

  const handleMoveSubmit = async (destFolderId) => {
    if (!moveTarget) return null;
    try {
      if (moveTarget.kind === 'folder') {
        const r = await fetch('/api/vault', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'move-folder', id: moveTarget.folder.id, parentId: destFolderId }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) return d.error || 'Could not move folder.';
        if (d.folder) {
          setFolders((prev) => prev.map((f) => (f.id === d.folder.id ? d.folder : f)));
          const destName = destFolderId ? folders.find((f) => f.id === destFolderId)?.name : null;
          notify({
            key: 'vault-move',
            type: 'success',
            title: destName ? `Moved “${d.folder.name}” into “${destName}”` : `Moved “${d.folder.name}” to Vault top level`,
          });
        }
        return null;
      }

      const ids = [...moveTarget.ids];
      const r = await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'move-photos', ids, folderId: destFolderId }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) return d.error || 'Could not move items.';
      const movedSet = new Set(d.ids || ids);
      setPhotos((prev) => prev.map((p) => (movedSet.has(p.id) ? { ...p, vaultFolderId: d.folderId || null } : p)));
      stopSelecting();
      const destName = destFolderId ? folders.find((f) => f.id === destFolderId)?.name : 'Vault Lobby';
      notify({
        key: 'vault-move',
        type: 'success',
        title: movedSet.size === 1 ? `Moved to ${destName || 'folder'}` : `${movedSet.size} items moved to ${destName || 'folder'}`,
      });
      return null;
    } catch {
      return 'Could not reach the server.';
    }
  };

  /* Photo & video edits inside Private Vault */
  const handleUpdateCaption = async (id, caption) => {
    setPhotos((prev) => prev.map((p) => (p.id === id ? { ...p, caption } : p)));
    try {
      const r = await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update-photo', id, caption }),
      });
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.photo) {
        setPhotos((prev) => prev.map((p) => (p.id === id ? inflateVaultPhoto(d.photo) : p)));
      }
    } catch {
      // ignore
    }
  };

  const handleSaveDates = async ({ ids, date, time, caption }) => {
    try {
      if (date) {
        const r = await fetch('/api/vault', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'update-dates', ids, date, time }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) return d.error || 'Could not update date.';
        if (Array.isArray(d.photos)) {
          const map = new Map(d.photos.map((x) => [x.id, inflateVaultPhoto(x)]));
          setPhotos((prev) => prev.map((p) => map.get(p.id) || p));
        }
      }
      if (caption !== undefined && ids.length === 1) {
        await handleUpdateCaption(ids[0], caption);
      }
      notify({ key: 'vault-date', type: 'success', title: ids.length === 1 ? 'Details updated' : `Updated ${ids.length} items` });
      return null;
    } catch {
      return 'Could not reach the server.';
    }
  };

  const handleReplaceImage = (id, file, dim) => {
    const old = photos.find((p) => p.id === id);
    if (!old) return;
    const local = URL.createObjectURL(file);
    setPhotos((prev) => prev.map((p) => (p.id === id ? { ...p, src: local, thumb: local, w: dim.w, h: dim.h, pending: true } : p)));
    uploadMedia(file, undefined, { preferB2: false })
      .then(async (uploaded) => {
        const r = await fetch('/api/vault', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'replace-image',
            id,
            tgMsgId: uploaded.tgMsgId,
            thumbMsgId: uploaded.thumbMsgId,
            mime: uploaded.mime,
            size: uploaded.size,
            w: uploaded.w,
            h: uploaded.h,
          }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.photo) throw new Error(d.error || 'save');
        setPhotos((prev) => prev.map((p) => (p.id === id ? inflateVaultPhoto(d.photo) : p)));
        notify({ key: 'img-edit', type: 'success', title: 'Photo updated' });
      })
      .catch(() => {
        setPhotos((prev) => prev.map((p) => (p.id === id ? { ...old, pending: false } : p)));
        notify({ key: 'img-edit', type: 'error', title: 'Couldn’t save the edit', text: 'The original photo is back. Try again.' });
      })
      .finally(() => setTimeout(() => URL.revokeObjectURL(local), 4000));
  };

  const handleRotateVideo = (id, { degrees, localThumb, w, h }) => {
    const old = photos.find((p) => p.id === id);
    if (!old) return;
    setPhotos((prev) => prev.map((p) => (
      p.id === id
        ? { ...p, thumb: localThumb || p.thumb || null, w, h, pending: true, pendingLabel: 'Rotating & saving video…' }
        : p
    )));
    fetch(`/api/media/${encodeURIComponent(id)}/rotate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ degrees }),
    })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok || !data?.ok) throw new Error(data?.error || 'Could not rotate this video.');
        return data;
      })
      .then((data) => {
        setPhotos((prev) => prev.map((p) => {
          if (p.id !== id) return p;
          const next = {
            ...p,
            size: data.size ?? p.size,
            w: data.w ?? p.w,
            h: data.h ?? p.h,
            duration: data.duration ?? p.duration,
            mime: data.mime ?? p.mime,
            name: data.name ?? p.name,
            ev: data.ev || Date.now(),
            th: data.thumbMsgId ? 1 : p.th,
            pending: false,
            pendingLabel: '',
          };
          return inflateVaultPhoto(next);
        }));
        notify({ key: 'vid-rot', type: 'success', title: 'Video rotated' });
      })
      .catch((err) => {
        setPhotos((prev) => prev.map((p) => (p.id === id ? { ...old, pending: false, pendingLabel: '' } : p)));
        notify({ key: 'vid-rot', type: 'error', title: 'Couldn’t rotate the video', text: err?.message || 'The original video is back. Try again.' });
      })
      .finally(() => {
        if (localThumb) setTimeout(() => URL.revokeObjectURL(localThumb), 4000);
      });
  };

  const handleAddComment = async (photoId, text) => {
    try {
      const r = await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add-comment', photoId, text }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.comment) {
        notify({ key: 'vault-c', type: 'error', title: d.error || 'Could not add note.' });
        return false;
      }
      setComments((prev) => [...prev, d.comment]);
      return true;
    } catch {
      notify({ key: 'vault-c', type: 'error', title: 'Could not reach the server.' });
      return false;
    }
  };

  const handleUpdateComment = async (commentId, text) => {
    const prevList = comments;
    setComments((cur) => cur.map((c) => (c.id === commentId ? { ...c, text } : c)));
    try {
      const r = await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update-comment', id: commentId, text }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.comment) {
        setComments(prevList);
        notify({ key: 'vault-c', type: 'error', title: d.error || 'Could not update note.' });
        return false;
      }
      setComments((cur) => cur.map((c) => (c.id === commentId ? d.comment : c)));
      return true;
    } catch {
      setComments(prevList);
      notify({ key: 'vault-c', type: 'error', title: 'Could not reach the server.' });
      return false;
    }
  };

  const handleDeleteComment = async (commentId, el) => {
    try {
      const r = await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete-comment', id: commentId }),
      });
      if (!r.ok) {
        notify({ key: 'vault-c', type: 'error', title: 'Could not delete note', text: 'Nothing was removed. Try again.' });
        return false;
      }
      const snap = el ? snapshotSiblings(el) : null;
      if (el) await burnDelete(el);
      setComments((cur) => cur.filter((c) => c.id !== commentId));
      if (snap) requestAnimationFrame(() => slideSiblingsUp(snap));
      return true;
    } catch {
      notify({ key: 'vault-c', type: 'error', title: 'Could not delete note', text: 'Could not reach the server.' });
      return false;
    }
  };

  const restoreIds = async (ids) => {
    const clean = [...ids];
    if (!clean.length) return;
    setBusy(true);
    try {
      const r = await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'remove', ids: clean }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        notify({ key: 'vault-err', type: 'error', title: d.error || 'Could not remove from Vault.' });
        return;
      }
      const gone = new Set(clean);
      setPhotos((prev) => prev.filter((p) => !gone.has(p.id)));
      setComments((prev) => prev.filter((c) => !gone.has(c.targetId)));
      setStatus((s) => {
        const nextCount = Math.max(0, s.count - (d.count || clean.length));
        reportCount(nextCount);
        return { ...s, count: nextCount };
      });
      stopSelecting();
      await refresh();
      notify({
        key: 'vault-restored',
        type: 'success',
        title: clean.length === 1 ? 'Removed from Private Vault' : `${clean.length} items removed from Private Vault`,
        text: 'Restored back to your library.',
      });
    } finally {
      setBusy(false);
    }
  };

  const deleteIds = async (ids) => {
    const clean = [...ids];
    if (!clean.length) return;
    const ok = await confirmDialog({
      title: `Move ${clean.length === 1 ? 'this item' : `${clean.length} items`} to Recently deleted?`,
      text: 'It will leave your Private Vault and stay in Recently deleted for 30 days.',
      confirmLabel: 'Delete',
      danger: true,
      icon: 'trash',
    });
    if (!ok) return;
    setBusy(true);
    try {
      const r = await fetch('/api/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete', ids: clean }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        notify({ key: 'vault-err', type: 'error', title: d.error || 'Could not delete.' });
        return;
      }
      const els = [];
      for (const id of clean) {
        const esc = window.CSS?.escape ? CSS.escape(String(id)) : String(id).replace(/["\\]/g, '\\$&');
        const media = document.querySelector(`[data-photo-id="${esc}"]`);
        const card = media?.closest('.pv-masonry-tile') || media;
        if (card) els.push(card);
      }
      const snap = els.length ? snapshotSiblings(els) : null;
      if (els.length) await burnDeleteMany(els, { bumpBin: true });
      const gone = new Set(clean);
      setPhotos((prev) => prev.filter((p) => !gone.has(p.id)));
      setComments((prev) => prev.filter((c) => !gone.has(c.targetId)));
      if (snap) requestAnimationFrame(() => slideSiblingsUp(snap));
      setStatus((s) => {
        const nextCount = Math.max(0, s.count - (d.count || clean.length));
        reportCount(nextCount);
        return { ...s, count: nextCount };
      });
      stopSelecting();
      await refresh();
      notify({ key: 'vault-del', type: 'success', title: 'Moved to Recently deleted' });
    } finally {
      setBusy(false);
    }
  };

  const rootCls = `pv-page ${embedded ? 'pv-embedded' : ''}`;

  if (loading) {
    return (
      <div className={rootCls}>
        <div className="pv-gate card-a">
          <span className="sk-bar" style={{ width: 52, height: 52, borderRadius: 16, margin: '0 auto 14px' }} />
          <span className="sk-bar" style={{ width: 170, height: 22, margin: '0 auto 10px' }} />
          <span className="sk-bar" style={{ width: 240, height: 14, margin: '0 auto 20px' }} />
        </div>
      </div>
    );
  }

  /* Locked or First-time PIN Setup Gate */
  if (!status.unlocked) {
    const isSetup = !status.hasPin;
    const title = isSetup
      ? (setupStep === 'create' ? 'Create Vault PIN' : 'Confirm Vault PIN')
      : 'Unlock Private Vault';
    const subtitle = isSetup
      ? (setupStep === 'create'
        ? `Choose a 4–8 digit PIN for ${me?.name ? `${me.name}’s` : 'your'} Private Vault. Vaulted items stay hidden from your library and from other accounts.`
        : 'Re-enter your PIN to confirm and unlock your Private Vault.')
      : `${status.count === 0 ? 'No hidden items yet' : `${status.count} hidden ${status.count === 1 ? 'item' : 'items'}`} · Enter your PIN to view.`;

    return (
      <div className={rootCls}>
        <div className="pv-gate card-a">
          <div className="pv-gate-ico" aria-hidden="true">
            <Icon name="lock" size={24} strokeWidth={2.1} />
          </div>
          {embedded ? <h2>{title}</h2> : <h1>{title}</h1>}
          <p className="pv-gate-sub">{subtitle}</p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (pin.length >= 4 && !busy) (isSetup ? handleSetupSubmit() : handleUnlockSubmit());
            }}
            className="pv-pin-form"
          >
            <PinDots length={pin.length} error={Boolean(error)} />
            <input
              ref={pinInputRef}
              type="password"
              inputMode="numeric"
              pattern="[0-9]*"
              maxLength={8}
              value={pin}
              onChange={(e) => { setError(''); setPin(e.target.value.replace(/\D/g, '').slice(0, 8)); }}
              className="sr-only"
              aria-label={isSetup ? 'Vault PIN' : 'Enter Vault PIN'}
              autoComplete="off"
            />
            {error && <p className="pv-err" role="alert">{error}</p>}
            <PinKeypad
              value={pin}
              onChange={(v) => { setError(''); setPin(v); }}
              onSubmit={isSetup ? handleSetupSubmit : handleUnlockSubmit}
              disabled={busy}
              submitLabel={busy ? 'Checking…' : (isSetup ? (setupStep === 'create' ? 'Continue' : 'Create Vault') : 'Unlock')}
            />
          </form>
        </div>
      </div>
    );
  }

  /* Unlocked Private Vault */
  const selecting = selected.size > 0;
  const selPhotos = visibleItems.filter((p) => selected.has(p.id));
  const allVisibleSelected = visibleItems.length > 0 && visibleItems.every((p) => selected.has(p.id));
  const summaryParts = [];
  if (folders.length > 0) summaryParts.push(`${folders.length} ${folders.length === 1 ? 'folder' : 'folders'}`);
  if (photos.length > 0) summaryParts.push(`${photos.length} hidden ${photos.length === 1 ? 'item' : 'items'}`);
  const headerSub = summaryParts.length
    ? summaryParts.join(' · ')
    : 'Hidden from All photos, Timeline, Events, Search, and other accounts.';

  const headerControls = (
    <div className="pv-head-actions" ref={headerActionsRef}>
      <div className="pv-pop-anchor">
        <button
          type="button"
          className={`pv-head-icon-btn ${infoOpen ? 'is-on' : ''}`}
          aria-label="Vault security info"
          aria-expanded={infoOpen}
          onClick={() => { setInfoOpen((v) => !v); setMenuOpen(false); }}
        >
          <Icon name="info" size={18} strokeWidth={2} />
        </button>
        {infoOpen && (
          <div className="pv-info-pop" role="dialog" aria-label="Private Vault info">
            <strong>Auto-locks after 15 minutes of inactivity.</strong>
            <p>Hidden from All photos, Timeline, Events, Search, and other accounts.</p>
          </div>
        )}
      </div>

      <div className="pv-pop-anchor">
        <button
          type="button"
          className={`pv-head-icon-btn ${menuOpen ? 'is-on' : ''}`}
          aria-label="Vault menu"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => { setMenuOpen((v) => !v); setInfoOpen(false); }}
        >
          <Icon name="more" size={19} strokeWidth={2} />
        </button>
        {menuOpen && (
          <div className="pv-more-menu" role="menu" aria-label="Private Vault actions">
            <button
              type="button"
              role="menuitem"
              className="pv-menu-item"
              disabled={Boolean(uploadProgress)}
              onClick={() => { setMenuOpen(false); fileInputRef.current?.click(); }}
            >
              <Icon name="plus" size={16} strokeWidth={2.2} />
              <span>Add photo</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="pv-menu-item"
              onClick={() => { setMenuOpen(false); setChangePinOpen(true); }}
            >
              <Icon name="key" size={16} strokeWidth={2} />
              <span>Change password</span>
            </button>
            <hr className="pv-menu-sep" />
            <button
              type="button"
              role="menuitem"
              className="pv-menu-item"
              disabled={busy}
              onClick={lockNow}
            >
              <Icon name="lock" size={16} strokeWidth={2} />
              <span>Lock now</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );

  const activeHeaderSlot = embedded ? (isMobile ? mobileHeaderSlotEl : headerSlotEl) : null;
  const completelyEmptyAtRoot = !view.currentFolder && photos.length === 0 && folders.length === 0;
  const dateModalPhotos = dateModalIds ? photos.filter((p) => dateModalIds.includes(p.id)) : [];

  const bindQuickMenuFor = (p) => qm.bind({
    custom: true,
    preview: <PhotoImg photo={p} still badge="none" isVaulted />,
    label: p.caption || p.name || 'Vault item',
    items: [
      { key: 'select', label: 'Select', icon: 'check', run: () => range.pick(p.id, false) },
      { key: 'move', label: 'Move to', icon: 'folder', run: () => setMoveTarget({ kind: 'photos', ids: [p.id], currentFolderId: view.currentFolderId }) },
      { key: 'date', label: 'Date', icon: 'calendar', run: () => setDateModalIds([p.id]) },
      { key: 'dl', label: 'Download', icon: 'download', run: () => downloadPhotos([p]) },
      { key: 'unlock', label: 'Unvault', icon: 'unlock', run: () => restoreIds([p.id]) },
      { key: 'del', label: 'Delete', icon: 'trash', cls: 'qm-danger', run: () => deleteIds([p.id]) },
    ],
  }, { disabled: selecting });

  const hasDroppedFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');

  return (
    <div
      className={`${rootCls} pv-unlocked ${selecting ? 'pv-has-sel' : ''} ${dragOver ? 'pv-drag-over' : ''}`}
      onDragOver={(e) => {
        if (!hasDroppedFiles(e)) return;
        e.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false);
      }}
      onDrop={(e) => {
        if (!hasDroppedFiles(e)) return;
        e.preventDefault();
        setDragOver(false);
        const dropped = e.dataTransfer?.files;
        if (dropped?.length) handleDirectUpload(dropped);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*,.zip,application/zip,application/x-zip-compressed"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const picked = e.target.files;
          e.target.value = '';
          if (picked?.length) handleDirectUpload(picked);
        }}
      />

      {/* When embedded in Settings, render i & 3-dot directly in the Settings header row (no redundant Private Vault box) */}
      {embedded ? (
        activeHeaderSlot ? createPortal(headerControls, activeHeaderSlot) : null
      ) : (
        <header className="ap-head pv-head">
          <div className="pv-head-copy">
            <p className="eyebrow">PIN-protected · Only visible to {me?.name}</p>
            <h1>Private Vault</h1>
            <p>{headerSub}</p>
          </div>
          {headerControls}
        </header>
      )}

      {uploadProgress && (
        <div className="pv-upload-bar" role="status" aria-live="polite">
          <div className="pv-upload-bar-top">
            <span>
              {uploadProgress.mode === 'extract' ? (
                <>
                  Extracting <strong>{uploadProgress.zipName}</strong>
                  {uploadProgress.total > 0 ? ` · ${uploadProgress.done} of ${uploadProgress.total}` : ''}
                  {uploadProgress.currentName ? ` (${uploadProgress.currentName})` : ''}
                </>
              ) : (
                <>
                  Adding {uploadProgress.total === 1 ? '1 file' : `${Math.min(uploadProgress.total, uploadProgress.done + 1)} of ${uploadProgress.total}`} to {view.currentFolder ? `“${view.currentFolder.name}”` : 'Vault Lobby'}…
                </>
              )}
            </span>
            {uploadProgress.mode === 'extract' ? (
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => zipAbortRef.current?.abort()}>Stop</button>
            ) : (
              <strong>{uploadProgress.pct}%</strong>
            )}
          </div>
          <div className="pv-upload-track">
            <span style={{ width: `${uploadProgress.pct}%` }} />
          </div>
        </div>
      )}

      {/* Breadcrumb bar when inside any folder / subfolder */}
      {view.currentFolder && (
        <div className="pv-crumb-bar">
          <div className="pv-crumb-left">
            <button
              type="button"
              className="pv-crumb-back"
              onClick={() => openFolder(view.currentFolder.parentId || null)}
              aria-label="Go up one folder"
            >
              <Icon name="left" size={16} strokeWidth={2.2} />
            </button>
            <nav className="pv-crumbs" aria-label="Folder path">
              <button type="button" className="pv-crumb-link" onClick={() => openFolder(null)}>
                Vault
              </button>
              {view.breadcrumbs.map((b, i) => {
                const isLast = i === view.breadcrumbs.length - 1;
                return (
                  <span key={b.id} className="pv-crumb-seg">
                    <Icon name="right" size={13} strokeWidth={2.2} className="pv-crumb-sep" />
                    {isLast ? (
                      <strong className="pv-crumb-cur">{b.name}</strong>
                    ) : (
                      <button type="button" className="pv-crumb-link" onClick={() => openFolder(b.id)}>
                        {b.name}
                      </button>
                    )}
                  </span>
                );
              })}
            </nav>
          </div>
          <div className="pv-crumb-actions">
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => setFolderModal({ mode: 'rename', folder: view.currentFolder })}
            >
              <Icon name="edit" size={14} /><span>Rename</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => setMoveTarget({ kind: 'folder', folder: view.currentFolder })}
            >
              <Icon name="folder" size={14} /><span>Move</span>
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-xs pv-danger-btn"
              onClick={() => deleteFolderAction(view.currentFolder)}
            >
              <Icon name="trash" size={14} /><span>Delete</span>
            </button>
          </div>
        </div>
      )}

      {completelyEmptyAtRoot ? (
        <section className="card-a pv-empty">
          <div className="pv-empty-ico" aria-hidden="true">
            <Icon name="lock" size={26} strokeWidth={1.9} />
          </div>
          <h2>Your Private Vault is empty</h2>
          <p>
            Add photos directly from the menu above, create folders to organize them, or hide any photo from your main library.
          </p>
          <div className="pv-empty-acts">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => fileInputRef.current?.click()}>
              <Icon name="plus" size={15} strokeWidth={2.3} />Add photo
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setFolderModal({ mode: 'create', parentId: null, parentName: '' })}
            >
              <Icon name="folder" size={15} />New folder
            </button>
            <Link href="/photos" className="btn btn-ghost btn-sm">
              Browse All photos
            </Link>
          </div>
        </section>
      ) : (
        <div className="pv-sections">
          {/* UPPER SECTION: Folders (at Vault root) or Subfolders (inside a folder) */}
          <section className="pv-sec" aria-label={view.currentFolder ? 'Subfolders' : 'Folders'}>
            <div className="pv-sec-head">
              <div className="pv-sec-title-wrap">
                <h3 className="pv-sec-title">{view.currentFolder ? 'Subfolders' : 'Folders'}</h3>
                {view.childFolders.length > 0 && (
                  <span className="pv-sec-meta">{view.childFolders.length}</span>
                )}
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-xs pv-new-folder-btn"
                onClick={() => setFolderModal({
                  mode: 'create',
                  parentId: view.currentFolderId,
                  parentName: view.currentFolder?.name || '',
                })}
              >
                <Icon name="plus" size={14} strokeWidth={2.3} />
                <span>{view.currentFolder ? 'New subfolder' : 'New folder'}</span>
              </button>
            </div>

            {view.childFolders.length > 0 ? (
              <div className="pv-folder-grid">
                {view.childFolders.map((folder) => {
                  const menuIsOpen = openFolderMenu?.folder?.id === folder.id;
                  return (
                    <div key={folder.id} className={`pv-folder-card ${menuIsOpen ? 'is-menu-open' : ''}`}>
                      <button
                        type="button"
                        className="pv-folder-open"
                        onClick={() => openFolder(folder.id)}
                      >
                        <FolderCover covers={folder.stats.covers} />
                        <div className="pv-folder-meta">
                          <strong>{folder.name}</strong>
                          <span>{formatFolderCounts(folder.stats)}</span>
                        </div>
                      </button>

                      <div className="pv-folder-menu-wrap">
                        <button
                          type="button"
                          className="pv-folder-more"
                          aria-label={`Options for ${folder.name}`}
                          aria-haspopup="menu"
                          aria-expanded={menuIsOpen}
                          onClick={(e) => {
                            e.stopPropagation();
                            setInfoOpen(false);
                            setMenuOpen(false);
                            setOpenFolderMenu(menuIsOpen ? null : { folder, anchorEl: e.currentTarget });
                          }}
                        >
                          <Icon name="more" size={16} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="pv-sec-empty">
                {view.currentFolder
                  ? 'No subfolders yet. Create one to nest items deeper.'
                  : 'No folders yet. Create a folder to group vaulted photos and videos.'}
              </p>
            )}
          </section>

          {/* LOWER SECTION: Lobby (at Vault root for unfiled items) or Folder Media (5-col real-ratio masonry on PC) */}
          <section className="pv-sec pv-lobby-sec" aria-label={view.currentFolder ? 'Folder items' : 'Vault Lobby'}>
            <div className="pv-sec-head">
              <div className="pv-sec-title-wrap">
                <h3 className="pv-sec-title">{view.currentFolder ? 'Photos & videos' : 'Lobby'}</h3>
                <span className="pv-sec-meta">
                  {visibleItems.length} {visibleItems.length === 1 ? 'item' : 'items'}
                  {!view.currentFolder ? ' · Not in any folder' : ''}
                </span>
              </div>
              {visibleItems.length > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  onClick={() => {
                    if (allVisibleSelected) stopSelecting();
                    else setSelected(new Set(visibleOrder));
                  }}
                >
                  {allVisibleSelected ? 'Cancel' : 'Select all'}
                </button>
              )}
            </div>

            {visibleItems.length === 0 ? (
              <div className="pv-lobby-empty">
                <p>
                  {view.currentFolder
                    ? `No photos or videos directly inside “${view.currentFolder.name}”.`
                    : 'No items waiting in Lobby. Everything is filed inside folders.'}
                </p>
                {view.currentFolder && (
                  <button type="button" className="btn btn-ghost btn-xs" onClick={() => fileInputRef.current?.click()}>
                    <Icon name="plus" size={14} />Add photo here
                  </button>
                )}
              </div>
            ) : (
              <div className={`masonry pv-masonry ${selecting ? 'is-selecting' : ''}`} style={{ '--cols': cols }}>
                {masonryLanes.map((lane, ci) => (
                  <div className="masonry-col" key={ci}>
                    {lane.map(({ p, idx }) => {
                      const isSel = selected.has(p.id);
                      const cc = commentCountMap.get(p.id) || 0;
                      return (
                        <figure
                          key={p.id}
                          className={`tile pv-masonry-tile ${isSel ? 'is-selected' : ''}`}
                          style={{ aspectRatio: `${p.w || 4} / ${p.h || 3}` }}
                          {...bindQuickMenuFor(p)}
                        >
                          <button
                            type="button"
                            className="tile-btn"
                            onClick={(e) => {
                              if (selecting || e.shiftKey) range.pick(p.id, e.shiftKey);
                              else setViewerIndex(idx);
                            }}
                            aria-label={p.caption || p.name || `Vault item ${idx + 1}`}
                          >
                            <PhotoImg photo={p} showSize isVaulted />
                            {p.caption && <span className="tile-cap">{p.caption}</span>}
                            {cc > 0 && (
                              <span className="tile-comments" aria-label={`${cc} ${cc === 1 ? 'note' : 'notes'}`}>
                                <Icon name="chat" size={12} />{cc}
                              </span>
                            )}
                          </button>
                          <button
                            type="button"
                            className={`tile-check pv-tile-chk-btn ${isSel ? 'on' : ''}`}
                            aria-pressed={isSel}
                            aria-label={isSel ? 'Deselect item' : 'Select item'}
                            onClick={(e) => { e.stopPropagation(); range.pick(p.id, e.shiftKey); }}
                          >
                            {isSel && <Icon name="check" size={13} strokeWidth={3} />}
                          </button>
                        </figure>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Smart viewport-aware folder 3-dot dropdown (opens wherever there is more space) */}
      {openFolderMenu && (
        <VaultFolderSmartMenu
          folder={openFolderMenu.folder}
          anchorEl={openFolderMenu.anchorEl}
          onClose={() => setOpenFolderMenu(null)}
          onNewSubfolder={(folder) => {
            setOpenFolderMenu(null);
            setFolderModal({ mode: 'create', parentId: folder.id, parentName: folder.name });
          }}
          onRename={(folder) => {
            setOpenFolderMenu(null);
            setFolderModal({ mode: 'rename', folder });
          }}
          onMove={(folder) => {
            setOpenFolderMenu(null);
            setMoveTarget({ kind: 'folder', folder });
          }}
          onDelete={(folder) => {
            setOpenFolderMenu(null);
            deleteFolderAction(folder);
          }}
        />
      )}

      {/* Bottom-floating Vault selection bar (desktop & mobile) */}
      {selecting && (
        <VaultSelDock
          count={selected.size}
          allOn={allVisibleSelected}
          busy={busy}
          onToggleAll={() => {
            if (allVisibleSelected) stopSelecting();
            else setSelected(new Set(visibleOrder));
          }}
          onClose={stopSelecting}
          onMove={() => setMoveTarget({ kind: 'photos', ids: [...selected], currentFolderId: view.currentFolderId })}
          onDate={() => setDateModalIds([...selected])}
          onDownload={() => downloadPhotos(selPhotos)}
          onRestore={() => restoreIds(selected)}
          onDelete={() => deleteIds(selected)}
        />
      )}

      {/* Pinterest-style radial QuickMenu (long-press on mobile, right-click on PC) */}
      {qm.menu && <QuickMenu menu={qm.menu} onClose={qm.close} />}

      {/* Portaled Vault Lightbox (topmost layer above left sidebar & right rail) */}
      {viewerIndex !== null && visibleItems[viewerIndex] && (
        <VaultLightbox
          photos={visibleItems}
          index={viewerIndex}
          folderName={view.currentFolder?.name || ''}
          comments={comments}
          hasSubModal={Boolean(moveTarget || dateModalIds || changePinOpen || folderModal)}
          onChangeIndex={setViewerIndex}
          onClose={() => setViewerIndex(null)}
          onMove={(ids, curFid) => setMoveTarget({ kind: 'photos', ids, currentFolderId: curFid })}
          onRestore={restoreIds}
          onDelete={deleteIds}
          onUpdateCaption={handleUpdateCaption}
          onEditDate={(ids) => setDateModalIds(ids)}
          onReplaceImage={handleReplaceImage}
          onRotateVideo={handleRotateVideo}
          onAddComment={handleAddComment}
          onUpdateComment={handleUpdateComment}
          onDeleteComment={handleDeleteComment}
        />
      )}

      {changePinOpen && <ChangePinModal onClose={() => setChangePinOpen(false)} />}

      {folderModal && (
        <VaultFolderNameModal
          mode={folderModal.mode}
          parentName={folderModal.parentName}
          initialName={folderModal.folder?.name || ''}
          onClose={() => setFolderModal(null)}
          onSubmit={async (cleanName) => {
            if (folderModal.mode === 'rename') {
              return renameFolderAction(folderModal.folder.id, cleanName);
            }
            const res = await createFolderAction(cleanName, folderModal.parentId || null);
            return res?.error || null;
          }}
        />
      )}

      {moveTarget && (
        <VaultMoveModal
          moveTarget={moveTarget}
          folders={folders}
          photos={photos}
          onClose={() => setMoveTarget(null)}
          onMove={handleMoveSubmit}
          onCreateFolder={(cleanName, parentId) => createFolderAction(cleanName, parentId)}
        />
      )}

      {dateModalIds && dateModalPhotos.length > 0 && (
        <VaultDateModal
          photos={dateModalPhotos}
          onClose={() => setDateModalIds(null)}
          onSave={handleSaveDates}
        />
      )}
    </div>
  );
}
