'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Icon from './Icon';
import InfoTip from './InfoTip';
import UserCircle from './UserCircle';
import { useSession, useSessionMeta, signOut } from '../core/session';
import { useProfiles } from '../core/profiles';
import { isAdmin, USER_LIST } from '../core/users';
import { confirmDialog } from '../core/confirm';
import { notify } from '../core/toast';
import { formatLoginDateTime, formatRemaining } from '../core/sessionRules.mjs';

const deviceIcon = (type) => (type === 'mobile' ? 'phone' : type === 'tablet' ? 'tablet' : 'laptop');

const fmtClockTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(d);
};

export default function LoginHistoryTab({ onActiveCountChange }) {
  const me = useSession();
  const { setSession } = useSessionMeta();
  const { get } = useProfiles();
  const admin = isAdmin(me);

  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [whoFilter, setWhoFilter] = useState('all'); // admin only: 'all' | 'pratik' | 'ashish'
  const [busyId, setBusyId] = useState('');
  const [busyOthers, setBusyOthers] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async (silent = false) => {
    try {
      const r = await fetch('/api/sessions', { cache: 'no-store' });
      if (r.status === 401) {
        signOut(true);
        return;
      }
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not load login history.');
      setData(d);
      setErr('');
      if (d.currentSession) setSession(d.currentSession);
      if (typeof onActiveCountChange === 'function') {
        const activeCount = (d.sessions || []).filter((s) => s.active).length;
        onActiveCountChange(activeCount);
      }
    } catch (e) {
      if (!silent) setErr(e.message || 'Could not load login history.');
    }
  }, [setSession, onActiveCountChange]);

  useEffect(() => {
    load(false);
    const poll = setInterval(() => { if (document.visibilityState === 'visible') load(true); }, 15000);
    const onVis = () => { if (document.visibilityState === 'visible') load(true); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(poll);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [load]);

  // 1-second timer for accurate live 1-hour auto-logout countdowns.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const allSessions = useMemo(() => {
    const raw = data?.sessions || [];
    const list = admin ? raw : raw.filter((s) => s.userId === me.id);
    return list.map((s) => {
      if (!s.active) return s;
      if (s.isPermanent) return { ...s, liveRemainingMs: Infinity };
      const expMs = s.expiresAt ? new Date(s.expiresAt).getTime() : 0;
      const rem = Math.max(0, expMs - now);
      if (expMs > 0 && rem <= 0) {
        return { ...s, active: false, status: 'expired', logoutReason: 'expired', loggedOutAt: s.expiresAt, liveRemainingMs: 0 };
      }
      return { ...s, liveRemainingMs: rem };
    });
  }, [data, now, admin, me.id]);

  const filtered = useMemo(() => {
    if (!admin || whoFilter === 'all') return allSessions;
    return allSessions.filter((s) => s.userId === whoFilter);
  }, [allSessions, admin, whoFilter]);

  const activeDevices = useMemo(
    () => [...filtered.filter((s) => s.active)].sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent)),
    [filtered],
  );
  const permanentCount = useMemo(() => filtered.filter((s) => s.active && s.isPermanent).length, [filtered]);
  const otherActiveCount = useMemo(() => activeDevices.filter((s) => !s.isCurrent).length, [activeDevices]);

  const togglePermanent = async (s) => {
    if (!admin || busyId) return;
    const nextPerm = !s.isPermanent;
    setBusyId(s.id);
    try {
      const r = await fetch('/api/sessions', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: s.id, permanent: nextPerm }),
      });
      if (r.status === 401) { signOut(true); return; }
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not update permanent setting.');
      notify({
        type: 'success',
        title: nextPerm ? 'Device set to permanent' : '1-hour auto-logout restored',
        text: nextPerm
          ? `${s.deviceName} will stay signed in until logged out.`
          : `${s.deviceName} will sign out automatically after 1 hour.`,
      });
      await load(true);
    } catch (e) {
      notify({ type: 'error', title: 'Could not update device', text: e.message || 'Try again.' });
    }
    setBusyId('');
  };

  const logOutDevice = async (s) => {
    if (busyId) return;
    if (s.isCurrent) {
      const ok = await confirmDialog({
        title: 'Sign out of this device?',
        text: 'You will need to enter your password again to open Nest on this device.',
        confirmLabel: 'Sign out',
        danger: true,
        icon: 'logout',
      });
      if (!ok) return;
      signOut(false);
      return;
    }
    const ok = await confirmDialog({
      title: `Log out ${s.deviceName}?`,
      text: s.isPermanent
        ? 'This permanent device will be signed out right away and will need a password to sign back in.'
        : 'This device will be signed out right away.',
      confirmLabel: 'Log out device',
      danger: true,
      icon: 'logout',
    });
    if (!ok) return;

    setBusyId(s.id);
    try {
      const r = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'logout', id: s.id }),
      });
      if (r.status === 401) { signOut(true); return; }
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not log out that device.');
      notify({ type: 'success', title: 'Device logged out', text: `${s.deviceName} was signed out.` });
      await load(true);
    } catch (e) {
      notify({ type: 'error', title: 'Could not log out device', text: e.message || 'Try again.' });
    }
    setBusyId('');
  };

  const logOutOthers = async () => {
    if (busyOthers || otherActiveCount === 0) return;
    const ok = await confirmDialog({
      title: 'Log out all other devices?',
      text: `${otherActiveCount} other active ${otherActiveCount === 1 ? 'device' : 'devices'} will be signed out immediately, including any permanent ones.`,
      confirmLabel: 'Log out others',
      danger: true,
      icon: 'logout',
    });
    if (!ok) return;

    setBusyOthers(true);
    try {
      const r = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'logout-others', targetUser: admin ? whoFilter : me.id }),
      });
      if (r.status === 401) { signOut(true); return; }
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not log out other devices.');
      notify({ type: 'success', title: 'Other devices logged out', text: `Signed out ${d.count || otherActiveCount} ${d.count === 1 ? 'device' : 'devices'}.` });
      await load(true);
    } catch (e) {
      notify({ type: 'error', title: 'Could not log out other devices', text: e.message || 'Try again.' });
    }
    setBusyOthers(false);
  };

  const statusTextFor = (s) => {
    if (s.active) {
      if (s.isPermanent) return 'Active · Permanent';
      return `Active · Auto-logout in ${formatRemaining(s.liveRemainingMs)}`;
    }
    const outTime = fmtClockTime(s.loggedOutAt);
    if (s.status === 'expired' || s.logoutReason === 'expired') {
      return outTime ? `Auto-logged out (1h limit) · ${outTime}` : 'Auto-logged out (1h limit)';
    }
    if (s.logoutReason === 'remote') {
      return outTime ? `Logged out remotely · ${outTime}` : 'Logged out remotely';
    }
    return outTime ? `Logged out · ${outTime}` : 'Logged out';
  };

  const storedCount = admin && whoFilter === 'all' ? (data?.totalInDb ?? filtered.length) : filtered.length;
  const maxRecords = data?.maxRecords ?? 10;

  return (
    <div className="sh-stack">
      <section className="card-a lh-card">
        <div className="lh-head">
          <div className="lh-title-bar">
            <h2 className="lh-title">
              <span>Login &amp; History</span>
              <InfoTip label="How login tracking and auto-logout work">
                Every sign-in is tracked with device, browser, date and time. Sessions sign out automatically after 1 hour unless an admin sets a device to permanent.
              </InfoTip>
            </h2>
          </div>
          <div className="lh-head-actions">
            {otherActiveCount > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" disabled={busyOthers} onClick={logOutOthers}>
                <Icon name="logout" size={15} />
                <span>Log out others ({otherActiveCount})</span>
              </button>
            )}
            <button type="button" className="icon-btn" onClick={() => load(false)} aria-label="Refresh login history" title="Refresh">
              <Icon name="refresh" size={16} />
            </button>
          </div>
        </div>

        <dl className="lh-kpis" data-testid="login-kpis">
          <div>
            <dt>Active</dt>
            <dd>{data ? activeDevices.length : '—'}</dd>
          </div>
          <div>
            <dt>Permanent</dt>
            <dd>{data ? permanentCount : '—'}</dd>
          </div>
          <div>
            <dt>Stored</dt>
            <dd>{data ? `${storedCount} / ${maxRecords}` : '—'}</dd>
          </div>
        </dl>

        {admin && (
          <div className="lh-filter-row">
            <div className="seg" role="group" aria-label="Filter devices by account">
              <button type="button" className={whoFilter === 'all' ? 'on' : ''} aria-pressed={whoFilter === 'all'} onClick={() => setWhoFilter('all')}>
                All accounts
              </button>
              {USER_LIST.map((u) => (
                <button key={u.id} type="button" className={whoFilter === u.id ? 'on' : ''} aria-pressed={whoFilter === u.id} onClick={() => setWhoFilter(u.id)}>
                  <UserCircle user={u.id} size="xs" />{get(u.id).name}
                </button>
              ))}
            </div>
          </div>
        )}

        {err && <p className="pw-msg err" role="alert">{err}</p>}

        {/* Active sessions section */}
        <div className="lh-section">
          <div className="lh-sec-head">
            <h3>Where you’re logged in</h3>
            <span className="lh-sec-meta">{activeDevices.length} active</span>
          </div>

          {!data ? (
            <div className="lh-skeletons" aria-hidden="true">
              <span className="sk lh-sk-row" />
              <span className="sk lh-sk-row" />
            </div>
          ) : activeDevices.length === 0 ? (
            <p className="hint">No active devices found for this filter.</p>
          ) : (
            <ul className="lh-list" data-testid="active-devices-list">
              {activeDevices.map((s) => {
                const dt = formatLoginDateTime(s.loggedInAt);
                const owner = get(s.userId);
                const busy = busyId === s.id;
                const expTime = fmtClockTime(s.expiresAt);
                return (
                  <li key={s.id} className={`lh-item ${s.isCurrent ? 'is-current' : ''}`}>
                    <span className="lh-ico" aria-hidden="true">
                      <Icon name={deviceIcon(s.deviceType)} size={21} strokeWidth={1.9} />
                    </span>

                    <div className="lh-body">
                      <div className="lh-title-row">
                        <strong className="lh-name">{s.deviceName}</strong>
                        {s.isCurrent && <span className="lh-this">This device</span>}
                        {admin && whoFilter === 'all' && (
                          <span className="lh-owner">
                            <UserCircle user={s.userId} size="xs" />
                            <span>{owner.name}</span>
                          </span>
                        )}
                      </div>

                      <p className="lh-meta">
                        <span>{s.os || 'Unknown OS'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{s.browser || 'Browser'}</span>
                        {s.ipAddress && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{s.ipAddress}</span>
                          </>
                        )}
                      </p>

                      <p className="lh-time">
                        <span>Signed in {dt.date} at {dt.time}</span>
                      </p>

                      <p className={`lh-status-line ${s.isPermanent ? 'is-perm' : 'is-timer'}`}>
                        <Icon name={s.isPermanent ? 'infinity' : 'clock'} size={13} strokeWidth={2.2} />
                        {s.isPermanent ? (
                          <span>Permanent · stays signed in until logged out</span>
                        ) : (
                          <span>
                            Auto-logout in {formatRemaining(s.liveRemainingMs)}
                            {expTime ? ` (${expTime})` : ''}
                          </span>
                        )}
                      </p>
                    </div>

                    <div className="lh-controls">
                      {admin ? (
                        <div className="lh-perm-wrap">
                          <span className="lh-perm-lbl" id={`perm-lbl-${s.id}`}>Permanent</span>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={s.isPermanent}
                            aria-labelledby={`perm-lbl-${s.id}`}
                            aria-label={`Set ${s.deviceName} permanent`}
                            className={`lh-switch ${s.isPermanent ? 'on' : ''}`}
                            disabled={busy}
                            onClick={() => togglePermanent(s)}
                          >
                            <span className="lh-switch-thumb" aria-hidden="true" />
                          </button>
                        </div>
                      ) : (
                        <span className="lh-readonly-mode">
                          {s.isPermanent ? 'Permanent' : '1h limit'}
                        </span>
                      )}

                      <button
                        type="button"
                        className="btn btn-ghost btn-sm lh-logout-btn"
                        disabled={busy}
                        aria-label={s.isCurrent ? `Sign out ${s.deviceName}` : `Log out ${s.deviceName}`}
                        onClick={() => logOutDevice(s)}
                      >
                        <Icon name="logout" size={14} />
                        <span>{s.isCurrent ? 'Sign out' : 'Log out'}</span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {!admin && (
            <p className="hint lh-note">Only an admin can mark a device as permanent so it does not auto-logout after 1 hour.</p>
          )}
        </div>

        {/* Full Login History section (strictly max 10 in DB) */}
        <div className="lh-section lh-history-sec">
          <div className="lh-sec-head">
            <h3>Login history</h3>
            <span className="lh-sec-meta">Latest {filtered.length} of max {maxRecords} stored</span>
          </div>

          {!data ? (
            <div className="lh-skeletons" aria-hidden="true">
              <span className="sk lh-sk-row sm" />
              <span className="sk lh-sk-row sm" />
            </div>
          ) : filtered.length === 0 ? (
            <p className="hint">No login records yet.</p>
          ) : (
            <ul className="lh-history" data-testid="login-history-list">
              {filtered.map((s) => {
                const dt = formatLoginDateTime(s.loggedInAt);
                const owner = get(s.userId);
                return (
                  <li key={s.id} className={`lh-hrow ${s.active ? 'is-active' : 'is-ended'}`}>
                    <span className="lh-hico" aria-hidden="true">
                      <Icon name={deviceIcon(s.deviceType)} size={17} strokeWidth={1.9} />
                    </span>

                    <div className="lh-hmain">
                      <div className="lh-htop">
                        <strong>{s.deviceName}</strong>
                        {s.isCurrent && <span className="lh-this">This device</span>}
                        {admin && whoFilter === 'all' && <span className="lh-hwho">· {owner.name}</span>}
                      </div>
                      <p className="lh-hsub">
                        <span>{s.os || 'Unknown OS'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{s.browser || 'Browser'}</span>
                        {s.ipAddress && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{s.ipAddress}</span>
                          </>
                        )}
                      </p>
                    </div>

                    <div className="lh-hright">
                      <time className="lh-hdate" dateTime={s.loggedInAt}>{dt.full}</time>
                      <span className={`lh-hstatus ${s.active ? (s.isPermanent ? 'perm' : 'live') : 'ended'}`}>
                        {statusTextFor(s)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <p className="hint lh-note">
            Only the {maxRecords} most recent logins are kept in the database. Older non-permanent entries are pruned automatically.
          </p>
        </div>
      </section>
    </div>
  );
}
