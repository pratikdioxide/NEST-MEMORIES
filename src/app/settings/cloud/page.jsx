'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Icon from '../../../components/Icon';
import SettingsRail from '../../../components/SettingsRail';
import CloudStorageCard from '../../../components/CloudStorageCard';
import { useSession } from '../../../core/session';
import { isAdmin } from '../../../core/users';
import { useBinCount } from '../../../core/binCount';

export default function CloudSettingsPage() {
  const me = useSession();
  const admin = isAdmin(me);
  const binCount = useBinCount();
  const [railOpen, setRailOpen] = useState(false);
  const [activeDevicesCount, setActiveDevicesCount] = useState(null);
  const [vaultCount, setVaultCount] = useState(0);
  const suppressRailRef = useRef(false);

  useEffect(() => {
    let live = true;
    fetch('/api/sessions', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (live && d?.sessions) {
          setActiveDevicesCount(d.sessions.filter((s) => s.active).length);
        }
      })
      .catch(() => {});
    fetch('/api/vault', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (live && d && typeof d.count === 'number') {
          setVaultCount(d.count);
        }
      })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  const countFor = (id) => {
    if (id === 'login' && activeDevicesCount !== null) return activeDevicesCount;
    if (id === 'vault' && vaultCount > 0) return vaultCount;
    if (id === 'deleted' && binCount > 0) return binCount;
    return null;
  };

  const handleRailEnter = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 900) return;
    if (!suppressRailRef.current) setRailOpen(true);
  };
  const handleRailLeave = () => {
    suppressRailRef.current = false;
    setRailOpen(false);
  };
  const handleRailFocus = () => {
    if (typeof window !== 'undefined' && window.innerWidth <= 900) return;
    if (!suppressRailRef.current) setRailOpen(true);
  };
  const handleRailBlur = (e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) {
      suppressRailRef.current = false;
      setRailOpen(false);
    }
  };

  return (
    <div className={`manage sh-page rd-page cs-page is-mobile-detail ${railOpen ? 'is-rail-open' : ''}`}>
      <header className="ap-head sh-page-head">
        <div>
          <p className="eyebrow">Your nest</p>
          <h1>
            Settings
            <span className="sh-title-sub"> — Cloud &amp; Servers</span>
          </h1>
          <p>Backblaze B2 buckets, Render failover workers, live previews, Telegram sync, and Neon databases.</p>
        </div>
        <div className="sh-head-right">
          <Link href="/settings" className="btn btn-ghost btn-sm">
            <Icon name="left" size={14} strokeWidth={2.3} />
            All settings
          </Link>
        </div>
      </header>

      {/* Mobile Back bar matching /settings drill-in */}
      <div className="sh-mobile-back">
        <Link href="/settings" className="sh-back-btn" style={{ textDecoration: 'none' }} aria-label="Back to Settings">
          <Icon name="left" size={18} strokeWidth={2.3} />
          <span>Settings</span>
        </Link>
        <div className="sh-mobile-back-right">
          <span className="sh-back-current">Cloud &amp; Servers</span>
        </div>
      </div>

      <div className="sh-shell">
        <div className="sh-content cs-reboot-content">
          {admin ? (
            <CloudStorageCard standalone />
          ) : (
            <section className="card-a cs-denied">
              <Icon name="lock" size={22} />
              <h2>Admin access required</h2>
              <p className="card-sub">Only the admin account can view or configure cloud storage and Render worker servers.</p>
              <Link href="/settings" className="btn btn-ghost btn-sm">Back to Settings</Link>
            </section>
          )}
        </div>

        <SettingsRail
          activeTab="cloud"
          admin={admin}
          railOpen={railOpen}
          onEnter={handleRailEnter}
          onLeave={handleRailLeave}
          onFocus={handleRailFocus}
          onBlur={handleRailBlur}
          countFor={countFor}
        />
      </div>
    </div>
  );
}
