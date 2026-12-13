'use client';
import Icon from './Icon';
import { useTheme } from '../core/theme';
import { originFromEvent } from '../core/inkTransition';
import PWAInstallButton from './PWAInstallButton';

export default function AppearanceTab() {
  const { theme, setTheme } = useTheme();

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

      <div className="pwa-section">
        <h3 className="pwa-section-title">App installation</h3>
        <PWAInstallButton variant="card" />
      </div>
    </section>
  );
}
