'use client';
import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { useTheme } from '../core/theme';
import { originFromEvent } from '../core/inkTransition';
import { destroyElementEffect, getDeleteEffectMode, setDeleteEffectMode } from '../core/burnShred';
import { DELETE_EFFECT_EVENT } from '../core/burnShredConfig.mjs';
import PWAInstallButton from './PWAInstallButton';

export default function AppearanceTab() {
  const { theme, setTheme } = useTheme();
  const [delEffect, setDelEffect] = useState('burn');
  const [previewBusy, setPreviewBusy] = useState(false);
  const keepsakeRef = useRef(null);
  const resetTimer = useRef(0);

  useEffect(() => {
    setDelEffect(getDeleteEffectMode());
    const sync = (e) => setDelEffect(e?.detail || getDeleteEffectMode());
    window.addEventListener(DELETE_EFFECT_EVENT, sync);
    return () => {
      window.removeEventListener(DELETE_EFFECT_EVENT, sync);
      if (resetTimer.current) clearTimeout(resetTimer.current);
    };
  }, []);

  const chooseEffect = (mode) => {
    const next = setDeleteEffectMode(mode);
    setDelEffect(next);
  };

  const runPreview = (modeOverride) => {
    if (previewBusy || !keepsakeRef.current) return;
    const mode = modeOverride || delEffect;
    setPreviewBusy(true);
    destroyElementEffect(keepsakeRef.current, {
      mode,
      previewCard: true,
      title: mode === 'burn' ? 'Ember keepsake' : 'Shredded copy',
      subtitle: 'Deleted items stay in Bin for 30 days',
      onDone: () => {
        resetTimer.current = setTimeout(() => setPreviewBusy(false), 320);
      },
    });
  };

  return (
    <section className="card-a sh-panel">
      <div className="sh-panel-head">
        <h2>Appearance</h2>
        <p className="card-sub">Choose how Nest looks. Saved to your account so every device matches.</p>
      </div>

      <div className="ap-theme-grid" role="radiogroup" aria-label="Theme preference">
        <button
          type="button"
          role="radio"
          aria-checked={theme === 'light'}
          className={`ap-theme-opt ${theme === 'light' ? 'on' : ''}`}
          onClick={(e) => setTheme('light', originFromEvent(e))}
        >
          <span className="ap-theme-preview is-light" aria-hidden="true">
            <span className="ap-tp-rail" />
            <span className="ap-tp-body">
              <i />
              <b />
              <b />
            </span>
          </span>
          <span className="ap-theme-meta">
            <Icon name="sun" size={16} />
            <strong>Light</strong>
            <small>Crisp white paper &amp; charcoal ink</small>
          </span>
        </button>

        <button
          type="button"
          role="radio"
          aria-checked={theme === 'dark'}
          className={`ap-theme-opt ${theme === 'dark' ? 'on' : ''}`}
          onClick={(e) => setTheme('dark', originFromEvent(e))}
        >
          <span className="ap-theme-preview is-dark" aria-hidden="true">
            <span className="ap-tp-rail" />
            <span className="ap-tp-body">
              <i />
              <b />
              <b />
            </span>
          </span>
          <span className="ap-theme-meta">
            <Icon name="moon" size={16} />
            <strong>Dark</strong>
            <small>Pure black canvas &amp; bright type</small>
          </span>
        </button>
      </div>

      <div className="ap-del-section">
        <div className="ap-del-head">
          <div>
            <h3>Delete animation</h3>
            <p>Plays instantly when you delete a photo, video, event, or note.</p>
          </div>
        </div>

        <div className="ap-del-grid" role="radiogroup" aria-label="Delete animation style">
          <button
            type="button"
            role="radio"
            aria-checked={delEffect === 'burn'}
            className={`ap-del-opt ${delEffect === 'burn' ? 'on' : ''}`}
            onClick={() => chooseEffect('burn')}
          >
            <span className="ap-del-ico" aria-hidden="true">
              <Icon name="flame" size={18} />
            </span>
            <span className="ap-del-meta">
              <strong>Burn</strong>
              <small>Charring ember seam, rising flames &amp; ash</small>
            </span>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={delEffect === 'shred'}
            className={`ap-del-opt ${delEffect === 'shred' ? 'on' : ''}`}
            onClick={() => chooseEffect('shred')}
          >
            <span className="ap-del-ico" aria-hidden="true">
              <Icon name="shred" size={18} />
            </span>
            <span className="ap-del-meta">
              <strong>Shred</strong>
              <small>28 curling ribbons through a shredder slot</small>
            </span>
          </button>
        </div>

        <div className="ap-del-stage">
          <div
            ref={keepsakeRef}
            className={`ap-del-keepsake ${previewBusy ? 'is-vanished' : ''}`}
            aria-hidden={previewBusy}
          >
            <div className="ap-del-keepsake-img" />
            <div className="ap-del-keepsake-txt">
              <strong>Sample keepsake</strong>
              <small>Click to preview {delEffect === 'burn' ? 'burn' : 'shred'}</small>
            </div>
          </div>

          <div className="ap-del-test-wrap">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={previewBusy}
              onClick={() => runPreview()}
            >
              <Icon name={delEffect === 'burn' ? 'flame' : 'shred'} size={15} />
              <span>{previewBusy ? (delEffect === 'burn' ? 'Burning…' : 'Shredding…') : `Preview ${delEffect}`}</span>
            </button>
            <span className="ap-del-test-note">Runs on a single click — no hold required.</span>
          </div>
        </div>
      </div>

      <div className="pwa-section">
        <h3 className="pwa-section-title">App installation</h3>
        <PWAInstallButton variant="card" />
      </div>
    </section>
  );
}
