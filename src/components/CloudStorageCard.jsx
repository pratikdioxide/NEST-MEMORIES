'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import InfoTip from './InfoTip';
import { BackblazeIcon, NeonIcon, RenderIcon, TelegramIcon } from './CloudBrandIcons';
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

function buildB2EnvTemplate(prefix, slot) {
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

function buildRenderEnvTemplate(nextEnv) {
  const slot = Number(nextEnv?.slot) || 2;
  const urlKey = nextEnv?.urlKey || (slot === 1 ? 'RENDER_WORKER_URL' : `RENDER_WORKER_${slot}_URL`);
  const labelKey = nextEnv?.labelKey || (slot === 1 ? 'RENDER_WORKER_LABEL' : `RENDER_WORKER_${slot}_LABEL`);
  const srvKey = nextEnv?.serviceIdKey || (slot === 1 ? 'RENDER_SERVICE_ID' : `RENDER_WORKER_${slot}_SERVICE_ID`);
  const apiKeyKey = nextEnv?.apiKeyKey || (slot === 1 ? 'RENDER_API_KEY' : `RENDER_WORKER_${slot}_API_KEY`);
  return [
    `${urlKey}=https://nest-worker-${slot}.onrender.com`,
    `${labelKey}=Render #${slot}`,
    `${srvKey}=srv-xxxxxxxxxxxx`,
    `${apiKeyKey}=rnd_xxxxxxxxxxxx`,
    `WORKER_SECRET=`,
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
      fixes: ['Fix the server connection / admin session error above, then click Check servers.'],
    };
  }
  if (!rw || !rw.configured) {
    return {
      state: 'bad',
      label: 'Not configured',
      meta: 'No Render worker server added yet.',
      fixes: [
        'Deploy a worker service on Render (APP_ROLE=worker) using render.yaml.',
        'Add its HTTPS URL below or paste the fresh env template into Vercel, then redeploy.',
      ],
    };
  }
  if (rw.online) {
    if (!rw.self && st?.hasWorkerSecret === false) {
      return {
        state: 'warn',
        label: 'Online · missing secret',
        meta: `Render responded in ${rw.latencyMs ?? 0} ms, but WORKER_SECRET is missing on Vercel.`,
        fixes: ['Add matching WORKER_SECRET to both Vercel and Render env vars and redeploy.'],
      };
    }
    return {
      state: 'ok',
      label: rw.self ? 'Connected (local)' : `Online · ${rw.latencyMs ?? 0} ms`,
      meta: rw.self
        ? 'Worker running in this process.'
        : `Active server: ${rw.activeLabel || rw.targetHost || 'Render'} · Checked ${fmtWhen(rw.checkedAt)}`,
      fixes: [],
    };
  }
  const is404 = rw.httpStatus === 404 || /404/.test(rw.error || '');
  const fixes = is404
    ? [
        `Check RENDER_WORKER_URL matches your live Render Web Service URL (${rw.targetHost || 'https://YOUR-WORKER.onrender.com'}).`,
        'On Render, verify APP_ROLE=worker and deploy latest commit so /api/ping is live.',
      ]
    : [
        'Open Render dashboard to check if the worker is sleeping or suspended.',
        'Point an uptime monitor at YOUR_RENDER_URL/api/ping every 5 min to keep it awake.',
      ];
  if (st?.hasWorkerSecret === false) {
    fixes.unshift('Set matching WORKER_SECRET on Vercel and Render, then redeploy.');
  }
  return {
    state: 'bad',
    label: 'Offline',
    meta: `${rw.error || 'Offline or suspended'} · Checked ${fmtWhen(rw.checkedAt)}`,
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
      label: 'Linked · retries',
      meta: `${counts.failed} item${counts.failed === 1 ? '' : 's'} hit sync retry limit.`,
      fixes: ['Check Render logs and click Sync now.'],
    };
  }
  return {
    state: 'ok',
    label: pending > 0 ? `Syncing (${pending})` : 'Connected',
    meta: 'Forever-deleted items stay in Telegram and are wiped from Backblaze B2.',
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
      label: 'DB #1 error',
      meta: st.dbError,
      fixes: ['Check DATABASE_URL on Vercel/Neon and click Refresh.'],
    };
  }
  if (!backup?.configured) {
    return {
      state: 'warn',
      label: 'DB #2 missing',
      meta: 'Primary Neon DB #1 connected · Backup DB #2 not attached.',
      fixes: ['Add DATABASE_URL_BACKUP to Vercel and Render, redeploy, then click Mirror DB #2.'],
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
    label: backup.readingFallback ? 'Fallback DB #2' : 'Both connected',
    meta: `Primary #1 + Backup #2 · Role: ${st?.role || 'all'}`,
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
          'The CORS toggle on the Backblaze website only allows downloads, so it will not clear this warning.',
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
      meta: `${acc.bucket} · ${acc.region}${chk.cors?.checked ? ' · CORS OK' : ''}`,
      fixes: [],
    };
  }
  return {
    state: 'ok',
    needsCors: true,
    label: statusText(acc.status),
    meta: `${acc.bucket} · ${acc.region}`,
    fixes: [],
  };
}

