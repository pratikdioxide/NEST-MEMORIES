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

  const base = String(process.env.RENDER_WORKER_URL || '').trim().replace(/\/+$/, '');
  if (!base) {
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
  try {
    const u = new URL(`${base}/api/ping`);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('invalid-protocol');
    target = u.toString();
  } catch {
    const bad = {
      configured: true,
      self: false,
      online: false,
      status: 'offline',
      latencyMs: null,
      checkedAt: Date.now(),
      error: 'Invalid RENDER_WORKER_URL',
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
        httpStatus: res.status,
        latencyMs,
        checkedAt: Date.now(),
        error: res.status === 503 ? 'Service sleeping or suspended (503)' : `HTTP ${res.status}`,
      };
    }
  } catch (e) {
    const isAbort = e?.name === 'AbortError';
    result = {
      configured: true,
      self: false,
      online: false,
      status: 'offline',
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
  const base = String(process.env.RENDER_WORKER_URL || '').trim().replace(/\/+$/, '');
  const secret = String(process.env.WORKER_SECRET || '').trim();
  if (!base || !secret) return;
  let target;
  try {
    const u = new URL(`${base}/api/worker/wake`);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return;
    target = u.toString();
  } catch {
    return;
  }
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 3000);
  t.unref?.();
  fetch(target, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-worker-secret': secret },
    body: JSON.stringify({ reason: String(reason).slice(0, 40) }),
    signal: ac.signal,
  }).catch(() => {}).finally(() => clearTimeout(t));
}
