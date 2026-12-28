'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import InfoTip from './InfoTip';
import { useSession } from '../core/session';
import { isAdmin } from '../core/users';
import { processOfflineQueueItem } from '../core/offlineMediaBuilder';
import { fmtBytes } from '../core/utils';

function Bar({ value, total, live = false, indeterminate = false }) {
  const pct = total > 0 ? Math.min(100, Math.max(value > 0 ? 2 : 0, Math.round((value / total) * 100))) : 0;
  return (
    <span className={`ss-bar ${live ? 'is-live' : ''} ${indeterminate ? 'is-indeterminate' : ''}`} aria-hidden="true">
      <i style={indeterminate ? undefined : { width: `${pct}%` }} />
    </span>
  );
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
    `${prefix}ENDPOINT=s3.us-east-005.backblazeb2.com`,
    `${prefix}REGION=us-east-005`,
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

function corsOriginMatchesClient(allowedOrigins = [], currentOrigin = '') {
  if (!Array.isArray(allowedOrigins) || !allowedOrigins.length) return false;
  const target = String(currentOrigin || '').trim().toLowerCase().replace(/\/+$/, '');
  if (!target) return true;
  for (const rawRule of allowedOrigins) {
    const rule = String(rawRule || '').trim().toLowerCase().replace(/\/+$/, '');
    if (!rule) continue;
    if (rule === '*' || rule === target) return true;
    if (rule.includes('*')) {
      const escaped = rule.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
      if (new RegExp(`^${escaped}$`, 'i').test(target)) return true;
    }
  }
  return false;
}

function summarizeRenderHealth(rw, st, apiErr) {
  if (apiErr && !st) {
    return {
      state: 'bad',
      label: 'Disconnected',
      meta: 'Could not reach server to check Render Worker.',
      fixes: ['Fix the server connection / admin session error above, then click Check Render.'],
    };
  }
  if (!rw || !rw.configured) {
    return {
      state: 'bad',
      label: 'Not configured',
      meta: 'RENDER_WORKER_URL is not detected on this deployment.',
      fixes: [
        'Deploy the worker service on Render (APP_ROLE=worker) using render.yaml.',
        'Set RENDER_WORKER_URL and WORKER_SECRET in Vercel env vars, then click Deployments → Redeploy.',
      ],
    };
  }
  if (rw.online) {
    if (!rw.self && st?.hasWorkerSecret === false) {
      return {
        state: 'warn',
        label: 'Online (no secret)',
        meta: `Render responded in ${rw.latencyMs ?? 0} ms, but WORKER_SECRET is missing on Vercel.`,
        fixes: ['Add matching WORKER_SECRET to both Vercel and Render env vars and redeploy.'],
      };
    }
    return {
      state: 'ok',
      label: rw.self ? 'Connected (local)' : `Connected · ${rw.latencyMs ?? 0} ms`,
      meta: rw.self
        ? 'Worker running in this process (two-way sync, ffmpeg previews & sprites active).'
        : `Render worker online${rw.targetHost ? ` (${rw.targetHost})` : ''}. Checked ${fmtWhen(rw.checkedAt)}.`,
      fixes: [],
    };
  }
  const is404 = rw.httpStatus === 404 || /404/.test(rw.error || '');
  const fixes = is404
    ? [
        `Check RENDER_WORKER_URL on Vercel matches your live Render Web Service URL (${rw.targetHost || 'https://YOUR-WORKER.onrender.com'}).`,
        'On Render, verify APP_ROLE=worker and click Manual Deploy → Deploy latest commit so /api/ping is live.',
      ]
    : [
        'Open Render dashboard to check if the worker is sleeping or suspended.',
        'Click Check Render or point UptimeRobot at YOUR_RENDER_URL/api/ping (every 5 min).',
      ];
  if (st?.hasWorkerSecret === false) {
    fixes.unshift('Set matching WORKER_SECRET on Vercel and Render, then redeploy.');
  }
  return {
    state: 'bad',
    label: 'Offline',
    meta: `${rw.error || 'Offline or suspended'} · Checked ${fmtWhen(rw.checkedAt)}.`,
    fixes,
  };
}

function summarizeTelegramHealth(st, counts, apiErr) {
  if (apiErr && !st) {
    return {
      state: 'bad',
      label: 'Disconnected',
      meta: 'Waiting for server status.',
      fixes: ['Sign in as Admin and click Refresh to verify Telegram sync status.'],
    };
  }
  if (!st?.telegramConfigured) {
    return {
      state: 'bad',
      label: 'Not configured',
      meta: 'Telegram channel backup is not connected.',
      fixes: [
        'Add TELEGRAM_API_ID, TELEGRAM_API_HASH, TELEGRAM_SESSION, and TELEGRAM_CHAT_ID to Render and Vercel, then redeploy.',
      ],
    };
  }
  const pending = (counts.pendingToTelegram || 0) + (counts.pendingToB2 || 0);
  if ((counts.failed || 0) > 0) {
    return {
      state: 'warn',
      label: 'Linked (retries)',
      meta: `${counts.failed} item${counts.failed === 1 ? '' : 's'} hit sync retry limit.`,
      fixes: ['Check Render logs and click Sync now.'],
    };
  }
  return {
    state: 'ok',
    label: pending > 0 ? `Syncing (${pending})` : 'Connected',
    meta: 'Forever-deleted items stay in Telegram & are wiped from B2.',
    fixes: [],
  };
}

function summarizeDbHealth(st, backup, apiErr) {
  if (apiErr && !st) {
    return {
      state: 'bad',
      label: 'Disconnected',
      meta: 'Could not verify Neon DB #1 & #2 status.',
      fixes: ['Verify DATABASE_URL & DATABASE_URL_BACKUP in Vercel and Redeploy.'],
    };
  }
  if (st?.dbError) {
    return {
      state: 'bad',
      label: 'DB #1 Error',
      meta: st.dbError,
      fixes: ['Check DATABASE_URL on Vercel/Neon and click Refresh.'],
    };
  }
  if (!backup?.configured) {
    return {
      state: 'warn',
      label: 'DB #2 missing',
      meta: 'Primary Neon DB #1 connected · Backup DB #2 not attached.',
      fixes: [
        'Add DATABASE_URL_BACKUP to Vercel and Render, redeploy, then click Mirror DB #2.',
      ],
    };
  }
  if (backup.lastError) {
    return {
      state: 'warn',
      label: 'Mirror issue',
      meta: backup.lastError,
      fixes: ['Confirm DATABASE_URL_BACKUP is reachable from Neon, then click Mirror DB #2.'],
    };
  }
  return {
    state: 'ok',
    label: backup.readingFallback ? 'Fallback DB #2' : 'Both Connected',
    meta: `Primary #1 + Backup #2 active · Role: ${st?.role || 'all'}`,
    fixes: [],
  };
}

function summarizeB2AccountHealth(acc, chk, currentOrigin = '') {
  if (chk && !chk.ok) {
    const firstErr = chk.error || 'Unreachable';
    const fixes = [];
    if (/access denied|403/i.test(firstErr)) {
      fixes.push(`Verify ${acc.id === 'b2_1' ? 'B2_' : `B2_${acc.slot}_`}KEY_ID, APPLICATION_KEY, and bucket permissions.`);
    } else if (/bucket not found|404/i.test(firstErr)) {
      fixes.push(`Check ${acc.id === 'b2_1' ? 'B2_' : `B2_${acc.slot}_`}BUCKET spelling and matching ENDPOINT / REGION.`);
    } else {
      fixes.push('Verify ENDPOINT & REGION in Vercel and Render env vars.');
    }
    return { state: 'bad', needsCors: false, label: 'Error', meta: firstErr, fixes };
  }
  if (chk?.ok && chk.cors?.checked) {
    if (!chk.cors.configured || !chk.cors.hasPut) {
      return {
        state: 'warn',
        needsCors: true,
        label: 'CORS missing',
        meta: `Connected (${chk.ms} ms) · Direct browser uploads blocked until bucket CORS allows PUT & GET.`,
        fixes: [
          'Click Enable CORS below to allow browser uploads.',
          'The CORS options on the Backblaze website only allow downloads, so they will not clear this warning.',
        ],
      };
    }
    if (currentOrigin && !corsOriginMatchesClient(chk.cors.origins, currentOrigin)) {
      return {
        state: 'warn',
        needsCors: true,
        label: 'CORS mismatch',
        meta: `Connected (${chk.ms} ms) · Bucket CORS does not include ${currentOrigin}.`,
        fixes: ['Click Enable CORS below to allow this origin automatically.'],
      };
    }
  }
  if (acc.isFull) {
    return {
      state: 'warn',
      needsCors: false,
      label: chk?.ok ? `Full · ${chk.ms} ms` : 'Full',
      meta: acc.fullReason || 'Account reached storage limit — new uploads route to next B2 account.',
      fixes: [],
    };
  }
  if (chk?.ok) {
    return {
      state: 'ok',
      needsCors: !chk.cors?.checked,
      label: `Connected · ${chk.ms} ms`,
      meta: `Bucket: ${acc.bucket} · ${acc.region}${chk.cors?.checked ? ' · CORS OK' : ''}`,
      fixes: [],
    };
  }
  return {
    state: 'ok',
    needsCors: true,
    label: statusText(acc.status),
    meta: `Bucket: ${acc.bucket} · ${acc.region}`,
    fixes: [],
  };
}

/* Settings -> Storage -> Cloud backup & sync (admin only).
   2-per-row PC grid for all live connections:
   - Fixed boxes: Render Worker, Telegram Storage, Neon Databases (#1 & #2)
   - Dynamic Backblaze B2 boxes: 1 box when unconfigured, or 1 dedicated box per connected Backblaze account (scales automatically as you add B2_2_, B2_3_, ...)
   Plus combined B2 storage total, Next Account env template, and Offline 1-by-1 Browser Queue when Render is OFF. */
export default function CloudStorageCard({ standalone = false }) {
  const me = useSession();
  const admin = isAdmin(me);
  const [st, setSt] = useState(null);
  const [checks, setChecks] = useState({});
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);
  const [showTemplate, setShowTemplate] = useState(false);
  const [note, setNote] = useState('');

  // Multi-server Render failover UI state
  const [showAddSrv, setShowAddSrv] = useState(false);
  const [srvForm, setSrvForm] = useState({ label: '', url: '', serviceId: '' });
  const [srvErr, setSrvErr] = useState('');
  const [confirmRemoveId, setConfirmRemoveId] = useState('');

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

  const load = useCallback(async ({ keepError = false } = {}) => {
    try {
      const r = await fetch('/api/worker/status', { cache: 'no-store' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        const msg = j.error || r.statusText || 'Could not load cloud backup status.';
        throw new Error(`HTTP ${r.status}: ${msg}`);
      }
      setSt(j);
      syncChecksFromPayload(j);
      if (!keepError) setErr('');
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

  const runAction = useCallback(async (action, okMsg, extra = {}) => {
    const busyKey = extra.accountId ? `${action}:${extra.accountId}` : action;
    setBusy(busyKey);
    setNote('');
    setErr('');
    let hadActionErr = false;
    try {
      const r = await fetch('/api/worker/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...extra }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`HTTP ${r.status}: ${j.error || 'Action failed.'}`);
      if (action === 'check-b2' && Array.isArray(j.checks)) {
        setChecks((prev) => {
          const next = extra.accountId ? { ...prev } : {};
          for (const c of j.checks) {
            if (c?.id) next[c.id] = c;
          }
          return next;
        });
        const bad = j.checks.filter((c) => !c.ok).length;
        const missingCors = j.checks.filter((c) => c.ok && c.cors?.checked && (!c.cors.configured || !c.cors.hasPut)).length;
        setNote(
          !j.checks.length
            ? 'No Backblaze B2 accounts configured yet.'
            : bad
              ? `${bad} Backblaze B2 bucket${bad === 1 ? '' : 's'} unreachable.`
              : missingCors
                ? `Backblaze B2 connected, but ${missingCors} bucket${missingCors === 1 ? '' : 's'} need CORS enabled for direct uploads.`
                : `Backblaze B2 connected (${j.checks.length} bucket${j.checks.length === 1 ? '' : 's'} online · CORS OK).`
        );
      } else if (action === 'fix-b2-cors') {
        if (Array.isArray(j.checks)) {
          const next = {};
          for (const c of j.checks) {
            if (c?.id) next[c.id] = c;
          }
          setChecks(next);
        }
        if (j.ok) {
          setNote(
            j.alreadyEnabled
              ? `CORS is already active on bucket ${j.bucket || extra.accountId}. Try uploading photos/videos now.`
              : `CORS enabled on bucket ${j.bucket || extra.accountId}. Try uploading photos/videos now.`
          );
        } else {
          hadActionErr = true;
          setErr(j.error || 'Could not update Backblaze B2 CORS rule.');
        }
      } else if (action === 'check-render' && j.renderWorker) {
        const rw = j.renderWorker;
        const totalSrv = Number(rw.serverCount) || 0;
        const onSrv = Number(rw.onlineCount) || 0;
        setNote(
          !rw.configured
            ? 'No Render worker servers configured.'
            : rw.online
              ? totalSrv > 1
                ? `${onSrv} of ${totalSrv} Render servers ONLINE · Active: ${rw.activeLabel || 'Render'} (${rw.latencyMs ?? 0} ms).`
                : `Render worker is ONLINE (${rw.latencyMs ?? 0} ms).`
              : `All Render servers are OFFLINE${rw.error ? ` — ${rw.error}` : ''}.`
        );
        if (rw.online && qRunningRef.current) stopQueue(false);
      } else if (action === 'wake') {
        const who = j.usedWorkerLabel ? ` (${j.usedWorkerLabel}${j.failover ? ' · failover' : ''})` : '';
        setNote(`Sync signal sent${who}.`);
      } else if (action === 'mirror-db') {
        const tableCount = j.counts ? Object.keys(j.counts).length : 0;
        const rowTotal = j.counts ? Object.values(j.counts).reduce((a, b) => a + (Number(b) || 0), 0) : 0;
        if (j.ok) {
          setNote(`Backup Neon DB #2 mirrored (${tableCount} tables · ${rowTotal.toLocaleString()} rows).`);
        } else {
          hadActionErr = true;
          setErr(j.error || j.reason || 'Backup DB mirror failed.');
        }
      } else if (okMsg) {
        setNote(okMsg);
      }
      await load({ keepError: hadActionErr });
      await loadQueue();
    } catch (e) {
      setErr(e?.message || 'Action failed.');
    } finally {
      setBusy('');
    }
  }, [load, loadQueue, stopQueue]);

  const handleAddServer = async (e) => {
    e.preventDefault();
    setSrvErr('');
    setBusy('add-server');
    setNote('');
    try {
      const r = await fetch('/api/worker/servers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: srvForm.label.trim(),
          url: srvForm.url.trim(),
          serviceId: srvForm.serviceId.trim(),
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not add Render server.');
      setSrvForm({ label: '', url: '', serviceId: '' });
      setShowAddSrv(false);
      setNote(`Added Render server "${j.worker?.label || 'Server'}".`);
      await load();
      await loadQueue();
    } catch (ex) {
      setSrvErr(ex?.message || 'Could not add Render server.');
    } finally {
      setBusy('');
    }
  };

  const handleUpdateServer = async (id, patch, okText = '') => {
    setBusy(`srv:${id}`);
    setErr('');
    setNote('');
    try {
      const r = await fetch('/api/worker/servers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ...patch }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not update Render server.');
      if (okText) setNote(okText);
      await load();
      await loadQueue();
    } catch (ex) {
      setErr(ex?.message || 'Could not update Render server.');
    } finally {
      setBusy('');
    }
  };

  const handleMoveServer = async (srvList, idx, dir) => {
    const cur = srvList[idx];
    const target = srvList[idx + dir];
    if (!cur || !target || cur.source !== 'db' || target.source !== 'db') return;
    setBusy(`srv:${cur.id}`);
    setErr('');
    try {
      const curPri = Number(cur.priority) || (idx + 1) * 10;
      const targetPri = Number(target.priority) || (idx + dir + 1) * 10;
      const nextCurPri = curPri === targetPri ? targetPri + dir : targetPri;
      const nextTargetPri = curPri === targetPri ? curPri - dir : curPri;
      const r1 = await fetch('/api/worker/servers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: cur.id, priority: nextCurPri }),
      });
      if (!r1.ok) throw new Error((await r1.json().catch(() => ({}))).error || 'Could not reorder servers.');
      const r2 = await fetch('/api/worker/servers', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: target.id, priority: nextTargetPri }),
      });
      if (!r2.ok) throw new Error((await r2.json().catch(() => ({}))).error || 'Could not reorder servers.');
      setNote(`Updated failover order for "${cur.label}".`);
      await load();
    } catch (ex) {
      setErr(ex?.message || 'Could not reorder servers.');
    } finally {
      setBusy('');
    }
  };

  const handleDeleteServer = async (srv) => {
    if (confirmRemoveId !== srv.id) {
      setConfirmRemoveId(srv.id);
      return;
    }
    setBusy(`srv:${srv.id}`);
    setErr('');
    setNote('');
    setConfirmRemoveId('');
    try {
      const r = await fetch(`/api/worker/servers?id=${encodeURIComponent(srv.id)}`, { method: 'DELETE' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not remove Render server.');
      setNote(`Removed "${srv.label}".`);
      await load();
      await loadQueue();
    } catch (ex) {
      setErr(ex?.message || 'Could not remove Render server.');
    } finally {
      setBusy('');
    }
  };

  const copyTemplate = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setErr('Could not copy automatically — select the template box and copy manually.');
    }
  };

  const previewsMeta = st?.previews || null;
  activeRef.current = Boolean(st?.busy)
    || qRunning
    || (st?.counts?.pendingToTelegram || 0) > 0
    || (st?.counts?.pendingToB2 || 0) > 0
    || (previewsMeta?.b2Waiting || 0) > 0
    || queueCount > 0;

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
      }, activeRef.current ? 3000 : 15000);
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
  const renderWorkers = Array.isArray(st?.renderWorkers) ? st.renderWorkers : [];
  const hasRenderApiKey = Boolean(st?.hasRenderApiKey);

  const renderHealth = summarizeRenderHealth(rw, st, err);
  const tgHealth = summarizeTelegramHealth(st, counts, err);
  const dbHealth = summarizeDbHealth(st, backup, err);

  const nextPrefix = b2.nextSlotPrefix || 'B2_';
  const nextSlot = b2.nextSlot || (accounts.length + 1);
  const template = buildEnvTemplate(nextPrefix, nextSlot);
  const alertOpen = Boolean(st) && (!b2.configured || b2.allFull || b2.needsMoreSpace);
  const renderIsOffline = Boolean(rw && !rw.online);
  const showOfflineBox = b2.configured && (renderIsOffline || queueCount > 0 || qRunning);

  const onlineWorkersCount = renderWorkers.filter((w) => w.enabled && w.online).length;
  const enabledWorkersCount = renderWorkers.filter((w) => w.enabled).length;

  return (
    <section className={`card-a m-storage m-cloud ${standalone ? 'is-standalone' : ''}`}>
      <div className="ss-head">
        <div className="cs-head-row">
          <h2 className="vp-title">
            {standalone ? 'Live overview' : 'Cloud backup & sync'}
            <InfoTip label="About cloud backup">
              On web (Vercel), media (including Private Vault) loads strictly from Backblaze B2 — unsynced Telegram items show a preview card &amp; notice until Render syncs them. Private Vault always uses short-lived signed B2 URLs and never touches the public CDN.
            </InfoTip>
          </h2>
          <div className="cs-foot-btns">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={Boolean(busy)}
              onClick={() => runAction('check-render')}
            >
              <Icon name="server" size={14} strokeWidth={2.2} />
              {busy === 'check-render' ? 'Checking…' : 'Check servers'}
            </button>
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
      </div>

      {(err || st?.dbError || note) && (
        <div className="cs-banners">
          {err && (
            <div className="cs-alert is-full" role="alert">
              <Icon name="alert" size={16} strokeWidth={2.2} />
              <div>
                <strong>Status error</strong>
                <p>{err}</p>
              </div>
            </div>
          )}
          {st?.dbError && !err && (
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
        {/* SECTION 1: RENDER FAILOVER SERVERS & REAL BANDWIDTH */}
        <div className="cs-section is-first">
          <div className="cs-srv-head">
            <div>
              <h3 className="cs-sec-title">Render Servers ({onlineWorkersCount} / {enabledWorkersCount} online)</h3>
              <span className="cs-sec-note">
                Failover order: tries the first online server and switches automatically if it goes down.
              </span>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={Boolean(busy)}
              onClick={() => { setShowAddSrv((v) => !v); setSrvErr(''); }}
            >
              <Icon name={showAddSrv ? 'close' : 'plus'} size={14} strokeWidth={2.2} />
              {showAddSrv ? 'Cancel' : 'Add Render server'}
            </button>
          </div>

          {showAddSrv && (
            <form className="cs-add-form" onSubmit={handleAddServer}>
              <div className="cs-add-grid">
                <label className="cs-add-field">
                  <span>Label</span>
                  <input
                    className="field"
                    type="text"
                    maxLength={60}
                    placeholder="Render Backup #2"
                    value={srvForm.label}
                    onChange={(e) => setSrvForm((f) => ({ ...f, label: e.target.value }))}
                  />
                </label>
                <label className="cs-add-field">
                  <span>Server URL (HTTPS)</span>
                  <input
                    className="field"
                    type="url"
                    required
                    placeholder="https://nest-worker-2.onrender.com"
                    value={srvForm.url}
                    onChange={(e) => setSrvForm((f) => ({ ...f, url: e.target.value }))}
                  />
                </label>
                <label className="cs-add-field">
                  <span>Service ID (optional)</span>
                  <input
                    className="field"
                    type="text"
                    maxLength={50}
                    placeholder="srv-xxxxxxxxx"
                    value={srvForm.serviceId}
                    onChange={(e) => setSrvForm((f) => ({ ...f, serviceId: e.target.value }))}
                  />
                </label>
              </div>
              {srvErr && <p className="pc-err" style={{ margin: 0 }}>{srvErr}</p>}
              <div className="cs-add-foot">
                <span className="cs-bw-note">
                  Each server must share the same <code>WORKER_SECRET</code> env var. Service ID is optional and only used to read real bandwidth.
                </span>
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy === 'add-server' || !srvForm.url.trim()}>
                  <Icon name="plus" size={14} strokeWidth={2.2} />
                  {busy === 'add-server' ? 'Adding…' : 'Save server'}
                </button>
              </div>
            </form>
          )}

          {renderWorkers.length === 0 ? (
            <div className="cs-srv-empty">
              <strong>No Render servers added yet</strong>
              <p>Add your Render worker HTTPS URL above, or set <code>RENDER_WORKER_URL</code> in environment variables. Web &amp; Backblaze B2 keep working without Render.</p>
            </div>
          ) : (
            <div className="cs-srv-list">
              {renderWorkers.map((w, idx) => {
                const state = !w.enabled ? 'warn' : w.online ? 'ok' : (w.status === 'standby' ? 'warn' : 'bad');
                const roleBadge = !w.enabled
                  ? 'Disabled'
                  : w.role === 'active'
                    ? 'Active'
                    : w.online
                      ? 'Standby'
                      : (w.status === 'standby' ? 'Standby' : 'Offline');
                const isDb = w.source === 'db';
                const prevIsDb = idx > 0 && renderWorkers[idx - 1]?.source === 'db';
                const nextIsDb = idx < renderWorkers.length - 1 && renderWorkers[idx + 1]?.source === 'db';
                const isBusyThis = busy === `srv:${w.id}`;
                const apiBw = w.bandwidth;
                const appBw = w.appTransfer || { bytesIn: 0, bytesOut: 0, total: 0 };

                return (
                  <div key={w.id} className={`cs-srv-card is-${state} ${!w.enabled ? 'is-disabled' : ''}`}>
                    <div className="cs-conn-top">
                      <div className="cs-conn-name">
                        <GlowDot state={state} />
                        <strong>{w.label}</strong>
                        <span className={`cs-tag ${w.role === 'active' ? 'is-active' : ''}`}>{roleBadge}</span>
                        {w.source === 'env' && <span className="cs-tag">ENV</span>}
                        {w.source === 'self' && <span className="cs-tag">LOCAL</span>}
                      </div>
                      <span className={`cs-conn-state is-${state}`}>
                        <GlowDot state={state} size="sm" />
                        {!w.enabled
                          ? 'Paused'
                          : w.online
                            ? (w.self ? 'Local' : `${w.latencyMs ?? 0} ms`)
                            : (w.status === 'standby' ? 'Standby' : 'Offline')}
                      </span>
                    </div>

                    {w.url && <p className="cs-srv-url">{w.url}</p>}
                    {w.error && <p className="cs-conn-meta">{w.error}</p>}

                    <div className="cs-srv-bw">
                      <div className="cs-srv-bw-lbl">
                        <span>{apiBw?.available ? 'Bandwidth (this month)' : 'App sync transfer'}</span>
                        <small>
                          {apiBw?.available
                            ? 'Real Render API outbound usage'
                            : apiBw?.error
                              ? apiBw.error
                              : !hasRenderApiKey
                                ? 'Add RENDER_API_KEY env for exact Render usage'
                                : !w.serviceId
                                  ? 'Add Service ID (srv-...) for exact Render usage'
                                  : `In ${fmtBytes(appBw.bytesIn)} · Out ${fmtBytes(appBw.bytesOut)}`}
                        </small>
                      </div>
                      <span className="cs-srv-bw-val">
                        {apiBw?.available ? fmtBytes(apiBw.bytes) : fmtBytes(appBw.total)}
                      </span>
                    </div>

                    <div className="cs-srv-acts">
                      {isDb ? (
                        <>
                          <div className="cs-srv-pri">
                            <button
                              type="button"
                              className="btn btn-ghost cs-btn-xs"
                              disabled={Boolean(busy) || !prevIsDb}
                              title="Higher failover priority"
                              onClick={() => handleMoveServer(renderWorkers, idx, -1)}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost cs-btn-xs"
                              disabled={Boolean(busy) || !nextIsDb}
                              title="Lower failover priority"
                              onClick={() => handleMoveServer(renderWorkers, idx, 1)}
                            >
                              ↓
                            </button>
                          </div>
                          <div className="cs-srv-btns">
                            <button
                              type="button"
                              className="btn btn-ghost cs-btn-xs"
                              disabled={Boolean(busy) || isBusyThis}
                              onClick={() => handleUpdateServer(w.id, { enabled: !w.enabled }, `${w.label} ${w.enabled ? 'paused' : 'enabled'}.`)}
                            >
                              {w.enabled ? 'Disable' : 'Enable'}
                            </button>
                            {confirmRemoveId === w.id ? (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-ghost cs-btn-xs cs-btn-danger"
                                  disabled={Boolean(busy)}
                                  onClick={() => handleDeleteServer(w)}
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost cs-btn-xs"
                                  onClick={() => setConfirmRemoveId('')}
                                >
                                  Keep
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-ghost cs-btn-xs cs-btn-danger"
                                disabled={Boolean(busy)}
                                onClick={() => handleDeleteServer(w)}
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        </>
                      ) : (
                        <span className="cs-sec-note">
                          {w.source === 'env' ? `Managed in env (${w.envKey || 'RENDER_WORKER_URL'})` : 'Running in this process'}
                          {w.serviceId ? ` · ${w.serviceId}` : ''}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <p className="cs-bw-note">
            Real month-to-date Render bandwidth works when <code>RENDER_API_KEY</code> is set in server env vars and a server has its <code>srv-...</code> Service ID. Otherwise, app-measured sync transfer bytes are shown above.
          </p>
        </div>

        {/* SECTION 2: STORAGE CONNECTIONS (Telegram, Neon #1 & #2, Backblaze B2) */}
        <div className="cs-section">
          <div className="cs-sec-head">
            <h3 className="cs-sec-title">Telegram, Neon &amp; Backblaze B2</h3>
            <span className="cs-sec-note">Reads: Backblaze B2 only on web (TG streaming off) · Forever-deleted items wiped from B2, kept in TG</span>
          </div>

          <div className="cs-conn-grid">
            {/* Active Render summary box (compact failover status) */}
            <div className={`cs-conn-card is-${renderHealth.state}`}>
              <div className="cs-conn-top">
                <div className="cs-conn-name">
                  <GlowDot state={renderHealth.state} />
                  <strong>Failover Status</strong>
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
                  <ul>{renderHealth.fixes.map((f, i) => <li key={i}>{f}</li>)}</ul>
                </div>
              )}
              <div className="cs-conn-foot">
                <span className="cs-sec-note">
                  {rw?.online ? 'Previews ≤ 500 MB & sync active' : 'Web & B2 stay online without Render'}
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

            {/* 2. Telegram Storage */}
            <div className={`cs-conn-card is-${tgHealth.state}`}>
              <div className="cs-conn-top">
                <div className="cs-conn-name">
                  <GlowDot state={tgHealth.state} />
                  <strong>Telegram Storage</strong>
                </div>
                <span className={`cs-conn-state is-${tgHealth.state}`}>
                  <GlowDot state={tgHealth.state} size="sm" />
                  {tgHealth.label}
                </span>
              </div>
              <dl className="cs-kv">
                <dt>In Telegram</dt>
                <dd>{counts.inTelegram || 0} / {counts.total || 0}</dd>
                <dt>In Backblaze B2</dt>
                <dd>{counts.inB2 || 0} / {counts.total || 0}</dd>
                <dt>Waiting B2 → TG</dt>
                <dd>{counts.pendingToTelegram || 0}</dd>
                <dt>Waiting TG → B2</dt>
                <dd>{counts.pendingToB2 || 0}</dd>
              </dl>
              {st?.current && (
                <p className="cs-conn-meta">
                  Syncing ({st.current.dir}): {st.current.name || st.current.id} · {st.current.stage}
                  {st.current.pct ? ` ${st.current.pct}%` : ''}
                </p>
              )}
              {tgHealth.fixes.length > 0 && (
                <div className="cs-fix">
                  <strong>What to do:</strong>
                  <ul>{tgHealth.fixes.map((f, i) => <li key={i}>{f}</li>)}</ul>
                </div>
              )}
              <div className="cs-conn-foot">
                <span className="cs-sec-note">{tgHealth.meta}</span>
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

            {/* 3. Dual Neon Databases */}
            <div className={`cs-conn-card is-${dbHealth.state}`}>
              <div className="cs-conn-top">
                <div className="cs-conn-name">
                  <GlowDot state={dbHealth.state} />
                  <strong>Neon Databases (#1 &amp; #2)</strong>
                </div>
                <span className={`cs-conn-state is-${dbHealth.state}`}>
                  <GlowDot state={dbHealth.state} size="sm" />
                  {dbHealth.label}
                </span>
              </div>
              <dl className="cs-kv">
                <dt>Primary Neon DB #1</dt>
                <dd>{err && !st ? 'Unknown' : st?.dbError ? 'Error' : backup.readingFallback ? 'Fallback active' : st?.hasPrimaryDb === false ? 'Not set' : 'Connected'}</dd>
                <dt>Backup Neon DB #2</dt>
                <dd>{err && !st ? 'Unknown' : backup.configured ? 'Connected' : 'Not attached'}</dd>
                <dt>Last DB mirror</dt>
                <dd>
                  {(() => {
                    const rowsTotal = backup.lastCounts
                      ? Object.values(backup.lastCounts).reduce((a, b) => a + (Number(b) || 0), 0)
                      : 0;
                    if (backup.running) return 'Mirroring…';
                    if (backup.lastSyncAt) {
                      const base = fmtWhen(backup.lastSyncAt);
                      const suffix = backup.lastOk === false
                        ? ' · last attempt failed'
                        : backup.lastCounts
                          ? ` · ${rowsTotal.toLocaleString()} rows`
                          : '';
                      return `${base}${suffix}`;
                    }
                    return backup.lastOk === false ? `Failed (${fmtWhen(backup.lastAttemptAt)})` : 'Not yet';
                  })()}
                </dd>
                <dt>Active read DB</dt>
                <dd>{backup.readingFallback ? 'Backup DB #2' : 'Primary DB #1'}</dd>
              </dl>
              {dbHealth.fixes.length > 0 && (
                <div className="cs-fix">
                  <strong>What to do:</strong>
                  <ul>{dbHealth.fixes.map((f, i) => <li key={i}>{f}</li>)}</ul>
                </div>
              )}
              <div className="cs-conn-foot">
                <span className="cs-sec-note">Role: {st?.role || '—'}</span>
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

            {/* 4+. Backblaze B2 Boxes (1 box when disconnected/unconfigured; expands 1 box per B2 account added) */}
            {accounts.length === 0 ? (
              <div className="cs-conn-card is-bad">
                <div className="cs-conn-top">
                  <div className="cs-conn-name">
                    <GlowDot state="bad" />
                    <strong>Backblaze B2</strong>
                  </div>
                  <span className="cs-conn-state is-bad">
                    <GlowDot state="bad" size="sm" />
                    {err && !st ? 'Disconnected' : 'Not configured'}
                  </span>
                </div>
                <p className="cs-conn-meta">
                  {err && !st
                    ? 'Waiting for server connection to check Backblaze B2 buckets.'
                    : 'No Backblaze B2 buckets connected yet. Includes Private Vault (signed URLs only).'}
                </p>
                <div className="cs-fix">
                  <strong>What to do:</strong>
                  <ul>
                    <li>Add B2_KEY_ID, B2_APPLICATION_KEY, B2_BUCKET, B2_ENDPOINT, and B2_REGION to Vercel &amp; Render env vars.</li>
                    <li>Already added them? Go to Vercel → Deployments → Redeploy.</li>
                  </ul>
                </div>
                <div className="cs-conn-foot">
                  <span className="cs-sec-note">0 buckets linked</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={Boolean(busy)}
                    onClick={() => runAction('check-b2')}
                  >
                    <Icon name="check" size={14} strokeWidth={2.2} />
                    {busy === 'check-b2' ? 'Testing…' : 'Test B2'}
                  </button>
                </div>
              </div>
            ) : (
              accounts.map((acc) => {
                const chk = checks[acc.id];
                const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
                const accHealth = summarizeB2AccountHealth(acc, chk, currentOrigin);
                const isTestingThis = busy === `check-b2:${acc.id}` || busy === 'check-b2';
                const isFixingCors = busy === `fix-b2-cors:${acc.id}`;
                return (
                  <div key={acc.id} className={`cs-conn-card is-${accHealth.state}`}>
                    <div className="cs-conn-top">
                      <div className="cs-conn-name">
                        <GlowDot state={accHealth.state} />
                        <strong>{acc.label}</strong>
                        <span className={`cs-tag is-${acc.status}`}>{statusText(acc.status)}</span>
                        {acc.hasCdn && <span className="cs-tag">CDN</span>}
                      </div>
                      <span className={`cs-conn-state is-${accHealth.state}`}>
                        <GlowDot state={accHealth.state} size="sm" />
                        {accHealth.label}
                      </span>
                    </div>

                    <div className="ss-job-count">
                      <b>{fmtBytes(acc.usedBytes)}</b> / {acc.maxGb} GB ({acc.pct}%)
                    </div>
                    <Bar value={acc.usedBytes} total={acc.maxBytes} />
                    <p className="cs-conn-meta">{accHealth.meta}</p>

                    {accHealth.fixes.length > 0 && (
                      <div className="cs-fix">
                        <strong>What to do:</strong>
                        <ul>{accHealth.fixes.map((f, i) => <li key={i}>{f}</li>)}</ul>
                      </div>
                    )}

                    <div className="cs-conn-foot">
                      <span className="cs-sec-note">Slot #{acc.slot} · Private Vault signed</span>
                      <div className="cs-foot-btns">
                        {accHealth.needsCors && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={Boolean(busy)}
                            onClick={() => runAction('fix-b2-cors', '', { accountId: acc.id, origin: currentOrigin })}
                          >
                            <Icon name="check" size={14} strokeWidth={2.2} />
                            {isFixingCors ? 'Applying CORS…' : 'Enable CORS'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={Boolean(busy)}
                          onClick={() => runAction('check-b2', '', { accountId: acc.id })}
                        >
                          <Icon name="check" size={14} strokeWidth={2.2} />
                          {isTestingThis ? 'Testing…' : 'Test B2'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* EXPANSION & MULTI-BUCKET CONTROLS (progress bars stay inside each Backblaze box above — never duplicated) */}
        {(alertOpen || showTemplate || accounts.length > 1 || !alertOpen) && (
          <div className="cs-section">
            {alertOpen && (
              <div className={`cs-alert ${b2.allFull ? 'is-full' : ''}`} style={{ marginTop: 0 }}>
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
                      : `Create another Backblaze B2 bucket and add ${nextPrefix}* in Vercel and Render, then redeploy. New uploads switch automatically; existing files keep loading from their current bucket.`}
                  </p>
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
                  Paste into both Vercel and Render Environment Variables (keys stay server-only). Add the same CORS rule to the new bucket.
                </p>
              </div>
            )}

            <div className="ss-job-btns">
              {accounts.length > 1 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={Boolean(busy)}
                  onClick={() => runAction('check-b2')}
                >
                  <Icon name="check" size={14} strokeWidth={2.2} />
                  {busy === 'check-b2' ? 'Testing all…' : `Test all ${accounts.length} B2 buckets`}
                </button>
              )}
              {!alertOpen && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowTemplate((v) => !v)}
                >
                  <Icon name="plus" size={14} strokeWidth={2.2} />
                  {showTemplate ? 'Hide add B2 account' : 'Add another B2 account'}
                </button>
              )}
            </div>
          </div>
        )}

        {/* SECTION 3: LIVE PREVIEWS & SPRITES (shows live Render progress when ON, or 1-by-1 browser builder when OFF) */}
        {(() => {
          const pv = st?.previews || { b2Total: 0, b2Done: 0, b2Waiting: queueCount, needsThumb: 0, needsSprites: 0 };
          const wJobs = st?.workerJobs || {};
          const renderActiveJob = wJobs.sprite
            ? { ...wJobs.sprite, label: '5×5 sprites' }
            : wJobs.thumb
              ? { ...wJobs.thumb, label: 'preview' }
              : wJobs.sync
                ? { ...wJobs.sync, label: `sync ${wJobs.sync.dir || ''}`.trim() }
                : (st?.busy && st?.current ? { ...st.current, label: 'processing' } : null);
          const waitingTotal = Math.max(pv.b2Waiting || 0, queueCount || 0);
          const totalItems = Math.max(pv.b2Total || 0, pv.b2Done + waitingTotal, qTotal, qDone + queueCount);
          const doneItems = renderIsOffline ? qDone : Math.max(0, totalItems - waitingTotal);
          const renderIsLive = !renderIsOffline && (Boolean(renderActiveJob) || waitingTotal > 0);
          const showLiveBox = showOfflineBox || Boolean(renderActiveJob) || (b2.configured && pv.b2Total > 0);

          if (!showLiveBox) return null;

          const activeBarLive = qRunning || Boolean(renderActiveJob);
          const activeBarIndeterminate = !qRunning && !renderIsOffline && waitingTotal > 0 && (!renderActiveJob || !(Number(renderActiveJob.pct) > 0));
          const barValue = qRunning
            ? (qCurrent ? qCurrent.pct : qDone)
            : (renderActiveJob && Number(renderActiveJob.pct) > 0
              ? Number(renderActiveJob.pct)
              : doneItems);
          const barTotal = qRunning
            ? (qCurrent ? 100 : Math.max(1, totalItems))
            : (renderActiveJob && Number(renderActiveJob.pct) > 0 ? 100 : Math.max(1, totalItems));

          const breakdownParts = [];
          if (pv.needsThumb > 0) breakdownParts.push(`${pv.needsThumb} preview${pv.needsThumb === 1 ? '' : 's'}`);
          if (pv.needsSprites > 0) breakdownParts.push(`${pv.needsSprites} sprite${pv.needsSprites === 1 ? '' : 's'}`);

          const dotState = qRunning || renderActiveJob
            ? 'warn'
            : renderIsOffline
              ? 'bad'
              : 'ok';

          const statusHeading = qRunning
            ? 'Building 1 by 1 in browser'
            : renderIsOffline
              ? 'Render OFF — browser queue ready'
              : renderActiveJob
                ? `Building on Render — ${renderActiveJob.label}`
                : waitingTotal > 0
                  ? 'Render ON — processing queue'
                  : 'Render ON — all previews & sprites ready';

          return (
            <div className="cs-section">
              <div className="cs-sec-head">
                <h3 className="cs-sec-title">
                  {renderIsOffline ? 'Offline Browser Previews & Sprites' : 'Previews & Sprites'}
                </h3>
                <span className="cs-sec-note">
                  {renderIsOffline ? 'Runs 1 by 1 while Render is OFF' : 'Live on Render · auto-switches to browser if OFF'}
                </span>
              </div>
              <div className="cs-offline-box" style={{ marginTop: 0 }}>
                <div className="cs-offline-top">
                  <div className="cs-offline-title">
                    <GlowDot state={dotState} size="sm" />
                    <strong>{statusHeading}</strong>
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
                  <b>{doneItems.toLocaleString()} / {Math.max(1, totalItems).toLocaleString()}</b> {renderIsOffline ? 'built' : 'ready'}
                  {waitingTotal > 0
                    ? ` · ${waitingTotal} B2 item${waitingTotal === 1 ? '' : 's'} waiting${breakdownParts.length ? ` (${breakdownParts.join(', ')})` : ''}`
                    : ' · All Backblaze B2 items ready'}
                  {qFailed.length > 0 ? ` · ${qFailed.length} failed` : ''}
                  {!renderIsOffline && renderActiveJob && Number(renderActiveJob.pct) > 0 ? ` · ${renderActiveJob.pct}%` : ''}
                </div>
                <Bar
                  value={barValue}
                  total={barTotal}
                  live={activeBarLive || renderIsLive}
                  indeterminate={activeBarIndeterminate}
                />

                {qCurrent ? (
                  <div className="cs-offline-cur">
                    <strong title={qCurrent.name}>{qCurrent.name}</strong>
                    <span>{qCurrent.stage} · {qCurrent.pct}%</span>
                  </div>
                ) : !renderIsOffline && renderActiveJob ? (
                  <div className="cs-offline-cur">
                    <strong title={renderActiveJob.name || renderActiveJob.id}>
                      {renderActiveJob.name || renderActiveJob.id}
                    </strong>
                    <span>
                      {renderActiveJob.stage || 'working'}
                      {Number(renderActiveJob.pct) > 0 ? ` · ${renderActiveJob.pct}%` : '…'}
                    </span>
                  </div>
                ) : (
                  <p className="hint">
                    {renderIsOffline
                      ? (queueCount > 0
                        ? 'Keep this tab open to generate exact 960px previews and 5×5 sprite sheets 1 by 1 directly into Backblaze B2.'
                        : 'Every Backblaze B2 item already has its preview and sprites.')
                      : (waitingTotal > 0
                        ? 'Render is online and picking up waiting items automatically — progress updates live every few seconds.'
                        : 'Every Backblaze B2 item already has its preview and 5×5 hover sprites.')}
                  </p>
                )}
                {qNote && <p className="hint">{qNote}</p>}
                {qFailed.length > 0 && (
                  <p className="hint">Last browser build issue ({qFailed[0].name}): {qFailed[0].error}</p>
                )}
              </div>
            </div>
          );
        })()}

        {st?.lastError && (
          <div className="cs-section">
            <p className="hint">Last sync issue: {st.lastError}</p>
          </div>
        )}
      </div>
    </section>
  );
}
