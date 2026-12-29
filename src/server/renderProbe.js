/* Zero-dependency live Render worker ON/OFF auto-detection probe, multi-server failover & wake notifier.
   - Local / worker roles ('worker', 'all') report online (self).
   - Web role ('web') checks all enabled Render workers (env RENDER_WORKER_URL / RENDER_WORKER_2_URL..10
     plus admin-added servers from DB) via /api/ping with a 3.5s timeout, cached per server for 25s.
   - Automatically fails over to the next online enabled server in priority order when waking/syncing.
   - Validates URLs strictly (never uses raw unvalidated paths). */
const g = globalThis;
const RENDER_PROBE_MAP = (g.__nestRenderProbeMap = g.__nestRenderProbeMap || new Map());
const RENDER_PROBE_TTL_MS = 25000;

export function hasRenderUrlEnv() {
  for (let slot = 1; slot <= 10; slot += 1) {
    const key = slot === 1 ? 'RENDER_WORKER_URL' : `RENDER_WORKER_${slot}_URL`;
    if (String(process.env[key] || '').trim()) return true;
  }
  return false;
}

export function hasWorkerSecretEnv() {
  return Boolean(String(process.env.WORKER_SECRET || '').trim());
}

export function normalizeRenderBaseUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const u = new URL(trimmed);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('invalid-protocol');
  return u.origin;
}

export function clearRenderProbeCache(url = '') {
  if (!url) {
    RENDER_PROBE_MAP.clear();
    return;
  }
  try {
    const origin = normalizeRenderBaseUrl(url).toLowerCase();
    RENDER_PROBE_MAP.delete(origin);
  } catch {
    RENDER_PROBE_MAP.clear();
  }
}

async function loadRegistryModule() {
  return import('./renderWorkers.js');
}

export async function probeOneWorker(worker, { force = false } = {}) {
  const rawUrl = String(worker?.url || '').trim();
  let origin;
  let target;
  let targetHost = '';
  try {
    origin = normalizeRenderBaseUrl(rawUrl);
    if (!origin) throw new Error('empty-url');
    const u = new URL(`${origin}/api/ping`);
    targetHost = u.host;
    target = u.toString();
  } catch {
    return {
      configured: true,
      self: false,
      online: false,
      status: 'offline',
      latencyMs: null,
      checkedAt: Date.now(),
      error: 'Invalid RENDER_WORKER_URL (must start with https://)',
    };
  }

  const cacheKey = origin.toLowerCase();
  const cached = RENDER_PROBE_MAP.get(cacheKey);
  if (!force && cached && Date.now() - cached.ts < RENDER_PROBE_TTL_MS) {
    return cached.value;
  }

  const started = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 3500);
  timer.unref?.();
  let result;
  try {
    const res = await fetch(target, { method: 'GET', cache: 'no-store', signal: ac.signal });
    const latencyMs = Date.now() - started;
    if (res.ok) {
      result = {
        configured: true,
        self: false,
        online: true,
        status: 'online',
        targetHost,
        httpStatus: res.status,
        latencyMs,
        checkedAt: Date.now(),
        error: null,
      };
    } else {
      result = {
        configured: true,
        self: false,
        online: false,
        status: 'offline',
        targetHost,
        httpStatus: res.status,
        latencyMs,
        checkedAt: Date.now(),
        error: res.status === 503
          ? 'Service sleeping or suspended (503)'
          : res.status === 404
            ? `HTTP 404 (/api/ping not found on ${targetHost})`
            : `HTTP ${res.status}`,
      };
    }
  } catch (e) {
    const isAbort = e?.name === 'AbortError';
    result = {
      configured: true,
      self: false,
      online: false,
      status: 'offline',
      targetHost,
      latencyMs: Date.now() - started,
      checkedAt: Date.now(),
      error: isAbort ? 'Timed out (sleeping or suspended)' : 'Unreachable',
    };
  } finally {
    clearTimeout(timer);
  }
  RENDER_PROBE_MAP.set(cacheKey, { ts: Date.now(), value: result });
  return result;
}

function attachAppTransfer(worker, appTransfer) {
  const norm = String(worker?.url || '').replace(/\/+$/, '').toLowerCase();
  const fromMap = appTransfer?.byUrl?.[norm] || null;
  const bytesIn = Math.max(Number(worker?.bytesIn) || 0, Number(fromMap?.bytesIn) || 0);
  const bytesOut = Math.max(Number(worker?.bytesOut) || 0, Number(fromMap?.bytesOut) || 0);
  return { bytesIn, bytesOut, total: bytesIn + bytesOut };
}

