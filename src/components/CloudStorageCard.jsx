'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import InfoTip from './InfoTip';
import { useSession } from '../core/session';
import { isAdmin } from '../core/users';
import { processOfflineQueueItem } from '../core/offlineMediaBuilder';
import { fmtBytes } from '../core/utils';

function Bar({ value, total }) {
  const pct = total > 0 ? Math.min(100, Math.max(value > 0 ? 2 : 0, Math.round((value / total) * 100))) : 0;
  return <span className="ss-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>;
}

function GlowDot({ state, size = '' }) {
  const cls = state === 'ok' ? 'is-ok' : state === 'bad' ? 'is-bad' : state === 'warn' ? 'is-warn' : '';
  return <span className={`cs-dot ${cls} ${size}`.trim()} aria-hidden="true" />;
}

function buildEnvTemplate(prefix, slot) {
  return [
    `${prefix}KEY_ID=`,
    `${prefix}APPLICATION_KEY=`,
    `${prefix}BUCKET=`,
    `${prefix}ENDPOINT=https://s3.us-west-004.backblazeb2.com`,
    `${prefix}REGION=us-west-004`,
    `${prefix}MAX_GB=10`,
    `${prefix}LABEL=Backblaze #${slot}`,
    `${prefix}CDN_URL=`,
  ].join('\n');
}

function fmtWhen(ts) {
  if (!ts) return 'Not yet';
  try {
    return new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '—';
  }
}

function statusText(status) {
  if (status === 'full') return 'Full';
  if (status === 'warning') return 'Near full';
  if (status === 'active') return 'Active';
  return 'Standby';
}

function summarizeB2Health(b2, checksById) {
  if (!b2?.configured) {
    return {
      state: 'bad',
      label: 'Not configured',
      meta: 'No Backblaze B2 credentials detected on this running deployment.',
      fixes: [
        'Create a private Backblaze B2 bucket + S3 App Key.',
        'Add B2_KEY_ID, B2_APPLICATION_KEY, B2_BUCKET, B2_ENDPOINT, and B2_REGION to Vercel and Render env vars.',
        'If you already added them in Vercel Settings, go to Deployments → Redeploy so live traffic picks them up.',
        'Add the CORS rule from README to your bucket so direct uploads & previews work.',
      ],
    };
  }
  const accounts = Array.isArray(b2.accounts) ? b2.accounts : [];
  const results = accounts.map((a) => checksById[a.id]).filter(Boolean);
  if (!results.length) {
    return {
      state: b2.allFull ? 'warn' : 'ok',
      label: b2.allFull ? 'Full' : 'Configured',
      meta: `${accounts.length} account${accounts.length === 1 ? '' : 's'} · click Test B2 to verify live reachability.`,
      fixes: b2.allFull
        ? [`All accounts are full. Add ${b2.nextSlotPrefix || 'B2_2_'}* in Vercel & Render env and redeploy.`]
        : [],
    };
  }
  const okCount = results.filter((c) => c.ok).length;
  const badList = results.filter((c) => !c.ok);
  const fastest = results.filter((c) => c.ok).sort((a, b) => (a.ms || 0) - (b.ms || 0))[0];

  if (okCount === accounts.length) {
    return {
      state: b2.allFull ? 'warn' : 'ok',
      label: b2.allFull ? `Connected (Full)` : `Connected · ${fastest?.ms ?? 0} ms`,
      meta: `All ${accounts.length} B2 bucket${accounts.length === 1 ? '' : 's'} reachable${b2.hasCdn ? ' · Cloudflare CDN active' : ''}. Checked ${fmtWhen(fastest?.checkedAt)}.`,
      fixes: b2.allFull
        ? [`All B2 buckets are at capacity. Connect ${b2.nextSlotPrefix || 'B2_2_'}* below so new uploads keep working.`]
        : [],
    };
  }

  const firstErr = badList[0]?.error || 'Unreachable';
  const fixes = [];
  if (/access denied|403/i.test(firstErr)) {
    fixes.push('Verify B2_KEY_ID, B2_APPLICATION_KEY, and bucket permissions (readFiles, writeFiles, deleteFiles, listBuckets).');
  } else if (/bucket not found|404/i.test(firstErr)) {
    fixes.push('Check B2_BUCKET spelling and confirm B2_ENDPOINT / B2_REGION match that bucket.');
  } else {
    fixes.push('Verify B2_ENDPOINT (e.g. https://s3.us-east-005.backblazeb2.com) and B2_REGION in Vercel & Render env.');
  }
  fixes.push('Make sure the exact same B2_* env vars exist in both Vercel and Render, then redeploy if updated.');

  return {
    state: okCount > 0 ? 'warn' : 'bad',
    label: okCount > 0 ? `${okCount}/${accounts.length} Online` : 'Disconnected',
    meta: `${badList.length} bucket${badList.length === 1 ? '' : 's'} failed: ${firstErr}`,
    fixes,
  };
}

