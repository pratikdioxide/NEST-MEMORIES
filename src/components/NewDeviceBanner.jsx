'use client';
import { useState } from 'react';
import Link from 'next/link';
import Icon from './Icon';
import { useSession, useSessionMeta } from '../core/session';
import { useProfiles } from '../core/profiles';
import { formatLoginDateTime } from '../core/sessionRules.mjs';
import { isAdmin } from '../core/users';
import { notify } from '../core/toast';

function deviceIconFor(type) {
  if (type === 'mobile') return 'phone';
  if (type === 'tablet') return 'tablet';
  return 'laptop';
}

/* Monochrome top banner shown whenever a brand-new unrecognized device signs in.
   Scoped strictly by the server: Pratik (admin) sees alerts across accounts; Ashish sees only his own. */
export default function NewDeviceBanner() {
  const me = useSession();
  const { deviceAlerts, setDeviceAlerts } = useSessionMeta();
  const { get } = useProfiles();
  const [busyId, setBusyId] = useState(null);

  if (!me || !Array.isArray(deviceAlerts) || deviceAlerts.length === 0) return null;

  const admin = isAdmin(me);
  const top = deviceAlerts[0];
  const more = deviceAlerts.length - 1;
  const owner = get(top.userId);
  const when = formatLoginDateTime(top.loggedInAt);
  const busy = busyId === top.id;

  const dismiss = async (id) => {
    setBusyId(id);
    try {
      const r = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'dismiss-alert', id }),
      });
      if (r.ok) {
        setDeviceAlerts((prev) => prev.filter((a) => a.id !== id));
      } else {
        const d = await r.json().catch(() => ({}));
        notify({ key: 'dev-alert', type: 'error', title: d.error || 'Could not dismiss alert.' });
      }
    } catch {
      notify({ key: 'dev-alert', type: 'error', title: 'Could not dismiss alert.' });
    } finally {
      setBusyId(null);
    }
  };

  const revokeDevice = async (alertItem) => {
    setBusyId(alertItem.id);
    try {
      const [logoutRes] = await Promise.all([
        fetch('/api/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'logout', id: alertItem.id }),
        }),
        fetch('/api/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'dismiss-alert', id: alertItem.id }),
        }),
      ]);
      if (logoutRes.ok) {
        setDeviceAlerts((prev) => prev.filter((a) => a.id !== alertItem.id));
        notify({ key: 'dev-alert', type: 'success', title: 'Device signed out', text: alertItem.deviceName });
      } else {
        const d = await logoutRes.json().catch(() => ({}));
        notify({ key: 'dev-alert', type: 'error', title: d.error || 'Could not sign out that device.' });
      }
    } catch {
      notify({ key: 'dev-alert', type: 'error', title: 'Could not sign out that device.' });
    } finally {
      setBusyId(null);
    }
  };

  const metaBits = [top.browser, top.os, when.full].filter(Boolean).join(' · ');

  return (
    <aside className="nd-banner" role="alert" aria-live="polite" data-alert-id={top.id}>
      <div className="nd-banner-ico" aria-hidden="true">
        <Icon name={deviceIconFor(top.deviceType)} size={18} strokeWidth={2} />
      </div>
      <div className="nd-banner-body">
        <div className="nd-banner-title">
          <strong>New device sign-in</strong>
          {admin && top.userId !== me.id && <span className="nd-banner-who">{owner.name}</span>}
          {more > 0 && <span className="nd-banner-more">+{more} more</span>}
        </div>
        <p className="nd-banner-meta">
          <span className="nd-banner-dev">{top.deviceName}</span>
          {metaBits ? ` — ${metaBits}` : ''}
        </p>
      </div>
      <div className="nd-banner-actions">
        <Link href="/settings?tab=login" className="btn btn-ghost btn-xs">
          Review devices
        </Link>
        {top.active && !top.isCurrent && (
          <button type="button" className="btn btn-ghost btn-xs nd-banner-danger" disabled={busy} onClick={() => revokeDevice(top)}>
            Log out device
          </button>
        )}
        <button type="button" className="nd-banner-close" disabled={busy} onClick={() => dismiss(top.id)} aria-label="Dismiss new device alert" title="Dismiss">
          <Icon name="close" size={16} strokeWidth={2.2} />
        </button>
      </div>
    </aside>
  );
}