export async function probeAllRenderWorkers({ force = false, includeBandwidth = false } = {}) {
  const role = String(process.env.APP_ROLE || 'all').trim().toLowerCase() || 'all';
  let reg;
  try {
    reg = await loadRegistryModule();
  } catch {
    reg = null;
  }

  const hasRenderApiKey = Boolean(reg?.hasRenderApiKeyEnv?.() || String(process.env.RENDER_API_KEY || '').trim());
  const list = reg ? await reg.listRenderWorkers() : [];
  const nextRenderEnv = reg?.getNextRenderEnvSlot
    ? reg.getNextRenderEnvSlot(list)
    : { slot: list.length + 1, urlKey: `RENDER_WORKER_${list.length + 1}_URL`, labelKey: `RENDER_WORKER_${list.length + 1}_LABEL`, serviceIdKey: `RENDER_WORKER_${list.length + 1}_SERVICE_ID`, apiKeyKey: `RENDER_WORKER_${list.length + 1}_API_KEY` };
  const appTransfer = reg ? await reg.loadAppTransferStats() : { totalIn: 0, totalOut: 0, byUrl: {} };

  if (role === 'worker' || role === 'all') {
    const selfUrl = String(process.env.RENDER_EXTERNAL_URL || '').trim();
    const selfSrv = String(process.env.RENDER_SERVICE_ID || '').trim();
    const localBw = appTransfer?.byUrl?.local || { bytesIn: 0, bytesOut: 0 };
    const selfBwApi = includeBandwidth && (selfSrv || (selfUrl && hasRenderApiKey)) && reg
      ? await reg.fetchRenderBandwidth(selfSrv, { force, apiKeyEnv: 'RENDER_API_KEY', envSlot: 1, workerUrl: selfUrl })
      : null;
    const selfWorker = {
      id: 'self',
      label: 'This server (local worker)',
      url: selfUrl || '',
      serviceId: selfBwApi?.serviceId || selfSrv || '',
      apiKeyEnv: 'RENDER_API_KEY',
      hasApiKey: Boolean(String(process.env.RENDER_API_KEY || '').trim()),
      priority: 0,
      enabled: true,
      source: 'self',
      configured: true,
      self: true,
      online: true,
      status: 'online',
      role: 'active',
      latencyMs: 0,
      checkedAt: Date.now(),
      error: null,
      appTransfer: {
        bytesIn: Number(localBw.bytesIn) || 0,
        bytesOut: Number(localBw.bytesOut) || 0,
        total: (Number(localBw.bytesIn) || 0) + (Number(localBw.bytesOut) || 0),
      },
      bandwidth: selfBwApi,
    };
    const extraWorkers = await Promise.all(
      list.map(async (w) => {
        const bw = includeBandwidth && (w.serviceId || w.hasApiKey) && reg
          ? await reg.fetchRenderBandwidth(w.serviceId, { force, apiKeyEnv: w.apiKeyEnv, envSlot: w.envSlot, workerUrl: w.url })
          : null;
        return {
          ...w,
          serviceId: bw?.serviceId || w.serviceId,
          configured: true,
          self: false,
          online: false,
          status: w.enabled ? 'standby' : 'disabled',
          role: w.enabled ? 'standby' : 'disabled',
          latencyMs: null,
          checkedAt: Date.now(),
          error: null,
          appTransfer: attachAppTransfer(w, appTransfer),
          bandwidth: bw,
        };
      })
    );
    return {
      configured: true,
      self: true,
      online: true,
      activeId: 'self',
      activeWorker: selfWorker,
      workers: [selfWorker, ...extraWorkers],
      nextRenderEnv,
      hasRenderApiKey,
      appTransfer,
    };
  }

  // Web tier: probe all enabled workers in parallel (disabled ones stay skipped)
  if (!list.length) {
    return {
      configured: false,
      self: false,
      online: false,
      activeId: null,
      activeWorker: null,
      workers: [],
      nextRenderEnv,
      hasRenderApiKey,
      appTransfer,
    };
  }

  const probed = await Promise.all(
    list.map(async (w) => {
      const [probe, bw] = await Promise.all([
        w.enabled
          ? probeOneWorker(w, { force })
          : Promise.resolve({
            configured: true,
            self: false,
            online: false,
            status: 'disabled',
            latencyMs: null,
            checkedAt: Date.now(),
            error: null,
          }),
        includeBandwidth && (w.serviceId || w.hasApiKey) && reg
          ? reg.fetchRenderBandwidth(w.serviceId, { force, apiKeyEnv: w.apiKeyEnv, envSlot: w.envSlot, workerUrl: w.url })
          : Promise.resolve(null),
      ]);
      return {
        ...w,
        serviceId: bw?.serviceId || w.serviceId,
        ...probe,
        appTransfer: attachAppTransfer(w, appTransfer),
        bandwidth: bw,
      };
    })
  );

  let activeWorker = null;
  const workers = probed.map((w) => {
    let roleLabel = 'offline';
    if (!w.enabled) {
      roleLabel = 'disabled';
    } else if (w.online && !activeWorker) {
      activeWorker = w;
      roleLabel = 'active';
    } else if (w.online) {
      roleLabel = 'standby';
    }
    return { ...w, role: roleLabel };
  });

  if (activeWorker) {
    activeWorker = workers.find((w) => w.id === activeWorker.id) || activeWorker;
  }

  return {
    configured: true,
    self: false,
    online: Boolean(activeWorker),
    activeId: activeWorker?.id || null,
    activeWorker,
    workers,
    nextRenderEnv,
    hasRenderApiKey,
    appTransfer,
  };
}