function summarizeRenderHealth(rw, st) {
  if (!rw || !rw.configured) {
    return {
      state: 'bad',
      label: 'Not configured',
      meta: 'RENDER_WORKER_URL is not detected on this running deployment.',
      fixes: [
        'Deploy the worker service on Render (APP_ROLE=worker) using render.yaml.',
        'Set RENDER_WORKER_URL and WORKER_SECRET in Vercel env vars.',
        'Already added them in Vercel? Go to Deployments → Redeploy — Vercel keeps old env vars until a new deploy runs.',
      ],
    };
  }
  if (rw.online) {
    const missingSecret = !rw.self && st?.hasWorkerSecret === false;
    if (missingSecret) {
      return {
        state: 'warn',
        label: `Online (missing secret)`,
        meta: `Render responded in ${rw.latencyMs ?? 0} ms, but WORKER_SECRET is missing on Vercel.`,
        fixes: [
          'Add matching WORKER_SECRET to both Vercel and Render env vars and redeploy so Vercel can wake Render on new uploads.',
        ],
      };
    }
    return {
      state: 'ok',
      label: rw.self ? 'Connected (local)' : `Connected · ${rw.latencyMs ?? 0} ms`,
      meta: rw.self
        ? 'Worker is running inside this process (two-way sync, ffmpeg previews & sprites active).'
        : `Render worker responded normally. Last checked ${fmtWhen(rw.checkedAt)}.`,
      fixes: [],
    };
  }
  const errMsg = rw.error || 'Offline or suspended';
  const fixes = [
    'Open your Render dashboard to check if the service is suspended, sleeping, or crashed.',
    'If sleeping on Render free tier, click Check Render or point UptimeRobot at YOUR_RENDER_URL/api/ping (every 5 min).',
    'While offline: web uploads still go straight to Backblaze B2, and this browser builds previews & 5×5 sprites 1-by-1 below.',
  ];
  if (st?.hasWorkerSecret === false) {
    fixes.unshift('Also set WORKER_SECRET on both Vercel and Render (missing on Vercel right now) and redeploy.');
  }
  return {
    state: 'bad',
    label: 'Disconnected / Off',
    meta: `${errMsg} · Checked ${fmtWhen(rw.checkedAt)}.`,
    fixes,
  };
}

/* Settings -> Storage -> Cloud backup & sync (admin only).
   Cleanly separates:
   1. Connections (Backblaze B2 & Render Worker) with live glowing green/red dots + "What to do" troubleshooting.
   2. Backblaze B2 Storage & Accounts (including Private Vault B2 confirmation, capacity bars & multi-account template).
   3. Offline Browser Queue (exact 1-by-1 previews & 5x5 sprites strictly when Render is OFF).
   4. Telegram <-> B2 Sync & Dual Neon DBs (#1 + #2). */
