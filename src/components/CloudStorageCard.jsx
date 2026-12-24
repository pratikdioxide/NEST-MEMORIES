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

function renderBadge(rw) {
  if (!rw || !rw.configured) return { label: 'Not configured', cls: '' };
  if (rw.online) return { label: rw.self ? 'Online (local)' : `Online · ${rw.latencyMs ?? 0} ms`, cls: 'is-active' };
  return { label: 'Offline / Sleeping', cls: 'is-full' };
}

/* Settings -> Storage -> Cloud backup & sync (admin only).
   - Multi-account Backblaze B2 health, usage bars, capacity alerts & copyable env template.
   - Live Render worker ON/OFF auto-detection badge with instant Check Render button.
   - Exact 1-by-1 browser offline preview & 5x5 sprite queue (runs strictly when Render is OFF,
     uploading straight to Backblaze B2 with zero Vercel bandwidth).
   - Telegram <-> B2 sync counts and Dual Neon DB status. */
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
  const [qCurrent, setQCurrent] = useState(null); // { name, kind, stage, pct }
  const [qFailed, setQFailed] = useState([]); // [{ name, error }]
  const [qNote, setQNote] = useState('');

  const activeRef = useRef(false);
  const qAbortRef = useRef(null);
  const qRunningRef = useRef(false);
  const qTriedRef = useRef(new Set());
  const qUserPausedRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/worker/status', { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not load cloud backup status.');
      setSt(j);
      setErr('');
    } catch (e) {
      setErr(e?.message || 'Could not load cloud backup status.');
    }
  }, []);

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
              ? `${bad} account${bad === 1 ? '' : 's'} failed the connection test.`
              : `All ${j.checks.length} Backblaze B2 account${j.checks.length === 1 ? '' : 's'} reachable.`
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

  const b2 = st?.b2 || { configured: false, accounts: [], needsMoreSpace: true, allFull: false, nextSlot: 1, nextSlotPrefix: 'B2_' };
  const accounts = Array.isArray(b2.accounts) ? b2.accounts : [];
  const counts = st?.counts || {};
  const backup = st?.backupDb || {};
  const rw = st?.renderWorker || null;
  const rBadge = renderBadge(rw);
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
              Media always loads from Backblaze B2 / Cloudflare CDN first; anything not yet in B2 falls back to Telegram. When Render is ON, Render handles previews &amp; 5×5 sprites (≤ 500 MB) and two-way sync. When Render is auto-detected OFF, this browser can build exact previews &amp; 5×5 sprites 1 by 1 directly into Backblaze B2.
            </InfoTip>
          </h2>
          <div className="cs-offline-acts">
            <span className={`cs-tag ${rBadge.cls}`} title={rw?.error || (rw?.checkedAt ? `Checked ${fmtWhen(rw.checkedAt)}` : undefined)}>
              Render: {rBadge.label}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={Boolean(busy)}
              onClick={() => load()}
              aria-label="Refresh cloud status"
            >
              <Icon name="refresh" size={14} strokeWidth={2.2} />Refresh
            </button>
          </div>
        </div>
      </div>

      <div className="ss-job" role="status">
        <div className="ss-job-count">
          <b>{b2.configured ? `${fmtBytes(b2.totalUsedBytes)} / ${fmtBytes(b2.totalMaxBytes)}` : 'Not connected'}</b>
          {b2.configured
            ? ` across ${accounts.length} Backblaze B2 account${accounts.length === 1 ? '' : 's'} (${totalPct}%)`
            : ' · connect Backblaze B2 in Vercel & Render env'}
        </div>
        {b2.configured && <Bar value={b2.totalUsedBytes} total={b2.totalMaxBytes} />}

        {/* Offline browser preview & sprite queue (runs strictly 1-by-1 when Render is OFF) */}
        {showOfflineBox && (
          <div className="cs-offline-box">
            <div className="cs-offline-top">
              <div className="cs-offline-title">
                <Icon name="video" size={15} strokeWidth={2.2} />
                <strong>Offline browser previews &amp; sprites</strong>
                <span className={`cs-tag ${qRunning ? 'is-warning' : renderIsOffline ? 'is-full' : 'is-active'}`}>
                  {qRunning ? 'Running 1 by 1' : renderIsOffline ? 'Render OFF' : 'Render ON (standby)'}
                </span>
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
                    ? 'Render is offline. Keeps this tab open to build exact 960px previews and 5×5 sprite sheets 1 by 1 directly into Backblaze B2.'
                    : 'Render is offline, and every Backblaze B2 item already has its preview and sprites.')
                  : 'Render is online — previews and 5×5 sprites run on Render automatically.'}
              </p>
            )}
            {qNote && <p className="hint">{qNote}</p>}
            {qFailed.length > 0 && (
              <p className="hint">Last browser build issue ({qFailed[0].name}): {qFailed[0].error}</p>
            )}
          </div>
        )}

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
                  : `Create a new free Backblaze B2 bucket and paste the ${nextPrefix}* variables into Vercel and Render, then redeploy. New uploads switch automatically; older files stay readable from their original bucket.`}
              </p>
            </div>
          </div>
        )}

        {accounts.length > 0 && (
          <div className="vp-issues">
            <h4 className="vp-h">
              <Icon name="layers" size={14} strokeWidth={2.2} />
              Backblaze B2 accounts
              <small>{accounts.length} connected</small>
            </h4>
            <div className="cs-accounts">
              {accounts.map((acc) => {
                const chk = checks[acc.id];
                return (
                  <div key={acc.id} className="cs-acc">
                    <div className="cs-acc-top">
                      <div className="cs-acc-title">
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
              Paste into both Vercel and Render Environment Variables (keys stay server-only, never in browser code). Add the same CORS rule to the new bucket.
            </p>
          </div>
        )}

        <div className="cs-grid">
          <div className="cs-box">
            <div className="cs-box-head">
              <strong><Icon name="refresh" size={13} strokeWidth={2.2} />Telegram ↔ B2 Sync</strong>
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
            {st?.current && (
              <p className="hint">
                Syncing ({st.current.dir}): {st.current.name || st.current.id} · {st.current.stage}
                {st.current.pct ? ` ${st.current.pct}%` : ''}
              </p>
            )}
          </div>

          <div className="cs-box">
            <div className="cs-box-head">
              <strong><Icon name="shield" size={13} strokeWidth={2.2} />Databases &amp; Worker</strong>
              <span>Role: {st?.role || 'all'}</span>
            </div>
            <dl className="cs-kv">
              <dt>Render worker</dt>
              <dd>{rBadge.label}</dd>
              <dt>Last Render check</dt>
              <dd>{fmtWhen(rw?.checkedAt)}</dd>
              <dt>Backup Neon DB #2</dt>
              <dd>{backup.configured ? 'Connected' : 'Not attached'}</dd>
              <dt>Last DB mirror</dt>
              <dd>{fmtWhen(backup.lastSyncAt)}</dd>
              <dt>Reading from</dt>
              <dd>{backup.readingFallback ? 'Backup DB #2' : 'Primary DB #1'}</dd>
              <dt>Media read order</dt>
              <dd>B2 → TG fallback</dd>
            </dl>
            {rw?.error && <p className="hint">Render note: {rw.error}</p>}
            {backup.lastError && <p className="hint">Backup DB note: {backup.lastError}</p>}
          </div>
        </div>

        <div className="ss-job-btns">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={Boolean(busy)}
            onClick={() => runAction('check-render')}
          >
            <Icon name="refresh" size={14} strokeWidth={2.2} />
            {busy === 'check-render' ? 'Checking…' : 'Check Render'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={Boolean(busy) || !b2.configured}
            onClick={() => runAction('check-b2')}
          >
            <Icon name="check" size={14} strokeWidth={2.2} />
            {busy === 'check-b2' ? 'Testing…' : 'Test B2 connection'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={Boolean(busy)}
            onClick={() => runAction('wake', 'Sync signal sent to worker.')}
          >
            <Icon name="upload" size={14} strokeWidth={2.2} />
            {busy === 'wake' ? 'Waking…' : 'Sync now'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={Boolean(busy) || !backup.configured}
            onClick={() => runAction('mirror-db')}
          >
            <Icon name="layers" size={14} strokeWidth={2.2} />
            {busy === 'mirror-db' ? 'Mirroring…' : 'Mirror DB #2'}
          </button>
          {!alertOpen && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowTemplate((v) => !v)}
            >
              <Icon name="plus" size={14} strokeWidth={2.2} />
              {showTemplate ? 'Hide add account' : 'Add B2 account'}
            </button>
          )}
        </div>

        {note && <p className="hint">{note}</p>}
        {st?.lastError && <p className="hint">Last sync issue: {st.lastError}</p>}
        {err && <p className="hint">{err}</p>}
      </div>
    </section>
  );
}
