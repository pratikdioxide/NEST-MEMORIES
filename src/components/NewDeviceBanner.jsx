'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Icon from './Icon';
import { useSession, useSessionMeta } from '../core/session';
import { useProfiles } from '../core/profiles';
import { formatLoginDateTime } from '../core/sessionRules.mjs';
import { isAdmin } from '../core/users';
import { notify } from '../core/toast';

const POPUP_DURATION_MS = 9000;
const EXIT_ANIM_MS = 280;
const SEEN_KEY = 'nest_seen_dev_alerts_v1';

function deviceIconFor(type) {
  if (type === 'mobile') return 'phone';
  if (type === 'tablet') return 'tablet';
  return 'laptop';
}

function readSeen() {
  try {
    const raw = sessionStorage.getItem(SEEN_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function saveSeen(set) {
  try {
    sessionStorage.setItem(SEEN_KEY, JSON.stringify([...set].slice(-30)));
  } catch {
    // ignore storage errors
  }
}

/* Top-right animated notification popup shown on previously logged-in devices whenever a brand-new unrecognized device signs in.
   Auto-hides smoothly after POPUP_DURATION_MS (pauses while hovered/focused), with slide-in & slide-out transitions. */
export default function NewDeviceBanner() {
  const me = useSession();
  const { deviceAlerts, setDeviceAlerts } = useSessionMeta();
  const { get } = useProfiles();
  const [seenIds, setSeenIds] = useState(() => new Set());
  const [leavingId, setLeavingId] = useState(null);
  const [paused, setPaused] = useState(false);
  const [tabHidden, setTabHidden] = useState(false);
  const [busyId, setBusyId] = useState(null);

  const remainRef = useRef(POPUP_DURATION_MS);
  const startRef = useRef(0);
  const timerRef = useRef(null);
  const exitTimerRef = useRef(null);

  useEffect(() => {
    setSeenIds(readSeen());
    const syncVis = () => setTabHidden(document.visibilityState !== 'visible');
    syncVis();
    document.addEventListener('visibilitychange', syncVis);
    return () => {
      document.removeEventListener('visibilitychange', syncVis);
      clearTimeout(timerRef.current);
      clearTimeout(exitTimerRef.current);
    };
  }, []);

  const visibleAlerts = Array.isArray(deviceAlerts)
    ? deviceAlerts.filter((a) => a && !seenIds.has(a.id))
    : [];
  const top = visibleAlerts[0] || null;
  const topId = top?.id || null;

  const markSeen = useCallback((id) => {
    setSeenIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      saveSeen(next);
      return next;
    });
  }, []);

  const animateOut = useCallback((id, after) => {
    if (!id) return;
    clearTimeout(timerRef.current);
    clearTimeout(exitTimerRef.current);
    setLeavingId(id);
    exitTimerRef.current = setTimeout(() => {
      markSeen(id);
      setLeavingId((cur) => (cur === id ? null : cur));
      after?.();
    }, EXIT_ANIM_MS);
  }, [markSeen]);

  // Reset countdown whenever a new alert becomes active
  useEffect(() => {
    remainRef.current = POPUP_DURATION_MS;
    setPaused(false);
  }, [topId]);

  // Auto-hide timer with pause-on-hover/focus and pause-while-tab-hidden support
  useEffect(() => {
    clearTimeout(timerRef.current);
    if (!topId || leavingId === topId || paused || tabHidden || busyId === topId) return undefined;
    startRef.current = Date.now();
    timerRef.current = setTimeout(() => {
      animateOut(topId);
    }, Math.max(250, remainRef.current));
    return () => {
      clearTimeout(timerRef.current);
      if (startRef.current) {
        const elapsed = Date.now() - startRef.current;
        remainRef.current = Math.max(250, remainRef.current - elapsed);
        startRef.current = 0;
      }
    };
  }, [topId, leavingId, paused, tabHidden, busyId, animateOut]);

  if (!me || !top) return null;

  const admin = isAdmin(me);
  const more = visibleAlerts.length - 1;
  const owner = get(top.userId);
  const when = formatLoginDateTime(top.loggedInAt);
  const busy = busyId === top.id;
  const isLeaving = leavingId === top.id;

  const dismiss = async (id) => {
    setBusyId(id);
    try {
      const r = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'dismiss-alert', id }),
      });
      if (r.ok) {
        animateOut(id, () => {
          setDeviceAlerts((prev) => prev.filter((a) => a.id !== id));
        });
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
        animateOut(alertItem.id, () => {
          setDeviceAlerts((prev) => prev.filter((a) => a.id !== alertItem.id));
        });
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
    <div className="nd-toast-wrap" aria-live="polite" aria-atomic="true">
      <aside
        key={top.id}
        className={`nd-banner ${isLeaving ? 'is-leaving' : 'is-entering'} ${paused || tabHidden || busy ? 'is-paused' : ''}`}
        role="alert"
        data-alert-id={top.id}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocus={() => setPaused(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setPaused(false);
        }}
      >
        <div className="nd-banner-top">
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
          <button
            type="button"
            className="nd-banner-close"
            disabled={busy}
            onClick={() => dismiss(top.id)}
            aria-label="Dismiss new device alert"
            title="Dismiss"
          >
            <Icon name="close" size={16} strokeWidth={2.2} />
          </button>
        </div>

        <div className="nd-banner-actions">
          <Link
            href="/settings?tab=login"
            className="btn btn-ghost btn-xs"
            onClick={() => animateOut(top.id)}
          >
            Review devices
          </Link>
          {top.active && !top.isCurrent && (
            <button
              type="button"
              className="btn btn-ghost btn-xs nd-banner-danger"
              disabled={busy}
              onClick={() => revokeDevice(top)}
            >
              Log out device
            </button>
          )}
        </div>

        <div className="nd-progress" aria-hidden="true">
          <span className="nd-progress-bar" style={{ animationDuration: `${POPUP_DURATION_MS}ms` }} />
        </div>
      </aside>
    </div>
  );
}