export async function probeRenderWorker({ force = false } = {}) {
  const role = String(process.env.APP_ROLE || 'all').trim().toLowerCase() || 'all';
  if (role === 'worker' || role === 'all') {
    return {
      configured: true,
      self: true,
      online: true,
      status: 'online',
      latencyMs: 0,
      checkedAt: Date.now(),
      error: null,
    };
  }

  const all = await probeAllRenderWorkers({ force, includeBandwidth: false });
  if (!all.configured || !all.workers.length) {
    if (hasRenderUrlEnv()) {
      return {
        configured: true,
        self: false,
        online: false,
        status: 'offline',
        latencyMs: null,
        checkedAt: Date.now(),
        error: 'Invalid RENDER_WORKER_URL (must start with https://)',
      };
    }
    return {
      configured: false,
      self: false,
      online: false,
      status: 'not-configured',
      latencyMs: null,
      checkedAt: Date.now(),
      error: null,
    };
  }

  const enabled = all.workers.filter((w) => w.enabled);
  const onlineCount = enabled.filter((w) => w.online).length;
  const primary = all.activeWorker || enabled[0] || all.workers[0];
  return {
    configured: true,
    self: false,
    online: Boolean(all.activeWorker),
    status: all.activeWorker ? 'online' : 'offline',
    targetHost: primary?.targetHost || '',
    httpStatus: primary?.httpStatus,
    latencyMs: primary?.latencyMs ?? null,
    checkedAt: primary?.checkedAt || Date.now(),
    error: all.activeWorker ? null : (primary?.error || (enabled.length ? 'All Render servers are offline' : 'All Render servers are disabled')),
    activeId: all.activeId,
    activeLabel: all.activeWorker?.label || null,
    serverCount: enabled.length,
    onlineCount,
  };
}

/* Safe non-blocking wake call from Vercel -> Render worker (tries enabled servers in priority order with failover). */
export function notifyRemoteWorker(reason = 'change') {
  wakeRemoteWorker({ reason, syncChannel: false, timeoutMs: 3000 }).catch(() => {});
}

export async function wakeRemoteWorker({ reason = 'change', syncChannel = false, timeoutMs = 25000 } = {}) {
  let servers = [];
  try {
    const reg = await loadRegistryModule();
    servers = (await reg.listRenderWorkers()).filter((w) => w.enabled);
  } catch {
    const fallbackUrl = String(process.env.RENDER_WORKER_URL || '').trim();
    if (fallbackUrl) {
      servers = [{ id: 'env_1', label: 'Render #1', url: fallbackUrl, enabled: true }];
    }
  }

  if (!servers.length) {
    return { ok: false, error: 'No enabled Render worker server (or RENDER_WORKER_URL) is configured.' };
  }

  const secret = String(process.env.WORKER_SECRET || '').trim();
  if (!secret) {
    return { ok: false, error: 'WORKER_SECRET is not configured.' };
  }

  const attempts = [];
  const perServerTimeout = servers.length > 1 ? Math.max(4000, Math.min(timeoutMs, 12000)) : timeoutMs;

  for (let i = 0; i < servers.length; i += 1) {
    const w = servers[i];
    let target;
    try {
      const origin = normalizeRenderBaseUrl(w.url);
      target = `${origin}/api/worker/wake`;
    } catch {
      attempts.push({ id: w.id, label: w.label, ok: false, error: 'Invalid URL' });
      continue;
    }

    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), perServerTimeout);
    t.unref?.();
    try {
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-worker-secret': secret },
        body: JSON.stringify({ reason: String(reason).slice(0, 40), syncChannel: Boolean(syncChannel) }),
        signal: ac.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        attempts.push({ id: w.id, label: w.label, ok: false, status: res.status, error: data?.error || `HTTP ${res.status}` });
        continue;
      }
      return {
        ok: true,
        status: res.status,
        usedWorkerId: w.id,
        usedWorkerLabel: w.label,
        usedWorkerUrl: w.url,
        failover: i > 0,
        attempts,
        data,
      };
    } catch (e) {
      attempts.push({
        id: w.id,
        label: w.label,
        ok: false,
        error: e?.name === 'AbortError' ? 'Timed out (may be waking up)' : 'Unreachable',
      });
    } finally {
      clearTimeout(t);
    }
  }

  const summary = attempts.length === 1
    ? `Render worker failed: ${attempts[0].error}.`
    : `All ${attempts.length} Render servers failed (${attempts.map((a) => `${a.label}: ${a.error}`).join('; ')}).`;
  return { ok: false, error: summary, attempts };
}

