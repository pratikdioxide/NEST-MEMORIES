/* Zero-dependency live Render worker ON/OFF auto-detection probe & wake notifier.
   - Local / worker roles ('worker', 'all') report online (self).
   - Web role ('web') pings RENDER_WORKER_URL/api/ping with a 3.5s timeout and caches result for 25s.
   - Validates URL strictly (http/https from server env only; never accepts user-supplied URLs). */
const g = globalThis;
const RENDER_PROBE_CACHE = (g.__nestRenderProbe = g.__nestRenderProbe || { ts: 0, value: null });
const RENDER_PROBE_TTL_MS = 25000;

export function hasRenderUrlEnv() {
  return Boolean(String(process.env.RENDER_WORKER_URL || '').trim());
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

  const rawUrl = String(process.env.RENDER_WORKER_URL || '').trim();
  if (!rawUrl) {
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

  if (!force && RENDER_PROBE_CACHE.value && Date.now() - RENDER_PROBE_CACHE.ts < RENDER_PROBE_TTL_MS) {
    return RENDER_PROBE_CACHE.value;
  }

  let target;
  let targetHost = '';
  try {
    const origin = normalizeRenderBaseUrl(rawUrl);
    const u = new URL(`${origin}/api/ping`);
    targetHost = u.host;
    target = u.toString();
  } catch {
    const bad = {
      configured: true,
      self: false,
      online: false,
      status: 'offline',
      latencyMs: null,
      checkedAt: Date.now(),
      error: 'Invalid RENDER_WORKER_URL (must start with https://)',
    };
    RENDER_PROBE_CACHE.ts = Date.now();
    RENDER_PROBE_CACHE.value = bad;
    return bad;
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
  RENDER_PROBE_CACHE.ts = Date.now();
  RENDER_PROBE_CACHE.value = result;
  return result;
}

/* Safe non-blocking wake call from Vercel -> Render worker (uses env-configured server URL + shared secret only). */
export function notifyRemoteWorker(reason = 'change') {
  wakeRemoteWorker({ reason, syncChannel: false, timeoutMs: 3000 }).catch(() => {});
}

export async function wakeRemoteWorker({ reason = 'change', syncChannel = false, timeoutMs = 25000 } = {}) {
  const rawUrl = String(process.env.RENDER_WORKER_URL || '').trim();
  const secret = String(process.env.WORKER_SECRET || '').trim();
  if (!rawUrl || !secret) {
    return {
      ok: false,
      error: !rawUrl ? 'RENDER_WORKER_URL is not configured.' : 'WORKER_SECRET is not configured.',
    };
  }
  let target;
  try {
    const origin = normalizeRenderBaseUrl(rawUrl);
    target = `${origin}/api/worker/wake`;
  } catch {
    return { ok: false, error: 'Invalid RENDER_WORKER_URL.' };
  }
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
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
      return { ok: false, status: res.status, error: data?.error || `Render worker returned HTTP ${res.status}.` };
    }
    return { ok: true, status: res.status, data };
  } catch (e) {
    return { ok: false, error: e?.name === 'AbortError' ? 'Render worker timed out (may be waking up).' : 'Could not reach Render worker.' };
  } finally {
    clearTimeout(t);
  }
}
