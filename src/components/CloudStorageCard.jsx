'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './Icon';
import InfoTip from './InfoTip';
import CloudSkeleton from './skeletons/CloudSkeleton';
import { BackblazeIcon, NeonIcon, RenderIcon, TelegramIcon } from './CloudBrandIcons';
import { useSession } from '../core/session';
import { isAdmin } from '../core/users';
import { fmtBytes } from '../core/utils';

const DEFAULT_RENDER_BW_LIMIT = 100 * 1024 * 1024 * 1024; // 100 GB monthly reference

function Bar({ value, total, live = false, indeterminate = false }) {
  const pct = total > 0 ? Math.min(100, Math.max(value > 0 ? 2 : 0, Math.round((value / total) * 100))) : 0;
  return (
    <span className={`ss-bar ${live ? 'is-live' : ''} ${indeterminate ? 'is-indeterminate' : ''}`} aria-hidden="true">
      <i style={indeterminate ? undefined : { width: `${pct}%` }} />
    </span>
  );
}

function GlowDot({ state, size = '', title = '' }) {
  const cls = state === 'ok' ? 'is-ok' : state === 'bad' ? 'is-bad' : state === 'warn' ? 'is-warn' : '';
  return (
    <span
      className={`cs-dot ${cls} ${size}`.trim()}
      title={title || undefined}
      role={title ? 'img' : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
    />
  );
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
      label: 'Offline',
      meta: 'Could not reach server to check Render Worker.',
      fixes: ['Fix the server connection / admin session error above, then click Check servers.'],
    };
  }
  if (!rw || !rw.configured) {
    return {
      state: 'bad',
      label: 'Not configured',
      meta: 'Add RENDER_WORKER_URL in Vercel environment variables.',
      fixes: [
        'Deploy a worker service on Render (APP_ROLE=worker) using render.yaml.',
        'Paste the Render template into Vercel environment variables and redeploy.',
      ],
    };
  }
  if (rw.online) {
    if (!rw.self && st?.hasWorkerSecret === false) {
      return {
        state: 'warn',
        label: 'Missing secret',
        meta: `Render responded in ${rw.latencyMs ?? 0} ms, but WORKER_SECRET is missing on Vercel.`,
        fixes: ['Add matching WORKER_SECRET to both Vercel and Render env vars and redeploy.'],
      };
    }
    return {
      state: 'ok',
      label: rw.self ? 'Local' : `${rw.latencyMs ?? 0} ms`,
      meta: rw.self
        ? 'Worker running in this process.'
        : `Active: ${rw.activeLabel || rw.targetHost || 'Render'} · Checked ${fmtWhen(rw.checkedAt)}`,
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
    label: pending > 0 ? `Syncing (${pending})` : 'Online',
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
      meta: 'Primary Neon DB #1 active · Backup DB #2 not attached.',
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
    label: backup.readingFallback ? 'Fallback DB #2' : 'Online',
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
    return { state: 'bad', needsCors: false, ping: 'Error', meta: firstErr, fixes };
  }
  if (chk?.ok && chk.cors?.checked) {
    if (!chk.cors.configured || !chk.cors.hasPut) {
      return {
        state: 'warn',
        needsCors: true,
        ping: 'CORS missing',
        meta: `${chk.ms} ms · Direct browser uploads blocked until bucket CORS allows PUT & GET.`,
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
        ping: 'CORS mismatch',
        meta: `${chk.ms} ms · Bucket CORS does not include ${currentOrigin}.`,
        fixes: ['Click Enable CORS below to allow this origin automatically.'],
      };
    }
  }
  if (acc.isFull) {
    return {
      state: 'warn',
      needsCors: false,
      ping: chk?.ok ? `Full · ${chk.ms} ms` : 'Full',
      meta: acc.fullReason || 'Account reached storage limit — new uploads route to next B2 account.',
      fixes: [],
    };
  }
  if (chk?.ok) {
    return {
      state: 'ok',
      needsCors: !chk.cors?.checked,
      ping: `${chk.ms} ms`,
      meta: `${acc.bucket} · ${acc.region}${chk.cors?.checked ? ' · CORS OK' : ''}`,
      fixes: [],
    };
  }
  return {
    state: 'ok',
    needsCors: true,
    ping: '',
    meta: `${acc.bucket} · ${acc.region}`,
    fixes: [],
  };
}

