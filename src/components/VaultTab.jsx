'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Icon from './Icon';
import VideoPlayer from './VideoPlayer';
import { useLibrary } from '../core/store';
import { useSession } from '../core/session';
import { confirmDialog } from '../core/confirm';
import { notify } from '../core/toast';
import { fmtBytes, fmtDate } from '../core/utils';
import { downloadPhotos } from '../core/download';
import { VAULT_PENDING_KEY, purgeSwThumbCache } from '../core/vaultClient';

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

function inflateVaultPhoto(p) {
  const vq = (first) => (p.ev ? `${first}v=${p.ev}` : '');
  return {
    ...p,
    src: `/api/media/${p.id}${vq('?')}`,
    thumb: p.th ? `/api/media/${p.id}?thumb=1${vq('&')}` : null,
  };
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
        setError(d.error || 'Could not update PIN.');
      } else {
        notify({ key: 'vault-pin', type: 'success', title: 'Vault PIN updated' });
        onClose();
      }
    } catch {
      setError('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-bg" role="dialog" aria-modal="true" aria-label="Change Vault PIN" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="modal pv-pin-modal" onSubmit={submit}>
        <div className="pv-pin-modal-head">
          <h3>Change Vault PIN</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" size={18} /></button>
        </div>
        <p className="card-sub">Use 4 to 8 digits. Only you can unlock your Private Vault.</p>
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
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Saving…' : 'Update PIN'}</button>
        </div>
      </form>
    </div>
  );
}

