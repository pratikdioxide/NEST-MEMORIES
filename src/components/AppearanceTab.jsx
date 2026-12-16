'use client';
import { useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import { useTheme } from '../core/theme';
import { originFromEvent } from '../core/inkTransition';
import { destroyElementEffect } from '../core/burnShred';
import PWAInstallButton from './PWAInstallButton';

export default function AppearanceTab() {
  const { theme, setTheme } = useTheme();
  const [previewBusy, setPreviewBusy] = useState(false);
  const keepsakeRef = useRef(null);
  const resetTimer = useRef(0);

  useEffect(() => () => {
    if (resetTimer.current) clearTimeout(resetTimer.current);
  }, []);

  const runPreview = () => {
    if (previewBusy || !keepsakeRef.current) return;
    setPreviewBusy(true);
    destroyElementEffect(keepsakeRef.current, {
      previewCard: true,
      title: 'Sample keepsake',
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
            <p>Monochrome black-and-white flame plays automatically when you delete photos, videos, events, or notes.</p>
          </div>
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
              <small>Click to preview burn</small>
            </div>
          </div>

          <div className="ap-del-test-wrap">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={previewBusy}
              onClick={runPreview}
            >
              <Icon name="flame" size={15} />
              <span>{previewBusy ? 'Burning…' : 'Preview burn'}</span>
            </button>
            <span className="ap-del-test-note">Adapts cleanly to Light &amp; Dark themes.</span>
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
