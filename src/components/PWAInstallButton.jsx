'use client';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import { usePWAInstall } from '../core/usePWA';

function IOSInstallModal({ onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="modal-bg" role="dialog" aria-modal="true" aria-label="Install Nest on iOS" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal pwa-ios-modal">
        <div className="pwa-ios-head">
          <img src="/pwa-192x192.png" alt="" width={40} height={40} className="pwa-ios-ico" />
          <div>
            <h3>Install Nest on iPhone / iPad</h3>
            <p className="card-sub">Open Nest full-screen right from your Home Screen.</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <Icon name="close" size={18} />
          </button>
        </div>
        <ol className="pwa-ios-steps">
          <li><strong>1.</strong> Tap the <b>Share</b> button at the bottom of Safari.</li>
          <li><strong>2.</strong> Scroll down and tap <b>Add to Home Screen</b>.</li>
          <li><strong>3.</strong> Tap <b>Add</b> in the top-right corner to install Nest.</li>
        </ol>
        <div className="pwa-ios-foot">
          <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>Got it</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* Mandatory in-app PWA installation control.
   Variants:
   - "nav": compact item for desktop sidebar (renders only when installable or iOS Safari)
   - "menu": item for mobile UserMenu (renders only when installable or iOS Safari)
   - "card": Settings -> Appearance card (always visible with live status: Install now / iOS instructions / Already installed / Browser instructions) */
export default function PWAInstallButton({ variant = 'nav', onDone }) {
  const { isInstallable, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showIOS, setShowIOS] = useState(false);

  const handleClick = async () => {
    if (isInstallable) {
      await promptInstall();
      onDone?.();
    } else if (isIOS) {
      setShowIOS(true);
    }
  };

  if (variant === 'card') {
    return (
      <>
        <div className="pwa-card">
          <div className="pwa-card-left">
            <img src="/pwa-192x192.png" alt="Nest app icon" width={44} height={44} className="pwa-card-ico" />
            <div className="pwa-card-info">
              <strong>Install Nest App</strong>
              <small>
                {isInstalled
                  ? 'Installed on this device and running in standalone app mode.'
                  : isInstallable
                    ? 'Add Nest to your Home Screen or desktop for a full-screen, faster experience.'
                    : isIOS
                      ? 'Add Nest to your iPhone or iPad Home Screen via Safari Share.'
                      : 'Install Nest from your browser’s address bar or menu to launch it like a native app.'}
              </small>
            </div>
          </div>
          <div className="pwa-card-act">
            {isInstalled ? (
              <span className="pwa-installed-badge"><Icon name="check" size={14} strokeWidth={2.5} /> Installed</span>
            ) : (isInstallable || isIOS) ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={handleClick}>
                <Icon name="install" size={16} />{isIOS ? 'How to install' : 'Install app'}
              </button>
            ) : (
              <span className="pwa-ready-badge">PWA Ready</span>
            )}
          </div>
        </div>
        {showIOS && <IOSInstallModal onClose={() => setShowIOS(false)} />}
      </>
    );
  }

  if (isInstalled || (!isInstallable && !isIOS)) return null;

  if (variant === 'menu') {
    return (
      <>
        <button type="button" role="menuitem" className="umenu-item" onClick={handleClick}>
          <Icon name="install" size={19} /><span>Install app</span>
        </button>
        {showIOS && <IOSInstallModal onClose={() => setShowIOS(false)} />}
      </>
    );
  }

  return (
    <>
      <button type="button" className="sb-item sb-install" onClick={handleClick}>
        <Icon name="install" size={20} /><span>Install app</span>
      </button>
      {showIOS && <IOSInstallModal onClose={() => setShowIOS(false)} />}
    </>
  );
}