/* Cloud & Servers — completely separate top-level sections ordered:
   1. Backblaze B2 (buckets + always-fresh next-slot env template)
   2. Render Servers (multi-server failover + per-server API key env var + bandwidth + fresh next-slot template)
   3. Previews & Sprites (live Render progress or 1-by-1 browser fallback)
   4. Telegram Storage (counts + active sync + Sync now)
   5. Neon Databases (#1 & #2 status + Mirror DB #2) */
export default function CloudStorageCard() {
  const me = useSession();
  const admin = isAdmin(me);
  const [st, setSt] = useState(null);
  const [checks, setChecks] = useState({});
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [copiedB2, setCopiedB2] = useState(false);
  const [copiedRender, setCopiedRender] = useState(false);
  const [showB2Template, setShowB2Template] = useState(false);
  const [showRenderTemplate, setShowRenderTemplate] = useState(false);

  // Multi-server Render failover UI state
  const [showAddSrv, setShowAddSrv] = useState(false);
  const [srvForm, setSrvForm] = useState({ label: '', url: '', serviceId: '', apiKeyEnv: '' });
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
              ? `CORS is already active on bucket ${j.bucket || extra.accountId}.`
              : `CORS enabled on bucket ${j.bucket || extra.accountId}.`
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
                ? `${onSrv} of ${totalSrv} Render servers online · Active: ${rw.activeLabel || 'Render'} (${rw.latencyMs ?? 0} ms).`
                : `Render worker is online (${rw.latencyMs ?? 0} ms).`
              : `All Render servers are offline${rw.error ? ` — ${rw.error}` : ''}.`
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
          apiKeyEnv: srvForm.apiKeyEnv.trim().toUpperCase(),
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Could not add Render server.');
      setSrvForm({ label: '', url: '', serviceId: '', apiKeyEnv: '' });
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

  const copyText = async (text, which) => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'b2') {
        setCopiedB2(true);
        setTimeout(() => setCopiedB2(false), 2200);
      } else {
        setCopiedRender(true);
        setTimeout(() => setCopiedRender(false), 2200);
      }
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
  const nextRenderEnv = st?.nextRenderEnv || {
    slot: renderWorkers.length + 1,
    urlKey: renderWorkers.length === 0 ? 'RENDER_WORKER_URL' : `RENDER_WORKER_${renderWorkers.length + 1}_URL`,
    labelKey: renderWorkers.length === 0 ? 'RENDER_WORKER_LABEL' : `RENDER_WORKER_${renderWorkers.length + 1}_LABEL`,
    serviceIdKey: renderWorkers.length === 0 ? 'RENDER_SERVICE_ID' : `RENDER_WORKER_${renderWorkers.length + 1}_SERVICE_ID`,
    apiKeyKey: renderWorkers.length === 0 ? 'RENDER_API_KEY' : `RENDER_WORKER_${renderWorkers.length + 1}_API_KEY`,
  };

  const renderHealth = summarizeRenderHealth(rw, st, err);
  const tgHealth = summarizeTelegramHealth(st, counts, err);
  const dbHealth = summarizeDbHealth(st, backup, err);

  const nextB2Prefix = b2.nextSlotPrefix || 'B2_';
  const nextB2Slot = b2.nextSlot || (accounts.length + 1);
  const b2Template = buildB2EnvTemplate(nextB2Prefix, nextB2Slot);
  const renderTemplate = buildRenderEnvTemplate(nextRenderEnv);
  const b2NeedsAlert = Boolean(st) && (!b2.configured || b2.allFull || b2.needsMoreSpace);
  const renderIsOffline = Boolean(rw && !rw.online);
  const showOfflineBox = b2.configured && (renderIsOffline || queueCount > 0 || qRunning);

  const onlineWorkersCount = renderWorkers.filter((w) => w.enabled && w.online).length;
  const enabledWorkersCount = renderWorkers.filter((w) => w.enabled).length;
  const b2OnlineCount = accounts.filter((a) => !checks[a.id] || checks[a.id].ok).length;
  const b2SummaryState = !b2.configured ? 'bad' : b2.allFull ? 'warn' : b2OnlineCount < accounts.length ? 'warn' : 'ok';

  return (
    <div className="cs-reboot">
      {/* Live status bar across all 4 services (unboxed inline metadata) */}
      <div className="cs-summary-bar">
        <div className="cs-summary-items">
          <span className="cs-sum-item">
            <GlowDot state={b2SummaryState} size="sm" />
            <BackblazeIcon size={14} />
            <strong>B2</strong>
            <span>{b2.configured ? `${b2OnlineCount}/${accounts.length}` : 'Off'}</span>
          </span>
          <span className="cs-sum-sep" aria-hidden="true">·</span>
          <span className="cs-sum-item">
            <GlowDot state={renderHealth.state} size="sm" />
            <RenderIcon size={14} />
            <strong>Render</strong>
            <span>{enabledWorkersCount ? `${onlineWorkersCount}/${enabledWorkersCount}` : 'None'}</span>
          </span>
          <span className="cs-sum-sep" aria-hidden="true">·</span>
          <span className="cs-sum-item">
            <GlowDot state={tgHealth.state} size="sm" />
            <TelegramIcon size={14} />
            <strong>Telegram</strong>
            <span>{tgHealth.label}</span>
          </span>
          <span className="cs-sum-sep" aria-hidden="true">·</span>
          <span className="cs-sum-item">
            <GlowDot state={dbHealth.state} size="sm" />
            <NeonIcon size={14} />
            <strong>Neon</strong>
            <span>{dbHealth.label}</span>
          </span>
          <InfoTip label="About cloud backup">
            On web, media (including Private Vault) loads strictly from Backblaze B2. Unsynced Telegram items show a notice until Render syncs them. Private Vault always uses short-lived signed B2 URLs and never touches the public CDN.
          </InfoTip>
        </div>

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

      {(err || st?.dbError || note) && (
        <div className="cs-banners" style={{ marginBottom: 0 }}>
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

      {/* =================================================================
          1. BACKBLAZE B2 (TOP)
         ================================================================= */}
      <section className="cs-reboot-sec" aria-labelledby="cs-sec-b2">
        <header className="cs-reboot-head">
          <div className="cs-reboot-title-wrap">
            <span className="cs-brand-badge is-b2" aria-hidden="true">
              <BackblazeIcon size={20} />
            </span>
            <div>
              <h2 id="cs-sec-b2">Backblaze B2</h2>
              <p>
                {b2.configured
                  ? `${accounts.length} bucket${accounts.length === 1 ? '' : 's'} connected · Private Vault uses signed URLs only`
                  : 'Primary object storage for web playback and Private Vault'}
              </p>
            </div>
          </div>
          <div className="cs-foot-btns">
            {accounts.length > 1 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={Boolean(busy)}
                onClick={() => runAction('check-b2')}
              >
                <Icon name="check" size={14} strokeWidth={2.2} />
                {busy === 'check-b2' ? 'Testing…' : 'Test all'}
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowB2Template((v) => !v)}
            >
              <Icon name={showB2Template ? 'close' : 'plus'} size={14} strokeWidth={2.2} />
              {showB2Template ? 'Hide template' : `Add B2 #${nextB2Slot}`}
            </button>
          </div>
        </header>

        {b2NeedsAlert && (
          <div className={`cs-alert ${b2.allFull ? 'is-full' : ''}`} style={{ marginTop: 0 }}>
            <Icon name="alert" size={16} strokeWidth={2.2} />
            <div>
              <strong>
                {!b2.configured
                  ? 'Connect your first Backblaze B2 bucket'
                  : b2.allFull
                    ? 'All Backblaze B2 buckets are full'
                    : 'Backblaze B2 is near capacity (≥85%)'}
              </strong>
              <p>
                {!b2.configured
                  ? `Paste the ${nextB2Prefix}* template below into Vercel and Render so uploads save to Backblaze B2.`
                  : `Create another bucket and paste ${nextB2Prefix}* below. New uploads switch automatically; existing media stays reachable.`}
              </p>
            </div>
          </div>
        )}

        {accounts.length === 0 ? (
          <div className="cs-node-card is-bad">
            <div className="cs-node-top">
              <div className="cs-node-title">
                <GlowDot state="bad" />
                <strong>No bucket linked yet</strong>
              </div>
              <span className="cs-node-state is-bad">{err && !st ? 'Disconnected' : 'Not configured'}</span>
            </div>
            <p className="cs-conn-meta">Add your first Backblaze B2 credentials using the fresh template below.</p>
            <div className="cs-node-foot">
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
          <div className="cs-node-grid">
            {accounts.map((acc) => {
              const chk = checks[acc.id];
              const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
              const accHealth = summarizeB2AccountHealth(acc, chk, currentOrigin);
              const isTestingThis = busy === `check-b2:${acc.id}` || busy === 'check-b2';
              const isFixingCors = busy === `fix-b2-cors:${acc.id}`;
              return (
                <article key={acc.id} className={`cs-node-card is-${accHealth.state}`}>
                  <div className="cs-node-top">
                    <div className="cs-node-title">
                      <GlowDot state={accHealth.state} />
                      <strong>{acc.label}</strong>
                      <span className="cs-inline-meta">
                        · {statusText(acc.status)}{acc.hasCdn ? ' · CDN' : ''}
                      </span>
                    </div>
                    <span className={`cs-node-state is-${accHealth.state}`}>{accHealth.label}</span>
                  </div>

                  <div className="cs-usage-row">
                    <b>{fmtBytes(acc.usedBytes)}</b>
                    <span>of {acc.maxGb} GB · {acc.pct}%</span>
                  </div>
                  <Bar value={acc.usedBytes} total={acc.maxBytes} />
                  <p className="cs-conn-meta">{accHealth.meta}</p>

                  {accHealth.fixes.length > 0 && (
                    <div className="cs-fix">
                      <strong>What to do</strong>
                      <ul>{accHealth.fixes.map((f, i) => <li key={i}>{f}</li>)}</ul>
                    </div>
                  )}

                  <div className="cs-node-foot">
                    <span className="cs-sec-note">Slot #{acc.slot} · Signed Vault</span>
                    <div className="cs-foot-btns">
                      {accHealth.needsCors && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={Boolean(busy)}
                          onClick={() => runAction('fix-b2-cors', '', { accountId: acc.id, origin: currentOrigin })}
                        >
                          {isFixingCors ? 'Applying…' : 'Enable CORS'}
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
                </article>
              );
            })}
          </div>
        )}

        {(b2NeedsAlert || showB2Template) && (
          <div className="cs-template-card">
            <div className="cs-template-head">
              <strong>Fresh Backblaze B2 template · Slot #{nextB2Slot} ({nextB2Prefix}*)</strong>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => copyText(b2Template, 'b2')}
              >
                <Icon name={copiedB2 ? 'check' : 'copy'} size={13} strokeWidth={2.2} />
                {copiedB2 ? 'Copied' : 'Copy template'}
              </button>
            </div>
            <pre className="cs-code">{b2Template}</pre>
            <p className="cs-bw-note">
              Paste into Vercel and Render environment variables (keys stay server-only). Next slot increments automatically each time you add a bucket.
            </p>
          </div>
        )}
      </section>

      {/* =================================================================
          2. RENDER SERVERS (MULTI-SERVER FAILOVER + PER-SERVER API KEYS)
         ================================================================= */}
      <section className="cs-reboot-sec" aria-labelledby="cs-sec-render">
        <header className="cs-reboot-head">
          <div className="cs-reboot-title-wrap">
            <span className="cs-brand-badge is-render" aria-hidden="true">
              <RenderIcon size={20} />
            </span>
            <div>
              <h2 id="cs-sec-render">Render Servers</h2>
              <p>
                {enabledWorkersCount
                  ? `${onlineWorkersCount} of ${enabledWorkersCount} online · automatic failover in priority order`
                  : 'Add one or more Render workers for automatic failover and live previews'}
              </p>
            </div>
          </div>
          <div className="cs-foot-btns">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowRenderTemplate((v) => !v)}
            >
              <Icon name="copy" size={14} strokeWidth={2.1} />
              {showRenderTemplate ? 'Hide template' : `Template #${nextRenderEnv.slot}`}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={Boolean(busy)}
              onClick={() => { setShowAddSrv((v) => !v); setSrvErr(''); }}
            >
              <Icon name={showAddSrv ? 'close' : 'plus'} size={14} strokeWidth={2.2} />
              {showAddSrv ? 'Cancel' : 'Add server'}
            </button>
          </div>
        </header>

        {renderHealth.fixes.length > 0 && (
          <div className="cs-alert" style={{ marginTop: 0 }}>
            <Icon name="alert" size={16} strokeWidth={2.2} />
            <div>
              <strong>{renderHealth.label} — {renderHealth.meta}</strong>
              <ul className="cs-inline-fixes">
                {renderHealth.fixes.map((f, i) => <li key={i}>{f}</li>)}
              </ul>
            </div>
          </div>
        )}

        {showAddSrv && (
          <form className="cs-add-form" onSubmit={handleAddServer}>
            <div className="cs-add-grid-4">
              <label className="cs-add-field">
                <span>Label</span>
                <input
                  className="field"
                  type="text"
                  maxLength={60}
                  placeholder={`Render #${nextRenderEnv.slot}`}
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
                  placeholder={`https://nest-worker-${nextRenderEnv.slot}.onrender.com`}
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
              <label className="cs-add-field">
                <span>API key env name (optional)</span>
                <input
                  className="field"
                  type="text"
                  maxLength={40}
                  placeholder={nextRenderEnv.apiKeyKey}
                  value={srvForm.apiKeyEnv}
                  onChange={(e) => setSrvForm((f) => ({ ...f, apiKeyEnv: e.target.value }))}
                />
              </label>
            </div>
            {srvErr && <p className="pc-err" style={{ margin: 0 }}>{srvErr}</p>}
            <div className="cs-add-foot">
              <span className="cs-bw-note">
                Enter only the env variable name (e.g. <code>{nextRenderEnv.apiKeyKey}</code>) — never paste secret API keys here. Every server must share <code>WORKER_SECRET</code>.
              </span>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy === 'add-server' || !srvForm.url.trim()}>
                <Icon name="plus" size={14} strokeWidth={2.2} />
                {busy === 'add-server' ? 'Adding…' : 'Save server'}
              </button>
            </div>
          </form>
        )}

        {renderWorkers.length === 0 ? (
          <div className="cs-node-card is-bad">
            <div className="cs-node-top">
              <div className="cs-node-title">
                <GlowDot state="bad" />
                <strong>No Render servers added yet</strong>
              </div>
              <span className="cs-node-state is-bad">Idle</span>
            </div>
            <p className="cs-conn-meta">
              Add a Render worker URL above or paste the template below into Vercel environment variables. Web and Backblaze B2 keep working even when Render is off.
            </p>
          </div>
        ) : (
          <div className="cs-node-grid">
            {renderWorkers.map((w, idx) => {
              const state = !w.enabled ? 'warn' : w.online ? 'ok' : (w.status === 'standby' ? 'warn' : 'bad');
              const roleLabel = !w.enabled
                ? 'Paused'
                : w.role === 'active'
                  ? 'Active'
                  : w.status === 'standby' || w.online
                    ? 'Standby'
                    : 'Offline';
              const sourceLabel = w.source === 'env' ? 'ENV' : w.source === 'self' ? 'LOCAL' : `Priority #${idx + 1}`;
              const isDb = w.source === 'db';
              const prevIsDb = idx > 0 && renderWorkers[idx - 1]?.source === 'db';
              const nextIsDb = idx < renderWorkers.length - 1 && renderWorkers[idx + 1]?.source === 'db';
              const isBusyThis = busy === `srv:${w.id}`;
              const apiBw = w.bandwidth;
              const appBw = w.appTransfer || { bytesIn: 0, bytesOut: 0, total: 0 };
              const keyEnvName = apiBw?.apiKeyEnv || w.apiKeyEnv || 'RENDER_API_KEY';

              return (
                <article key={w.id} className={`cs-node-card is-${state} ${!w.enabled ? 'is-disabled' : ''}`}>
                  <div className="cs-node-top">
                    <div className="cs-node-title">
                      <GlowDot state={state} />
                      <strong>{w.label}</strong>
                      <span className="cs-inline-meta">· {roleLabel} · {sourceLabel}</span>
                    </div>
                    <span className={`cs-node-state is-${state}`}>
                      {!w.enabled
                        ? 'Paused'
                        : w.online
                          ? (w.self ? 'Local' : `${w.latencyMs ?? 0} ms`)
                          : (w.status === 'standby' ? 'Standby' : 'Offline')}
                    </span>
                  </div>

                  {w.url && <p className="cs-srv-url">{w.url}</p>}
                  {w.error && <p className="cs-conn-meta">{w.error}</p>}

                  <div className="cs-metric-strip">
                    <div className="cs-metric-lbl">
                      <span>{apiBw?.available ? 'Bandwidth (this month)' : 'App sync transfer'}</span>
                      <small>
                        {apiBw?.available
                          ? `Real Render API · via ${keyEnvName}`
                          : apiBw?.error
                            ? `${apiBw.error} (${keyEnvName})`
                            : !w.hasApiKey
                              ? `Set ${keyEnvName} env var for real Render usage`
                              : !w.serviceId
                                ? 'Add Service ID (srv-...) for real Render usage'
                                : `In ${fmtBytes(appBw.bytesIn)} · Out ${fmtBytes(appBw.bytesOut)}`}
                      </small>
                    </div>
                    <span className="cs-metric-val">
                      {apiBw?.available ? fmtBytes(apiBw.bytes) : fmtBytes(appBw.total)}
                    </span>
                  </div>

                  <div className="cs-node-foot">
                    <span className="cs-sec-note">
                      {w.hasApiKey ? `Key: ${keyEnvName}` : `No key: ${keyEnvName}`}
                      {w.serviceId ? ` · ${w.serviceId}` : ''}
                    </span>
                    {isDb ? (
                      <div className="cs-srv-btns">
                        <button
                          type="button"
                          className="btn btn-ghost cs-btn-xs"
                          disabled={Boolean(busy) || !prevIsDb}
                          title="Move up in failover order"
                          onClick={() => handleMoveServer(renderWorkers, idx, -1)}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost cs-btn-xs"
                          disabled={Boolean(busy) || !nextIsDb}
                          title="Move down in failover order"
                          onClick={() => handleMoveServer(renderWorkers, idx, 1)}
                        >
                          ↓
                        </button>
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
                    ) : (
                      <span className="cs-sec-note">
                        {w.source === 'env' ? w.envKey || 'RENDER_WORKER_URL' : 'This process'}
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {(showRenderTemplate || renderWorkers.length === 0) && (
          <div className="cs-template-card">
            <div className="cs-template-head">
              <strong>Fresh Render server template · Slot #{nextRenderEnv.slot} ({nextRenderEnv.urlKey})</strong>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => copyText(renderTemplate, 'render')}
              >
                <Icon name={copiedRender ? 'check' : 'copy'} size={13} strokeWidth={2.2} />
                {copiedRender ? 'Copied' : 'Copy template'}
              </button>
            </div>
            <pre className="cs-code">{renderTemplate}</pre>
            <p className="cs-bw-note">
              Each Render server can use its own API key env var (<code>RENDER_WORKER_2_API_KEY</code>, <code>RENDER_WORKER_3_API_KEY</code>, …) if your workers live in different Render accounts, falling back to <code>RENDER_API_KEY</code> automatically.
            </p>
          </div>
        )}
      </section>

      {/* =================================================================
          3. LIVE PREVIEWS & SPRITES
         ================================================================= */}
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

        const dotState = qRunning || renderActiveJob ? 'warn' : renderIsOffline ? 'bad' : 'ok';
        const statusHeading = qRunning
          ? 'Building 1 by 1 in browser'
          : renderIsOffline
            ? 'Render OFF — browser queue ready'
            : renderActiveJob
              ? `Building on Render — ${renderActiveJob.label}`
              : waitingTotal > 0
                ? 'Render ON — processing queue'
                : 'Render ON — all previews ready';

        return (
          <section className="cs-reboot-sec" aria-labelledby="cs-sec-previews">
            <header className="cs-reboot-head">
              <div className="cs-reboot-title-wrap">
                <span className="cs-brand-badge" aria-hidden="true">
                  <Icon name="video" size={18} strokeWidth={2.1} />
                </span>
                <div>
                  <h2 id="cs-sec-previews">Previews &amp; Sprites</h2>
                  <p>{renderIsOffline ? 'Runs 1 by 1 in browser while Render is offline' : 'Live on Render · auto-switches to browser when offline'}</p>
                </div>
              </div>
              <div className="cs-offline-acts">
                <label className="hint" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer', margin: 0 }}>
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
            </header>

            <div className="cs-node-card">
              <div className="cs-node-top">
                <div className="cs-node-title">
                  <GlowDot state={dotState} size="sm" />
                  <strong>{statusHeading}</strong>
                </div>
                <span className="cs-usage-val">
                  <b>{doneItems.toLocaleString()} / {Math.max(1, totalItems).toLocaleString()}</b> {renderIsOffline ? 'built' : 'ready'}
                </span>
              </div>

              <Bar
                value={barValue}
                total={barTotal}
                live={activeBarLive || renderIsLive}
                indeterminate={activeBarIndeterminate}
              />

              <div className="cs-offline-cur">
                {qCurrent ? (
                  <>
                    <strong title={qCurrent.name}>{qCurrent.name}</strong>
                    <span>{qCurrent.stage} · {qCurrent.pct}%</span>
                  </>
                ) : !renderIsOffline && renderActiveJob ? (
                  <>
                    <strong title={renderActiveJob.name || renderActiveJob.id}>{renderActiveJob.name || renderActiveJob.id}</strong>
                    <span>{renderActiveJob.stage || 'working'}{Number(renderActiveJob.pct) > 0 ? ` · ${renderActiveJob.pct}%` : '…'}</span>
                  </>
                ) : (
                  <span>
                    {waitingTotal > 0
                      ? `${waitingTotal} B2 item${waitingTotal === 1 ? '' : 's'} waiting${breakdownParts.length ? ` (${breakdownParts.join(', ')})` : ''}`
                      : 'Every Backblaze B2 item already has its preview and 5×5 hover sprites.'}
                  </span>
                )}
              </div>
              {qNote && <p className="cs-conn-meta">{qNote}</p>}
              {qFailed.length > 0 && (
                <p className="cs-conn-meta">Last browser build issue ({qFailed[0].name}): {qFailed[0].error}</p>
              )}
            </div>
          </section>
        );
      })()}

      {/* =================================================================
          4. TELEGRAM STORAGE
         ================================================================= */}
      <section className="cs-reboot-sec" aria-labelledby="cs-sec-tg">
        <header className="cs-reboot-head">
          <div className="cs-reboot-title-wrap">
            <span className="cs-brand-badge is-tg" aria-hidden="true">
              <TelegramIcon size={20} />
            </span>
            <div>
              <h2 id="cs-sec-tg">Telegram Storage</h2>
              <p>{tgHealth.meta}</p>
            </div>
          </div>
          <div className="cs-foot-btns">
            <span className={`cs-node-state is-${tgHealth.state}`}>
              <GlowDot state={tgHealth.state} size="sm" />
              {tgHealth.label}
            </span>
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
        </header>

        <div className="cs-node-card">
          <dl className="cs-stat-grid">
            <div>
              <dt>In Telegram</dt>
              <dd>{counts.inTelegram || 0} <small>/ {counts.total || 0}</small></dd>
            </div>
            <div>
              <dt>In Backblaze B2</dt>
              <dd>{counts.inB2 || 0} <small>/ {counts.total || 0}</small></dd>
            </div>
            <div>
              <dt>Waiting B2 → TG</dt>
              <dd>{counts.pendingToTelegram || 0}</dd>
            </div>
            <div>
              <dt>Waiting TG → B2</dt>
              <dd>{counts.pendingToB2 || 0}</dd>
            </div>
          </dl>

          {st?.current && (
            <p className="cs-conn-meta">
              Syncing ({st.current.dir}): <strong>{st.current.name || st.current.id}</strong> · {st.current.stage}
              {st.current.pct ? ` ${st.current.pct}%` : ''}
            </p>
          )}
          {tgHealth.fixes.length > 0 && (
            <div className="cs-fix">
              <strong>What to do</strong>
              <ul>{tgHealth.fixes.map((f, i) => <li key={i}>{f}</li>)}</ul>
            </div>
          )}
        </div>
      </section>

      {/* =================================================================
          5. NEON DATABASES
         ================================================================= */}
      <section className="cs-reboot-sec" aria-labelledby="cs-sec-neon">
        <header className="cs-reboot-head">
          <div className="cs-reboot-title-wrap">
            <span className="cs-brand-badge is-neon" aria-hidden="true">
              <NeonIcon size={20} />
            </span>
            <div>
              <h2 id="cs-sec-neon">Neon Databases</h2>
              <p>{dbHealth.meta}</p>
            </div>
          </div>
          <div className="cs-foot-btns">
            <span className={`cs-node-state is-${dbHealth.state}`}>
              <GlowDot state={dbHealth.state} size="sm" />
              {dbHealth.label}
            </span>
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
        </header>

        <div className="cs-node-card">
          <dl className="cs-stat-grid">
            <div>
              <dt>Primary DB #1</dt>
              <dd>{err && !st ? 'Unknown' : st?.dbError ? 'Error' : backup.readingFallback ? 'Fallback' : st?.hasPrimaryDb === false ? 'Not set' : 'Connected'}</dd>
            </div>
            <div>
              <dt>Backup DB #2</dt>
              <dd>{err && !st ? 'Unknown' : backup.configured ? 'Connected' : 'Not set'}</dd>
            </div>
            <div>
              <dt>Active read DB</dt>
              <dd>{backup.readingFallback ? 'Backup #2' : 'Primary #1'}</dd>
            </div>
            <div>
              <dt>Last mirror</dt>
              <dd>
                {(() => {
                  const rowsTotal = backup.lastCounts
                    ? Object.values(backup.lastCounts).reduce((a, b) => a + (Number(b) || 0), 0)
                    : 0;
                  if (backup.running) return 'Mirroring…';
                  if (backup.lastSyncAt) {
                    return backup.lastOk === false
                      ? 'Failed'
                      : `${fmtWhen(backup.lastSyncAt)}${backup.lastCounts ? ` · ${rowsTotal.toLocaleString()} rows` : ''}`;
                  }
                  return backup.lastOk === false ? 'Failed' : 'Not yet';
                })()}
              </dd>
            </div>
          </dl>

          {dbHealth.fixes.length > 0 && (
            <div className="cs-fix">
              <strong>What to do</strong>
              <ul>{dbHealth.fixes.map((f, i) => <li key={i}>{f}</li>)}</ul>
            </div>
          )}
        </div>
      </section>

      {st?.lastError && (
        <p className="cs-bw-note">Last sync issue: {st.lastError}</p>
      )}
    </div>
  );
}