/* Cloud & Servers (/settings/cloud) — ordered:
   1. Backblaze B2 (2-col grid + inline same-row template card)
   2. Render Servers (env-only, 2-col grid + API key auto-discovery + bandwidth progress bar + inline same-row template card)
   3. Telegram Storage
   4. Neon Databases
   Previews & Sprites lives in Settings -> Storage. */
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

  const activeRef = useRef(false);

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
                ? `Backblaze B2 reachable, but ${missingCors} bucket${missingCors === 1 ? '' : 's'} need CORS enabled for direct uploads.`
                : `Backblaze B2 OK (${j.checks.length} bucket${j.checks.length === 1 ? '' : 's'} · CORS OK).`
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
            ? 'No Render worker servers configured in Vercel env.'
            : rw.online
              ? totalSrv > 1
                ? `${onSrv} of ${totalSrv} Render servers online · Active: ${rw.activeLabel || 'Render'} (${rw.latencyMs ?? 0} ms).`
                : `Render worker online (${rw.latencyMs ?? 0} ms).`
              : `All Render servers offline${rw.error ? ` — ${rw.error}` : ''}.`
        );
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
    } catch (e) {
      setErr(e?.message || 'Action failed.');
    } finally {
      setBusy('');
    }
  }, [load]);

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

  activeRef.current = Boolean(st?.busy)
    || (st?.counts?.pendingToTelegram || 0) > 0
    || (st?.counts?.pendingToB2 || 0) > 0;

  useEffect(() => {
    if (!admin) return undefined;
    load();
    let t;
    const loop = () => {
      t = setTimeout(async () => {
        if (document.visibilityState === 'visible') {
          await load();
        }
        loop();
      }, activeRef.current ? 4000 : 15000);
    };
    loop();
    return () => {
      clearTimeout(t);
    };
  }, [admin, load]);

  if (!admin) return null;
  if (!st && !err) return <CloudSkeleton />;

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

  const onlineWorkersCount = renderWorkers.filter((w) => w.enabled && w.online).length;
  const enabledWorkersCount = renderWorkers.filter((w) => w.enabled).length;
  const b2OnlineCount = accounts.filter((a) => !checks[a.id] || checks[a.id].ok).length;
  const b2SummaryState = !b2.configured ? 'bad' : b2.allFull ? 'warn' : b2OnlineCount < accounts.length ? 'warn' : 'ok';
  const showB2TplCard = showB2Template || accounts.length === 0 || b2NeedsAlert;
  const showRenderTplCard = showRenderTemplate || renderWorkers.length === 0;

  return (
    <div className="cs-reboot">
      {/* Top status bar — glowing red/green/amber dots only (no verbose Connected / Both connected text) */}
      <div className="cs-summary-bar">
        <div className="cs-summary-items">
          <span className="cs-sum-item" title={b2.configured ? `${b2OnlineCount}/${accounts.length} online` : 'Not configured'}>
            <GlowDot state={b2SummaryState} size="sm" title={`Backblaze B2: ${b2SummaryState === 'ok' ? 'online' : b2SummaryState === 'warn' ? 'warning' : 'offline'}`} />
            <BackblazeIcon size={14} />
            <strong>B2</strong>
          </span>
          <span className="cs-sum-sep" aria-hidden="true">·</span>
          <span className="cs-sum-item" title={renderHealth.label}>
            <GlowDot state={renderHealth.state} size="sm" title={`Render: ${renderHealth.label}`} />
            <RenderIcon size={14} />
            <strong>Render</strong>
          </span>
          <span className="cs-sum-sep" aria-hidden="true">·</span>
          <span className="cs-sum-item" title={tgHealth.label}>
            <GlowDot state={tgHealth.state} size="sm" title={`Telegram: ${tgHealth.label}`} />
            <TelegramIcon size={14} />
            <strong>Telegram</strong>
          </span>
          <span className="cs-sum-sep" aria-hidden="true">·</span>
          <span className="cs-sum-item" title={dbHealth.label}>
            <GlowDot state={dbHealth.state} size="sm" title={`Neon: ${dbHealth.label}`} />
            <NeonIcon size={14} />
            <strong>Neon</strong>
          </span>
          <InfoTip label="About cloud backup">
            On web, media (including Private Vault) loads strictly from Backblaze B2. Render servers and buckets are managed via Vercel environment variables. Previews &amp; Sprites live in Settings → Storage.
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
            onClick={() => load()}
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
          1. BACKBLAZE B2 (2-COL PC GRID + INLINE SAME-ROW TEMPLATE CARD)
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
                  ? `${accounts.length} bucket${accounts.length === 1 ? '' : 's'} · Private Vault uses signed URLs only`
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
              {showB2Template ? 'Hide template' : `Template #${nextB2Slot}`}
            </button>
          </div>
        </header>

        {b2NeedsAlert && (
          <div className={`cs-alert ${b2.allFull ? 'is-full' : ''}`} style={{ marginTop: 0 }}>
            <Icon name="alert" size={16} strokeWidth={2.2} />
            <div>
              <strong>
                {!b2.configured
                  ? 'Add your first Backblaze B2 bucket in Vercel env'
                  : b2.allFull
                    ? 'All Backblaze B2 buckets are full'
                    : 'Backblaze B2 is near capacity (≥85%)'}
              </strong>
              <p>
                {!b2.configured
                  ? `Copy the ${nextB2Prefix}* template into Vercel and Render environment variables.`
                  : `Add ${nextB2Prefix}* in Vercel and Render. New uploads switch automatically.`}
              </p>
            </div>
          </div>
        )}

        <div className="cs-node-grid">
          {accounts.length === 0 ? (
            <div className="cs-node-card is-bad">
              <div className="cs-node-top">
                <div className="cs-node-title">
                  <GlowDot state="bad" title="Offline" />
                  <strong>No bucket linked yet</strong>
                </div>
              </div>
              <p className="cs-conn-meta">Add your first Backblaze B2 credentials using the template card.</p>
              <div className="cs-node-foot">
                <span className="cs-sec-note">0 buckets</span>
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
                <article key={acc.id} className={`cs-node-card is-${accHealth.state}`}>
                  <div className="cs-node-top">
                    <div className="cs-node-title">
                      <GlowDot state={accHealth.state} title={`Backblaze ${acc.label}: ${accHealth.state}`} />
                      <strong>{acc.label}</strong>
                      <span className="cs-inline-meta">
                        · {statusText(acc.status)}{acc.hasCdn ? ' · CDN' : ''}
                      </span>
                    </div>
                    {accHealth.ping && <span className={`cs-node-state is-${accHealth.state}`}>{accHealth.ping}</span>}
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
            })
          )}

          {showB2TplCard && (
            <article className="cs-node-card cs-template-node" aria-label={`Backblaze B2 template slot ${nextB2Slot}`}>
              <div className="cs-node-top">
                <div className="cs-node-title">
                  <BackblazeIcon size={15} />
                  <strong>B2 Template · Slot #{nextB2Slot}</strong>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => copyText(b2Template, 'b2')}
                >
                  <Icon name={copiedB2 ? 'check' : 'copy'} size={13} strokeWidth={2.2} />
                  {copiedB2 ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="cs-code cs-code-compact">{b2Template}</pre>
              <div className="cs-node-foot">
                <span className="cs-sec-note">Vercel &amp; Render env · {nextB2Prefix}*</span>
              </div>
            </article>
          )}
        </div>
      </section>

      {/* =================================================================
          2. RENDER SERVERS (VERCEL ENV ONLY · 2-COL GRID + INLINE TEMPLATE)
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
                  ? `${onlineWorkersCount} of ${enabledWorkersCount} online · managed via Vercel env`
                  : 'Add Render workers via Vercel environment variables'}
              </p>
            </div>
          </div>
          <div className="cs-foot-btns">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowRenderTemplate((v) => !v)}
            >
              <Icon name={showRenderTemplate ? 'close' : 'plus'} size={14} strokeWidth={2.2} />
              {showRenderTemplate ? 'Hide template' : `Template #${nextRenderEnv.slot}`}
            </button>
          </div>
        </header>

        {renderHealth.fixes.length > 0 && (
          <div className="cs-alert" style={{ marginTop: 0 }}>
            <Icon name="alert" size={16} strokeWidth={2.2} />
            <div>
              <strong>{renderHealth.meta}</strong>
              <ul className="cs-inline-fixes">
                {renderHealth.fixes.map((f, i) => <li key={i}>{f}</li>)}
              </ul>
            </div>
          </div>
        )}

        <div className="cs-node-grid">
          {renderWorkers.length === 0 ? (
            <div className="cs-node-card is-bad">
              <div className="cs-node-top">
                <div className="cs-node-title">
                  <GlowDot state="bad" title="No Render servers" />
                  <strong>No Render servers yet</strong>
                </div>
              </div>
              <p className="cs-conn-meta">
                Copy the template card into Vercel environment variables and redeploy. Web and Backblaze B2 keep working when Render is off.
              </p>
            </div>
          ) : (
            renderWorkers.map((w, idx) => {
              const state = !w.enabled ? 'warn' : w.online ? 'ok' : (w.status === 'standby' ? 'warn' : 'bad');
              const roleLabel = !w.enabled
                ? 'Paused'
                : w.role === 'active'
                  ? 'Active'
                  : w.status === 'standby' || w.online
                    ? 'Standby'
                    : 'Offline';
              const apiBw = w.bandwidth;
              const appBw = w.appTransfer || { bytesIn: 0, bytesOut: 0, total: 0 };
              const keyEnvName = apiBw?.apiKeyEnv || w.apiKeyEnv || 'RENDER_API_KEY';
              const bwLimit = Number(apiBw?.limitBytes) || DEFAULT_RENDER_BW_LIMIT;
              const bwUsed = apiBw?.available ? Number(apiBw.bytes) || 0 : Number(appBw.total) || 0;
              const hasRealBw = Boolean(apiBw?.available);
              const isApiConnected = Boolean(w.hasApiKey && !apiBw?.error);
              const periodText = apiBw?.periodLabel === '24h'
                ? 'last 24h'
                : apiBw?.periodLabel === '1h'
                  ? 'last 1h'
                  : 'this month';
              const bwTitle = hasRealBw
                ? `Bandwidth (${periodText})`
                : isApiConnected
                  ? 'Render API active'
                  : 'App sync transfer';
              const bwSub = hasRealBw
                ? `of ${fmtBytes(bwLimit)} · ${keyEnvName}${apiBw?.autoDiscovered ? ' · auto-linked' : ''}${apiBw?.periodLabel && apiBw.periodLabel !== 'month' ? ` · ${periodText}` : ''}`
                : apiBw?.error
                  ? `${apiBw.error}`
                  : isApiConnected
                    ? `In ${fmtBytes(appBw.bytesIn)} · Out ${fmtBytes(appBw.bytesOut)}${apiBw?.reason === 'service-not-found' ? ' · service host unmatched' : ''}`
                    : `In ${fmtBytes(appBw.bytesIn)} · Out ${fmtBytes(appBw.bytesOut)}`;

              return (
                <article key={w.id} className={`cs-node-card is-${state} ${!w.enabled ? 'is-disabled' : ''}`}>
                  <div className="cs-node-top">
                    <div className="cs-node-title">
                      <GlowDot state={state} title={`${w.label}: ${state}`} />
                      <strong>{w.label}</strong>
                      <span className="cs-inline-meta">· {roleLabel} · ENV #{idx + 1}</span>
                    </div>
                    {w.online && (
                      <span className="cs-node-state is-ok">
                        {w.self ? 'Local' : `${w.latencyMs ?? 0} ms`}
                      </span>
                    )}
                  </div>

                  {w.url && <p className="cs-srv-url">{w.url}</p>}
                  {w.error && <p className="cs-conn-meta">{w.error}</p>}

                  <div className="cs-bw-block">
                    <div className="cs-usage-row">
                      <b>{fmtBytes(bwUsed)}</b>
                      <span>{hasRealBw ? `${Math.round((bwUsed / bwLimit) * 100)}% of 100 GB (${periodText})` : bwTitle}</span>
                    </div>
                    <Bar
                      value={hasRealBw ? bwUsed : (isApiConnected ? Math.max(bwUsed, 1) : bwUsed)}
                      total={hasRealBw ? bwLimit : (isApiConnected ? Math.max(bwUsed, 100 * 1024 * 1024) : Math.max(1, bwUsed))}
                      live={Boolean(w.online && isApiConnected && !hasRealBw)}
                    />
                    <p className="cs-conn-meta">{bwSub}</p>
                  </div>

                  <div className="cs-node-foot">
                    <span className="cs-sec-note">
                      <GlowDot state={isApiConnected ? 'ok' : apiBw?.error ? 'bad' : 'warn'} size="sm" title={isApiConnected ? 'API key configured' : 'API key missing or error'} />
                      {' '}
                      {keyEnvName}
                      {w.serviceId ? ` · ${w.serviceId}` : ''}
                    </span>
                    <span className="cs-sec-note">
                      {w.source === 'env' ? w.envKey || 'RENDER_WORKER_URL' : 'This process'}
                    </span>
                  </div>
                </article>
              );
            })
          )}

          {showRenderTplCard && (
            <article className="cs-node-card cs-template-node" aria-label={`Render server template slot ${nextRenderEnv.slot}`}>
              <div className="cs-node-top">
                <div className="cs-node-title">
                  <RenderIcon size={15} />
                  <strong>Render Template · #{nextRenderEnv.slot}</strong>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => copyText(renderTemplate, 'render')}
                >
                  <Icon name={copiedRender ? 'check' : 'copy'} size={13} strokeWidth={2.2} />
                  {copiedRender ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="cs-code cs-code-compact">{renderTemplate}</pre>
              <div className="cs-node-foot">
                <span className="cs-sec-note">Vercel env only · {nextRenderEnv.urlKey}</span>
              </div>
            </article>
          )}
        </div>
      </section>

      {/* =================================================================
          3. TELEGRAM STORAGE
         ================================================================= */}
      <section className="cs-reboot-sec" aria-labelledby="cs-sec-tg">
        <header className="cs-reboot-head">
          <div className="cs-reboot-title-wrap">
            <span className="cs-brand-badge is-tg" aria-hidden="true">
              <TelegramIcon size={20} />
            </span>
            <div>
              <h2 id="cs-sec-tg" className="cs-head-dot-row">
                Telegram Storage
                <GlowDot state={tgHealth.state} size="sm" title={`Telegram: ${tgHealth.label}`} />
              </h2>
              <p>{tgHealth.meta}</p>
            </div>
          </div>
          <div className="cs-foot-btns">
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
          4. NEON DATABASES
         ================================================================= */}
      <section className="cs-reboot-sec" aria-labelledby="cs-sec-neon">
        <header className="cs-reboot-head">
          <div className="cs-reboot-title-wrap">
            <span className="cs-brand-badge is-neon" aria-hidden="true">
              <NeonIcon size={20} />
            </span>
            <div>
              <h2 id="cs-sec-neon" className="cs-head-dot-row">
                Neon Databases
                <GlowDot state={dbHealth.state} size="sm" title={`Neon: ${dbHealth.label}`} />
              </h2>
              <p>{dbHealth.meta}</p>
            </div>
          </div>
          <div className="cs-foot-btns">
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
              <dd className="cs-stat-dot-val">
                <GlowDot
                  state={err && !st ? 'bad' : st?.dbError ? 'bad' : backup.readingFallback ? 'warn' : st?.hasPrimaryDb === false ? 'warn' : 'ok'}
                  size="sm"
                  title="Primary DB #1"
                />
                <span>{err && !st ? 'Offline' : st?.dbError ? 'Error' : backup.readingFallback ? 'Fallback' : st?.hasPrimaryDb === false ? 'Not set' : 'Active'}</span>
              </dd>
            </div>
            <div>
              <dt>Backup DB #2</dt>
              <dd className="cs-stat-dot-val">
                <GlowDot
                  state={err && !st ? 'bad' : backup.configured ? 'ok' : 'warn'}
                  size="sm"
                  title="Backup DB #2"
                />
                <span>{err && !st ? 'Offline' : backup.configured ? 'Ready' : 'Not set'}</span>
              </dd>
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