function VaultLightbox({ photos, index, onChangeIndex, onClose, onRestore, onDelete }) {
  const photo = photos[index];
  const go = useCallback((d) => {
    if (!photos.length) return;
    onChangeIndex((index + d + photos.length) % photos.length);
  }, [index, photos.length, onChangeIndex]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [go, onClose]);

  if (!photo) return null;

  return (
    <div className="pv-lb" role="dialog" aria-modal="true" aria-label="Vault photo viewer">
      <div className="pv-lb-scrim" onClick={onClose} />
      <div className="pv-lb-card">
        <div className="pv-lb-bar">
          <div className="pv-lb-title">
            <strong>{photo.caption || photo.name || 'Vault item'}</strong>
            <span>{index + 1} of {photos.length} · {fmtDate(photo.takenAt)}{photo.size > 0 ? ` · ${fmtBytes(photo.size)}` : ''}</span>
          </div>
          <div className="pv-lb-actions">
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => downloadPhotos([photo])}>
              <Icon name="download" size={15} /><span>Download</span>
            </button>
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => onRestore([photo.id])}>
              <Icon name="unlock" size={15} /><span>Remove from Vault</span>
            </button>
            <button type="button" className="btn btn-ghost btn-xs pv-danger-btn" onClick={() => onDelete([photo.id])}>
              <Icon name="trash" size={15} /><span>Delete</span>
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close viewer">
              <Icon name="close" size={18} />
            </button>
          </div>
        </div>
        <div className="pv-lb-stage">
          {photo.kind === 'video' ? (
            <VideoPlayer key={photo.id} photo={photo} autoPlay isVaulted className="pv-lb-media pv-vp" />
          ) : (
            <img key={photo.id} src={photo.src} alt={photo.caption || photo.name || 'Vault photo'} className="pv-lb-media" draggable={false} />
          )}
          {photos.length > 1 && (
            <>
              <button type="button" className="pv-lb-nav prev" onClick={() => go(-1)} aria-label="Previous"><Icon name="left" size={22} /></button>
              <button type="button" className="pv-lb-nav next" onClick={() => go(1)} aria-label="Next"><Icon name="right" size={22} /></button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function VaultTab({ embedded = false, onCountChange }) {
  const me = useSession();
  const { refresh } = useLibrary();
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState({ hasPin: false, unlocked: false, count: 0, expiresAt: null });
  const [photos, setPhotos] = useState([]);
  const [pin, setPin] = useState('');
  const [setupStep, setSetupStep] = useState('create'); // 'create' | 'confirm'
  const [firstPin, setFirstPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [viewerIndex, setViewerIndex] = useState(null);
  const [changePinOpen, setChangePinOpen] = useState(false);
  const pinInputRef = useRef(null);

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
      reportCount(cnt);
    } catch {
      setError('Could not load Private Vault.');
    } finally {
      setLoading(false);
    }
  }, [reportCount]);

  useEffect(() => { loadVault(); }, [loadVault]);

  // Auto-lock right when the 15-minute unlock cookie expires.
  useEffect(() => {
    if (!status.unlocked || !status.expiresAt) return undefined;
    const ms = Math.max(1000, status.expiresAt - Date.now() + 500);
    const t = setTimeout(() => {
      setStatus((s) => ({ ...s, unlocked: false, expiresAt: null }));
      setPhotos([]);
      setSelected(new Set());
      setViewerIndex(null);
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

  const lockNow = async () => {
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
      setSelected(new Set());
      setViewerIndex(null);
      setBusy(false);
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
      setStatus((s) => {
        const nextCount = Math.max(0, s.count - (d.count || clean.length));
        reportCount(nextCount);
        return { ...s, count: nextCount };
      });
      setSelected(new Set());
      setViewerIndex(null);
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
      const gone = new Set(clean);
      setPhotos((prev) => prev.filter((p) => !gone.has(p.id)));
      setStatus((s) => {
        const nextCount = Math.max(0, s.count - (d.count || clean.length));
        reportCount(nextCount);
        return { ...s, count: nextCount };
      });
      setSelected(new Set());
      setViewerIndex(null);
      await refresh();
      notify({ key: 'vault-del', type: 'success', title: 'Moved to Recently deleted' });
    } finally {
      setBusy(false);
    }
  };

  const toggleSelect = (id) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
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
  const selPhotos = photos.filter((p) => selected.has(p.id));

  return (
    <div className={`${rootCls} pv-unlocked`}>
      {embedded ? (
        <section className="card-a sh-panel pv-emb-head">
          <div className="pv-head">
            <div>
              <p className="eyebrow">PIN-protected · Only visible to {me?.name}</p>
              <h2>Private Vault</h2>
              <p className="card-sub" style={{ marginBottom: 0 }}>
                {photos.length === 0
                  ? 'Hidden from All photos, Timeline, Events, Search, and other accounts.'
                  : `${photos.length} hidden ${photos.length === 1 ? 'item' : 'items'} · Auto-locks after 15 minutes of inactivity.`}
              </p>
            </div>
            <div className="pv-head-actions">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setChangePinOpen(true)}>
                <Icon name="key" size={16} /><span>Change PIN</span>
              </button>
              <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={lockNow}>
                <Icon name="lock" size={16} /><span>Lock now</span>
              </button>
            </div>
          </div>
        </section>
      ) : (
        <header className="ap-head pv-head">
          <div>
            <p className="eyebrow">PIN-protected · Only visible to {me?.name}</p>
            <h1>Private Vault</h1>
            <p>
              {photos.length === 0
                ? 'Hidden from All photos, Timeline, Events, Search, and other accounts.'
                : `${photos.length} hidden ${photos.length === 1 ? 'item' : 'items'} · Auto-locks after 15 minutes of inactivity.`}
            </p>
          </div>
          <div className="pv-head-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setChangePinOpen(true)}>
              <Icon name="key" size={16} /><span>Change PIN</span>
            </button>
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={lockNow}>
              <Icon name="lock" size={16} /><span>Lock now</span>
            </button>
          </div>
        </header>
      )}

      {selected.size > 0 && (
        <div className="pv-selbar" role="region" aria-label="Vault selection actions">
          <div className="pv-selbar-left">
            <button type="button" className="icon-btn" onClick={() => setSelected(new Set())} aria-label="Clear selection">
              <Icon name="close" size={16} />
            </button>
            <strong>{selected.size} selected</strong>
          </div>
          <div className="pv-selbar-right">
            <button type="button" className="btn btn-ghost btn-xs" disabled={busy} onClick={() => restoreIds(selected)}>
              <Icon name="unlock" size={15} />Remove from Vault
            </button>
            <button type="button" className="btn btn-ghost btn-xs" onClick={() => downloadPhotos(selPhotos)}>
              <Icon name="download" size={15} />Download
            </button>
            <button type="button" className="btn btn-ghost btn-xs pv-danger-btn" disabled={busy} onClick={() => deleteIds(selected)}>
              <Icon name="trash" size={15} />Delete
            </button>
          </div>
        </div>
      )}

      {photos.length === 0 ? (
        <section className="card-a pv-empty">
          <div className="pv-empty-ico" aria-hidden="true">
            <Icon name="lock" size={26} strokeWidth={1.9} />
          </div>
          <h2>Your Private Vault is empty</h2>
          <p>
            Hide any photo or video from its viewer, right-click menu, or multi-select bar. Vaulted items vanish from your
            main library and require your PIN to open.
          </p>
          <Link href="/photos" className="btn btn-primary btn-sm">
            Browse All photos
          </Link>
        </section>
      ) : (
        <div className="pv-grid">
          {photos.map((p, idx) => {
            const isSel = selected.has(p.id);
            return (
              <div key={p.id} className={`pv-tile ${isSel ? 'is-sel' : ''}`}>
                <button
                  type="button"
                  className="pv-tile-btn"
                  onClick={() => (selected.size > 0 ? toggleSelect(p.id) : setViewerIndex(idx))}
                  aria-label={p.caption || p.name || `Vault item ${idx + 1}`}
                >
                  {p.kind === 'video' && !p.thumb ? (
                    <video src={p.src} muted playsInline preload="metadata" className="pv-tile-img" />
                  ) : (
                    <img src={p.thumb || p.src} alt={p.caption || p.name || 'Vault item'} loading="lazy" className="pv-tile-img" draggable={false} />
                  )}
                  {p.kind === 'video' && (
                    <span className="pv-tile-vid" aria-hidden="true"><Icon name="play" size={12} /></span>
                  )}
                </button>
                <button
                  type="button"
                  className={`pv-tile-chk ${isSel ? 'on' : ''}`}
                  aria-pressed={isSel}
                  aria-label={isSel ? 'Deselect item' : 'Select item'}
                  onClick={(e) => { e.stopPropagation(); toggleSelect(p.id); }}
                >
                  {isSel && <Icon name="check" size={13} strokeWidth={3} />}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {viewerIndex !== null && photos[viewerIndex] && (
        <VaultLightbox
          photos={photos}
          index={viewerIndex}
          onChangeIndex={setViewerIndex}
          onClose={() => setViewerIndex(null)}
          onRestore={restoreIds}
          onDelete={deleteIds}
        />
      )}

      {changePinOpen && <ChangePinModal onClose={() => setChangePinOpen(false)} />}
    </div>
  );
}