/* Fetches live worker job progress (sync / thumb / sprite) from the active online Render worker.
   Uses ?local=1 so the worker replies from its own process without recursive probing. */
export async function fetchRemoteWorkerLiveState(worker, { timeoutMs = 2500 } = {}) {
  const secret = String(process.env.WORKER_SECRET || '').trim();
  if (!secret || !worker?.url) return null;
  let target;
  try {
    const origin = normalizeRenderBaseUrl(worker.url);
    target = `${origin}/api/worker/status?local=1`;
  } catch {
    return null;
  }
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  t.unref?.();
  try {
    const res = await fetch(target, {
      method: 'GET',
      headers: { 'x-worker-secret': secret },
      cache: 'no-store',
      signal: ac.signal,
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data) return null;
    return {
      busy: Boolean(data.busy),
      current: data.current || null,
      workerJobs: data.workerJobs || null,
      previews: data.previews || null,
      lastError: data.lastError || null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

function formatFaceAttemptHint(attempt) {
  const status = Number(attempt?.status) || 0;
  const label = attempt?.label || 'Render';
  if (status === 404) return `${label}: HTTP 404 (/api/worker/faces not found — redeploy Render worker)`;
  if (status === 401) {
    if (/not signed in/i.test(String(attempt?.error || ''))) {
      return `${label}: HTTP 401 (Blocked by login middleware — redeploy Render worker)`;
    }
    return `${label}: HTTP 401 (WORKER_SECRET mismatch between Vercel and Render)`;
  }
  if (status === 503) return `${label}: HTTP 503 (${attempt?.error || 'Check APP_ROLE=worker and DB on Render'})`;
  if (status) return `${label}: HTTP ${status}${attempt?.error && !/^HTTP \d+$/i.test(attempt.error) ? ` (${attempt.error})` : ''}`;
  return `${label}: ${attempt?.error || 'Unreachable'}`;
}

/* Forward a face detection scan to enabled Render workers in priority order with failover. */
export async function callRemoteWorkerFaces({ userId, photoId = '', timeoutMs = 45000 } = {}) {
  let servers = [];
  try {
    const reg = await loadRegistryModule();
    servers = (await reg.listRenderWorkers()).filter((w) => w.enabled);
  } catch {
    const fallbackUrl = String(process.env.RENDER_WORKER_URL || '').trim();
    if (fallbackUrl) {
      servers = [{ id: 'env_1', label: 'Render #1', url: fallbackUrl, enabled: true }];
    }
  }
  if (!servers.length) {
    return { ok: false, error: 'No enabled Render worker server is configured.' };
  }
  const secret = String(process.env.WORKER_SECRET || '').trim();
  if (!secret) {
    return { ok: false, error: 'WORKER_SECRET is not configured on Vercel.' };
  }
  const attempts = [];
  const perServerTimeout = servers.length > 1 ? Math.max(25000, Math.min(timeoutMs, 45000)) : timeoutMs;

  for (let i = 0; i < servers.length; i += 1) {
    const w = servers[i];
    let target;
    try {
      const origin = normalizeRenderBaseUrl(w.url);
      target = `${origin}/api/worker/faces`;
    } catch {
      attempts.push({ id: w.id, label: w.label, ok: false, error: 'Invalid URL' });
      continue;
    }

    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), perServerTimeout);
    t.unref?.();
    try {
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-worker-secret': secret },
        body: JSON.stringify({ userId: String(userId || ''), photoId: String(photoId || '').slice(0, 80) }),
        signal: ac.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        const errMsg = String(data?.error || `HTTP ${res.status}`).slice(0, 140);
        attempts.push({ id: w.id, label: w.label, ok: false, status: res.status, error: errMsg });
        continue;
      }
      return {
        ok: true,
        usedWorkerId: w.id,
        usedWorkerLabel: w.label,
        failover: i > 0,
        attempts,
        data,
      };
    } catch (e) {
      const secs = Math.round(perServerTimeout / 1000);
      attempts.push({
        id: w.id,
        label: w.label,
        ok: false,
        error: e?.name === 'AbortError' ? `Timed out (${secs}s)` : String(e?.message || e).slice(0, 80),
      });
    } finally {
      clearTimeout(t);
    }
  }
  const detail = attempts.map(formatFaceAttemptHint).join('; ');
  return {
    ok: false,
    error: detail || 'All Render servers are unreachable or failed.',
    attempts: attempts.map((a) => ({ label: a.label, status: a.status || null, error: a.error || '' })),
  };
}