export default function CloudStorageCard() {
  const me = useSession();
  const admin = isAdmin(me);
  const [st, setSt] = useState(null);
  const [checks, setChecks] = useState({});
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const [showTemplate, setShowTemplate] = useState(false);
  const [note, setNote] = useState('');

  // Offline 1-by-1 browser queue state (strictly when Render worker is OFF)
  const [queueCount, setQueueCount] = useState(0);
  const [queueItems, setQueueItems] = useState([]);
  const [autoOffline, setAutoOffline] = useState(true);
  const [qRunning, setQRunning] = useState(false);
  const [qDone, setQDone] = useState(0);
  const [qTotal, setQTotal] = useState(0);
  const [qCurrent, setQCurrent] = useState(null);
  const [qFailed, setQFailed] = useState([]);
  const [qNote, setQNote] = useState('');

  const activeRef = useRef(false);
  const qAbortRef = useRef(null);
  const qRunningRef = useRef(false);
  const qTriedRef = useRef(new Set());
  const qUserPausedRef = useRef(false);

  const syncChecksFromPayload = useCallback((payload) => {
    if (!Array.isArray(payload?.b2Checks)) return;
    const next = {};
    for (const c of payload.b2Checks) {
      if (c?.id) next[c.id] = c;
    }
    setChecks(next);
  }, []);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/worker/status', { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        const msg = j.error || r.statusText || 'Could not load cloud backup status.';
        throw new Error(`HTTP ${r.status}: ${msg}`);
      }
      setSt(j);
      syncChecksFromPayload(j);
      setErr('');
    } catch (e) {
      setErr(e?.message || 'Could not load cloud backup status.');
    }
  }, [syncChecksFromPayload]);

  const loadQueue = useCallback(async () => {
    try {
      const r = await fetch('/api/worker/browser-queue', { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return null;
      setQueueCount(Number(j.count) || 0);
      setQueueItems(Array.isArray(j.items) ? j.items : []);
      if (j.renderWorker) {
        setSt((prev) => (prev ? { ...prev, renderWorker: j.renderWorker, renderWorkerConfigured: j.renderWorker.configured } : prev));
      }
      return j;
    } catch {
      return null;
    }
  }, []);

  const stopQueue = useCallback((manual = false) => {
    if (manual) qUserPausedRef.current = true;
    qAbortRef.current?.abort();
    qAbortRef.current = null;
    qRunningRef.current = false;
    setQRunning(false);
    setQCurrent(null);
    if (manual) setQNote('Paused. Click Resume to continue building previews & sprites.');
  }, []);

  const runQueueLoop = useCallback(async () => {
    if (qRunningRef.current) return;
    qRunningRef.current = true;
    qUserPausedRef.current = false;
    setQRunning(true);
    setQNote('');
    const ac = new AbortController();
    qAbortRef.current = ac;

    try {
      let processed = 0;
      let totalExpected = 0;
      while (!ac.signal.aborted) {
        const data = await loadQueue();
        if (ac.signal.aborted) break;
        if (!data || data.renderWorker?.online) {
          setQNote(data?.renderWorker?.online ? 'Render is back ONLINE — handed back to Render automatically.' : '');
          break;
        }
        const pending = (data.items || []).filter((x) => !qTriedRef.current.has(x.id));
        if (!pending.length) {
          if (processed > 0) setQNote('All pending Backblaze B2 previews & sprites are done.');
          break;
        }
        if (!totalExpected) totalExpected = processed + Number(data.count || pending.length);
        setQTotal(Math.max(totalExpected, processed + pending.length));

        const item = pending[0];
        qTriedRef.current.add(item.id);
        setQCurrent({ name: item.name, kind: item.kind, stage: 'starting', pct: 0 });
        try {
          await processOfflineQueueItem(item, {
            signal: ac.signal,
            onStage: ({ stage, pct }) => {
              if (!ac.signal.aborted) setQCurrent({ name: item.name, kind: item.kind, stage, pct });
            },
          });
          processed += 1;
          setQDone((d) => d + 1);
        } catch (e) {
          if (e?.name === 'AbortError') break;
          if (e?.status === 409 && e?.reason === 'render-online') {
            setQNote('Render came back ONLINE — handed back to Render automatically.');
            break;
          }
          setQFailed((prev) => [{ name: item.name, error: String(e?.message || 'Failed').slice(0, 120) }, ...prev].slice(0, 6));
        }
      }
    } finally {
      qRunningRef.current = false;
      qAbortRef.current = null;
      setQRunning(false);
      setQCurrent(null);
      await loadQueue();
      await load();
    }
  }, [load, loadQueue]);

  const runAction = useCallback(async (action, okMsg) => {
    setBusy(action);
    setNote('');
    setErr('');
    try {
      const r = await fetch('/api/worker/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Action failed.');
      if (action === 'check-b2' && Array.isArray(j.checks)) {
        const next = {};
        for (const c of j.checks) {
          if (c?.id) next[c.id] = c;
        }
        setChecks(next);
        const bad = j.checks.filter((c) => !c.ok).length;
        setNote(
          !j.checks.length
            ? 'No Backblaze B2 accounts configured yet.'
            : bad
              ? `${bad} Backblaze B2 account${bad === 1 ? '' : 's'} unreachable.`
              : `Backblaze B2 connected (${j.checks.length} account${j.checks.length === 1 ? '' : 's'} online).`
        );
      } else if (action === 'check-render' && j.renderWorker) {
        const rw = j.renderWorker;
        setNote(
          !rw.configured
            ? 'RENDER_WORKER_URL is not configured.'
            : rw.online
              ? `Render worker is ONLINE (${rw.latencyMs ?? 0} ms).`
              : `Render worker is OFFLINE${rw.error ? ` — ${rw.error}` : ''}.`
        );
        if (rw.online && qRunningRef.current) stopQueue(false);
      } else if (action === 'mirror-db') {
        const tableCount = j.counts ? Object.keys(j.counts).length : 0;
        setNote(j.ok ? `Backup Neon DB mirrored (${tableCount} tables).` : (j.error || j.reason || 'Backup DB not configured.'));
      } else if (okMsg) {
        setNote(okMsg);
      }
      await load();
      await loadQueue();
    } catch (e) {
      setErr(e?.message || 'Action failed.');
    } finally {
      setBusy('');
    }
  }, [load, loadQueue, stopQueue]);

  const copyTemplate = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setErr('Could not copy automatically — select the template box and copy manually.');
    }
  };

  activeRef.current = Boolean(st?.busy) || qRunning || (st?.counts?.pendingToTelegram || 0) > 0 || (st?.counts?.pendingToB2 || 0) > 0;

  useEffect(() => {
    if (!admin) return undefined;
    load();
    loadQueue();
    let t;
    const loop = () => {
      t = setTimeout(async () => {
        if (document.visibilityState === 'visible') {
          await load();
          if (!qRunningRef.current) await loadQueue();
        }
        loop();
      }, activeRef.current ? 5000 : 20000);
    };
    loop();
    return () => {
      clearTimeout(t);
      qAbortRef.current?.abort();
    };
  }, [admin, load, loadQueue]);

  // Auto-start exact 1-by-1 browser builder when Render is confirmed OFF and B2 items are waiting
  useEffect(() => {
    if (!admin || !st?.b2?.configured || !autoOffline || qUserPausedRef.current) return;
    const rw = st?.renderWorker;
    if (!rw) return;
    if (rw.online) {
      if (qRunningRef.current) stopQueue(false);
      return;
    }
    const hasUntried = queueItems.some((x) => !qTriedRef.current.has(x.id));
    if (!qRunningRef.current && hasUntried) {
      runQueueLoop();
    }
  }, [admin, autoOffline, queueItems, runQueueLoop, st?.b2?.configured, st?.renderWorker, stopQueue]);

  if (!admin || (!st && !err)) return null;

  if (!st && err) {
    return (
      <section className="card-a m-storage m-cloud">
        <div className="ss-head">
          <div className="cs-head-row">
            <h2 className="vp-title">Cloud backup &amp; sync</h2>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={Boolean(busy)}
              onClick={() => { load(); loadQueue(); }}
            >
              <Icon name="refresh" size={14} strokeWidth={2.2} />Retry
            </button>
          </div>
        </div>
        <div className="cs-sections" role="alert">
          <div className="cs-conn-card is-bad">
            <div className="cs-conn-top">
              <div className="cs-conn-name">
                <GlowDot state="bad" />
                <strong>Could not read Cloud Backup &amp; Sync status</strong>
              </div>
              <span className="cs-conn-state is-bad">
                <GlowDot state="bad" size="sm" />
                Status Error
              </span>
            </div>
            <p className="cs-conn-meta">{err}</p>
            <div className="cs-fix">
              <strong>What to do:</strong>
              <ul>
                <li>If you just added or updated Vercel Environment Variables (RENDER_WORKER_URL, WORKER_SECRET, B2_*, DATABASE_URL_BACKUP), click <strong>Deployments → Redeploy</strong> in Vercel so live traffic uses them.</li>
                <li>Make sure you are signed in as Admin, then click <strong>Retry</strong> above.</li>
                <li>If this shows HTTP 500 or 504, check your Vercel Function Logs for <code>/api/worker/status</code>.</li>
              </ul>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const b2 = st?.b2 || { configured: false, accounts: [], needsMoreSpace: true, allFull: false, nextSlot: 1, nextSlotPrefix: 'B2_' };
  const accounts = Array.isArray(b2.accounts) ? b2.accounts : [];
  const counts = st?.counts || {};
  const backup = st?.backupDb || {};
  const rw = st?.renderWorker || null;
  const b2Health = summarizeB2Health(b2, checks);
  const renderHealth = summarizeRenderHealth(rw, st);

  const nextPrefix = b2.nextSlotPrefix || 'B2_';
  const nextSlot = b2.nextSlot || (accounts.length + 1);
  const template = buildEnvTemplate(nextPrefix, nextSlot);
  const alertOpen = !b2.configured || b2.allFull || b2.needsMoreSpace;
  const totalPct = b2.totalMaxBytes > 0 ? Math.min(100, Math.round((b2.totalUsedBytes / b2.totalMaxBytes) * 1000) / 10) : 0;
  const renderIsOffline = Boolean(rw && !rw.online);
  const showOfflineBox = b2.configured && (renderIsOffline || queueCount > 0 || qRunning);

  return (
    <section className="card-a m-storage m-cloud">
      <div className="ss-head">
        <div className="cs-head-row">
          <h2 className="vp-title">
            Cloud backup &amp; sync
            <InfoTip label="About cloud backup">
              Media (including Private Vault) always loads from Backblaze B2 first, with Telegram fallback for any unsynced item. Private Vault always uses short-lived signed B2 URLs and never touches the public CDN.
            </InfoTip>
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={Boolean(busy)}
            onClick={() => { load(); loadQueue(); }}
            aria-label="Refresh cloud status"
          >
            <Icon name="refresh" size={14} strokeWidth={2.2} />Refresh
          </button>
        </div>
      </div>

      {(err || st?.dbError || note) && (
        <div className="cs-banners">
          {err && (
            <div className="cs-alert is-full" role="alert">
              <Icon name="alert" size={16} strokeWidth={2.2} />
              <div>
                <strong>Refresh error</strong>
                <p>{err}</p>
              </div>
            </div>
          )}
          {st?.dbError && (
            <div className="cs-alert is-full" role="alert">
              <Icon name="alert" size={16} strokeWidth={2.2} />
              <div>
                <strong>Database query issue</strong>
                <p>{st.dbError}</p>
              </div>
            </div>
          )}
          {note && (
            <div className="cs-alert" role="status">
              <Icon name="check" size={16} strokeWidth={2.2} />
              <div>
                <p style={{ margin: 0 }}>{note}</p>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="cs-sections" role="status">
        {/* SECTION 1: LIVE CONNECTIONS (completely separated from storage & sync boxes) */}
        <div className="cs-section is-first">
          <div className="cs-sec-head">
            <h3 className="cs-sec-title">Live Connections</h3>
            <span className="cs-sec-note">Media read order: Backblaze B2 → Telegram fallback</span>
          </div>

          <div className="cs-conn-grid">
            {/* Connection 1: Backblaze B2 */}
            <div className={`cs-conn-card is-${b2Health.state}`}>
              <div className="cs-conn-top">
                <div className="cs-conn-name">
                  <GlowDot state={b2Health.state} />
                  <strong>Backblaze B2</strong>
                </div>
                <span className={`cs-conn-state is-${b2Health.state}`}>
                  <GlowDot state={b2Health.state} size="sm" />
                  {b2Health.label}
                </span>
              </div>

              <p className="cs-conn-meta">{b2Health.meta}</p>

              {accounts.length > 0 && (
                <ul className="cs-conn-list">
                  {accounts.map((acc) => {
                    const chk = checks[acc.id];
                    const dotState = chk ? (chk.ok ? 'ok' : 'bad') : (acc.isFull ? 'warn' : 'ok');
                    return (
                      <li key={acc.id}>
                        <span>
                          <GlowDot state={dotState} size="sm" />
                          {acc.label} ({acc.bucket})
                        </span>
                        <span>{chk ? (chk.ok ? `${chk.ms} ms` : 'Error') : statusText(acc.status)}</span>
                      </li>
                    );
                  })}
                </ul>
              )}

              {b2Health.fixes.length > 0 && (
                <div className="cs-fix">
                  <strong>What to do:</strong>
                  <ul>
                    {b2Health.fixes.map((f, i) => <li key={i}>{f}</li>)}
                  </ul>
                </div>
              )}

              <div className="cs-conn-foot">
                <span className="cs-sec-note">
                  {b2.configured ? `${accounts.length} bucket${accounts.length === 1 ? '' : 's'} linked` : 'Setup required'}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={Boolean(busy) || !b2.configured}
                  onClick={() => runAction('check-b2')}
                >
                  <Icon name="check" size={14} strokeWidth={2.2} />
                  {busy === 'check-b2' ? 'Testing…' : 'Test B2'}
                </button>
              </div>
            </div>

            {/* Connection 2: Render Worker */}
            <div className={`cs-conn-card is-${renderHealth.state}`}>
              <div className="cs-conn-top">
                <div className="cs-conn-name">
                  <GlowDot state={renderHealth.state} />
                  <strong>Render Worker</strong>
                </div>
                <span className={`cs-conn-state is-${renderHealth.state}`}>
                  <GlowDot state={renderHealth.state} size="sm" />
                  {renderHealth.label}
                </span>
              </div>

              <p className="cs-conn-meta">{renderHealth.meta}</p>

              {renderHealth.fixes.length > 0 && (
                <div className="cs-fix">
                  <strong>What to do:</strong>
                  <ul>
                    {renderHealth.fixes.map((f, i) => <li key={i}>{f}</li>)}
                  </ul>
                </div>
              )}

              <div className="cs-conn-foot">
                <span className="cs-sec-note">
                  {rw?.online ? 'Handles previews ≤ 500 MB & B2 ↔ TG sync' : 'Web & B2 reads stay online without Render'}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={Boolean(busy)}
                  onClick={() => runAction('check-render')}
                >
                  <Icon name="refresh" size={14} strokeWidth={2.2} />
                  {busy === 'check-render' ? 'Checking…' : 'Check Render'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 2: BACKBLAZE B2 STORAGE & MULTI-ACCOUNT SPACE */}
        <div className="cs-section">
          <div className="cs-sec-head">
            <h3 className="cs-sec-title">Backblaze B2 Storage &amp; Accounts</h3>
            <span className="cs-sec-note">Includes Private Vault (signed private URLs only)</span>
          </div>

          <div className="ss-job-count">
            <b>{b2.configured ? `${fmtBytes(b2.totalUsedBytes)} / ${fmtBytes(b2.totalMaxBytes)}` : 'Not connected'}</b>
            {b2.configured
              ? ` across ${accounts.length} Backblaze B2 account${accounts.length === 1 ? '' : 's'} (${totalPct}%)`
              : ' · add your first Backblaze B2 account below'}
          </div>
          {b2.configured && <Bar value={b2.totalUsedBytes} total={b2.totalMaxBytes} />}

          {alertOpen && (
            <div className={`cs-alert ${b2.allFull ? 'is-full' : ''}`}>
              <Icon name="alert" size={16} strokeWidth={2.2} />
              <div>
                <strong>
                  {!b2.configured
                    ? 'Connect your first Backblaze B2 account'
                    : b2.allFull
                      ? 'All Backblaze B2 accounts are full'
                      : 'Backblaze B2 is almost full (≥85%)'}
                </strong>
                <p>
                  {!b2.configured
                    ? `Add the ${nextPrefix}* variables below to Vercel and Render so new uploads and Telegram backups save to Backblaze B2.`
                    : `Create a new free Backblaze B2 bucket and paste the ${nextPrefix}* variables into Vercel and Render, then redeploy. New uploads switch automatically; older files keep reading from their existing bucket.`}
                </p>
              </div>
            </div>
          )}

          {accounts.length > 0 && (
            <div className="cs-accounts">
              {accounts.map((acc) => {
                const chk = checks[acc.id];
                const dotState = chk ? (chk.ok ? 'ok' : 'bad') : (acc.isFull ? 'warn' : 'ok');
                return (
                  <div key={acc.id} className="cs-acc">
                    <div className="cs-acc-top">
                      <div className="cs-acc-title">
                        <GlowDot state={dotState} size="sm" />
                        <strong>{acc.label}</strong>
                        <span className={`cs-tag is-${acc.status}`}>{statusText(acc.status)}</span>
                        {acc.hasCdn && <span className="cs-tag">CDN</span>}
                      </div>
                      <span className="cs-acc-usage">
                        {fmtBytes(acc.usedBytes)} / {acc.maxGb} GB ({acc.pct}%)
                      </span>
                    </div>
                    <Bar value={acc.usedBytes} total={acc.maxBytes} />
                    <div className="cs-acc-meta">
                      <span>Bucket: {acc.bucket} · {acc.region}</span>
                      {chk && (
                        <span className={chk.ok ? 'cs-acc-ok' : 'cs-acc-bad'}>
                          {chk.ok ? `Connected (${chk.ms} ms)` : `Error: ${chk.error || 'Unreachable'}`}
                        </span>
                      )}
                    </div>
                    {acc.fullReason && <p className="hint">{acc.fullReason}</p>}
                  </div>
                );
              })}
            </div>
          )}

          {(alertOpen || showTemplate) && (
            <div className="cs-template">
              <div className="cs-template-head">
                <strong>Next account env vars ({nextPrefix}*)</strong>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => copyTemplate(template)}
                >
                  <Icon name={copied ? 'check' : 'copy'} size={13} strokeWidth={2.2} />
                  {copied ? 'Copied' : 'Copy template'}
                </button>
              </div>
              <pre className="cs-code">{template}</pre>
              <p className="hint">
                Paste into both Vercel and Render Environment Variables (keys stay server-only). Add the same CORS rule to the new bucket.
              </p>
            </div>
          )}

          {!alertOpen && (
            <div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setShowTemplate((v) => !v)}
              >
                <Icon name="plus" size={14} strokeWidth={2.2} />
                {showTemplate ? 'Hide add B2 account' : 'Add another B2 account'}
              </button>
            </div>
          )}
        </div>

        {/* SECTION 3: OFFLINE BROWSER QUEUE (strictly when Render is OFF) */}
        {showOfflineBox && (
          <div className="cs-section">
            <div className="cs-sec-head">
              <h3 className="cs-sec-title">Offline Browser Previews &amp; Sprites</h3>
              <span className="cs-sec-note">Runs 1 by 1 while Render is OFF</span>
            </div>
            <div className="cs-offline-box" style={{ marginTop: 0 }}>
              <div className="cs-offline-top">
                <div className="cs-offline-title">
                  <GlowDot state={qRunning ? 'warn' : renderIsOffline ? 'bad' : 'ok'} size="sm" />
                  <strong>{qRunning ? 'Building 1 by 1 in browser' : renderIsOffline ? 'Render OFF — browser queue ready' : 'Render ON — standby'}</strong>
                </div>
                <div className="cs-offline-acts">
                  <label className="hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={autoOffline}
                      onChange={(e) => {
                        setAutoOffline(e.target.checked);
                        if (!e.target.checked && qRunning) stopQueue(true);
                      }}
                    />
                    Auto when Render OFF
                  </label>
                  {qRunning ? (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => stopQueue(true)}>
                      <Icon name="pause" size={13} strokeWidth={2.3} />Pause
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={!renderIsOffline || queueCount === 0}
                      title={!renderIsOffline ? 'Render is online and handles previews automatically' : undefined}
                      onClick={() => {
                        qTriedRef.current.clear();
                        setQFailed([]);
                        setQDone(0);
                        setQTotal(queueCount);
                        runQueueLoop();
                      }}
                    >
                      <Icon name="play" size={13} strokeWidth={2.3} />{qDone > 0 ? 'Resume' : 'Start now'}
                    </button>
                  )}
                </div>
              </div>

              <div className="ss-job-count">
                <b>{qDone.toLocaleString()} / {Math.max(qTotal, qDone + queueCount).toLocaleString()}</b> built
                {` · ${queueCount} B2 item${queueCount === 1 ? '' : 's'} waiting for preview or 5×5 sprites`}
                {qFailed.length > 0 ? ` · ${qFailed.length} failed` : ''}
              </div>
              <Bar value={qCurrent ? qCurrent.pct : qDone} total={qCurrent ? 100 : Math.max(1, qTotal, qDone + queueCount)} />

              {qCurrent ? (
                <div className="cs-offline-cur">
                  <strong title={qCurrent.name}>{qCurrent.name}</strong>
                  <span>{qCurrent.stage} · {qCurrent.pct}%</span>
                </div>
              ) : (
                <p className="hint">
                  {renderIsOffline
                    ? (queueCount > 0
                      ? 'Keep this tab open to generate exact 960px previews and 5×5 sprite sheets 1 by 1 directly into Backblaze B2.'
                      : 'Every Backblaze B2 item already has its preview and sprites.')
                    : 'Render is online — previews and 5×5 sprites run on Render automatically.'}
                </p>
              )}
              {qNote && <p className="hint">{qNote}</p>}
              {qFailed.length > 0 && (
                <p className="hint">Last browser build issue ({qFailed[0].name}): {qFailed[0].error}</p>
              )}
            </div>
          </div>
        )}

        {/* SECTION 4: TWO-WAY SYNC & DUAL NEON DATABASES (separate boxes) */}
        <div className="cs-section">
          <div className="cs-sec-head">
            <h3 className="cs-sec-title">Sync &amp; Databases</h3>
            <span className="cs-sec-note">Forever-deleted items are wiped from B2 and kept only in Telegram</span>
          </div>

          <div className="cs-grid" style={{ marginTop: 0 }}>
            <div className="cs-box">
              <div className="cs-box-head">
                <strong>
                  <GlowDot state={st?.telegramConfigured ? 'ok' : 'bad'} size="sm" />
                  Telegram ↔ B2 Sync
                </strong>
                <span>{st?.telegramConfigured ? 'TG linked' : 'TG off'}</span>
              </div>
              <dl className="cs-kv">
                <dt>In Backblaze B2</dt>
                <dd>{counts.inB2 || 0} / {counts.total || 0}</dd>
                <dt>In Telegram</dt>
                <dd>{counts.inTelegram || 0} / {counts.total || 0}</dd>
                <dt>Waiting B2 → TG</dt>
                <dd>{counts.pendingToTelegram || 0}</dd>
                <dt>Waiting TG → B2</dt>
                <dd>{counts.pendingToB2 || 0}</dd>
                {(counts.failed || 0) > 0 && (
                  <>
                    <dt>Sync retries maxed</dt>
                    <dd>{counts.failed}</dd>
                  </>
                )}
              </dl>
              {!st?.telegramConfigured && (
                <div className="cs-fix">
                  <strong>What to do:</strong>
                  Add TELEGRAM_API_ID, TELEGRAM_API_HASH, TELEGRAM_SESSION, and TELEGRAM_CHAT_ID to Render (and Vercel if you want fallback streaming).
                </div>
              )}
              {st?.current && (
                <p className="hint">
                  Syncing ({st.current.dir}): {st.current.name || st.current.id} · {st.current.stage}
                  {st.current.pct ? ` ${st.current.pct}%` : ''}
                </p>
              )}
              <div className="cs-conn-foot">
                <span />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={Boolean(busy)}
                  onClick={() => runAction('wake', 'Sync signal sent to worker.')}
                >
                  <Icon name="upload" size={14} strokeWidth={2.2} />
                  {busy === 'wake' ? 'Waking…' : 'Sync now'}
                </button>
              </div>
            </div>

            <div className="cs-box">
              <div className="cs-box-head">
                <strong>
                  <GlowDot state={st?.dbError ? 'bad' : backup.configured ? (backup.lastError ? 'warn' : 'ok') : 'bad'} size="sm" />
                  Dual Neon Databases
                </strong>
                <span>Role: {st?.role || 'all'}</span>
              </div>
              <dl className="cs-kv">
                <dt>Primary Neon DB #1</dt>
                <dd>{st?.dbError ? 'Error' : backup.readingFallback ? 'Fallback active' : st?.hasPrimaryDb === false ? 'Not set' : 'Connected'}</dd>
                <dt>Backup Neon DB #2</dt>
                <dd>{backup.configured ? 'Connected' : 'Not attached'}</dd>
                <dt>Last DB mirror</dt>
                <dd>{fmtWhen(backup.lastSyncAt)}</dd>
                <dt>Active read DB</dt>
                <dd>{backup.readingFallback ? 'Backup DB #2' : 'Primary DB #1'}</dd>
              </dl>
              {!backup.configured && (
                <div className="cs-fix">
                  <strong>What to do:</strong>
                  Create a 2nd Neon database and add its URL as DATABASE_URL_BACKUP in Vercel and Render (redeploy if just added), then click Mirror DB #2.
                </div>
              )}
              {backup.lastError && <p className="hint">Backup DB note: {backup.lastError}</p>}
              <div className="cs-conn-foot">
                <span />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={Boolean(busy) || !backup.configured}
                  onClick={() => runAction('mirror-db')}
                >
                  <Icon name="layers" size={14} strokeWidth={2.2} />
                  {busy === 'mirror-db' ? 'Mirroring…' : 'Mirror DB #2'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {st?.lastError && (
          <div className="cs-section">
            <p className="hint">Last sync issue: {st.lastError}</p>
          </div>
        )}
      </div>
    </section>
  );
}
