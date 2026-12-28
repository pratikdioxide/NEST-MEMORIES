/* Multi-server Render worker registry, strict SSRF URL validation, automatic failover helpers,
   and real Render bandwidth metrics (via RENDER_API_KEY + serviceId when configured, plus app-measured sync bytes).
   Secrets (WORKER_SECRET, RENDER_API_KEY) remain strictly server-side; never exposed to the browser. */
import crypto from 'crypto';
import { dbConfigured, hasRemoteDb, query } from './db.js';
import { normalizeRenderBaseUrl } from './renderProbe.js';

function canQueryWorkerDb() {
  if (!dbConfigured()) return false;
  const role = String(process.env.APP_ROLE || 'all').trim().toLowerCase();
  if (role === 'web' && !hasRemoteDb()) return false;
  return true;
}

const MAX_ENV_SLOTS = 10;
const BW_CACHE_TTL_MS = 5 * 60 * 1000;
const BW_ERR_CACHE_TTL_MS = 30 * 1000;
const SRV_CACHE_TTL_MS = 10 * 60 * 1000;
export const RENDER_FREE_BANDWIDTH_BYTES = 100 * 1024 * 1024 * 1024; // 100 GB monthly reference
const g = globalThis;
const BW_CACHE = (g.__nestRenderBwCache = g.__nestRenderBwCache || new Map()); // serviceId -> { ts, data }
const SRV_CACHE = (g.__nestRenderSrvCache = g.__nestRenderSrvCache || new Map()); // host:envName -> { ts, serviceId, reason }
const APP_BW_CACHE = (g.__nestAppBw = g.__nestAppBw || { inBytes: 0, outBytes: 0, dirty: false });

const SERVICE_ID_RE = /^srv-[a-z0-9]{6,40}$/i;
const API_KEY_ENV_RE = /^RENDER_(?:WORKER_[1-9]\d?_)?API_KEY(?:_[1-9]\d?)?$/i;
const PRIVATE_HOST_RE = /^(localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|::1|\[::1\]|169\.254\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+|192\.168\.\d+\.\d+)$/i;
const IPV4_LITERAL_RE = /^\d{1,3}(\.\d{1,3}){3}$/;

export function isValidServiceId(raw) {
  const s = String(raw || '').trim();
  return !s || SERVICE_ID_RE.test(s);
}

export function isValidApiKeyEnv(raw) {
  const s = String(raw || '').trim();
  return !s || API_KEY_ENV_RE.test(s);
}

export function resolveRenderApiKey({ apiKeyEnv = '', envSlot = 0 } = {}) {
  const customEnv = String(apiKeyEnv || '').trim();
  if (customEnv && API_KEY_ENV_RE.test(customEnv)) {
    const val = String(process.env[customEnv] || '').trim();
    if (val) return { key: val, envName: customEnv };
  }
  const slotNum = Number(envSlot) || 0;
  if (slotNum >= 2 && slotNum <= MAX_ENV_SLOTS) {
    const slotKeyName = `RENDER_WORKER_${slotNum}_API_KEY`;
    const slotVal = String(process.env[slotKeyName] || '').trim();
    if (slotVal) return { key: slotVal, envName: slotKeyName };
    const altName = `RENDER_API_KEY_${slotNum}`;
    const altVal = String(process.env[altName] || '').trim();
    if (altVal) return { key: altVal, envName: altName };
  }
  const defVal = String(process.env.RENDER_API_KEY || '').trim();
  if (defVal) return { key: defVal, envName: 'RENDER_API_KEY' };
  return { key: '', envName: customEnv || (slotNum >= 2 ? `RENDER_WORKER_${slotNum}_API_KEY` : 'RENDER_API_KEY') };
}

export function getNextRenderEnvSlot(workers = []) {
  const usedSlots = new Set();
  for (const w of workers) {
    if (w?.envSlot) usedSlots.add(Number(w.envSlot));
    const m = /^env_(\d+)$/.exec(String(w?.id || ''));
    if (m) usedSlots.add(Number(m[1]));
    const ak = /^RENDER_WORKER_(\d+)_API_KEY$/i.exec(String(w?.apiKeyEnv || ''));
    if (ak) usedSlots.add(Number(ak[1]));
  }
  let nextSlot = 1;
  while (usedSlots.has(nextSlot) || nextSlot <= workers.length) {
    nextSlot += 1;
    if (nextSlot > 20) break;
  }
  if (nextSlot === 1 && workers.length === 0) {
    return {
      slot: 1,
      urlKey: 'RENDER_WORKER_URL',
      labelKey: 'RENDER_WORKER_LABEL',
      serviceIdKey: 'RENDER_SERVICE_ID',
      apiKeyKey: 'RENDER_API_KEY',
    };
  }
  return {
    slot: nextSlot,
    urlKey: `RENDER_WORKER_${nextSlot}_URL`,
    labelKey: `RENDER_WORKER_${nextSlot}_LABEL`,
    serviceIdKey: `RENDER_WORKER_${nextSlot}_SERVICE_ID`,
    apiKeyKey: `RENDER_WORKER_${nextSlot}_API_KEY`,
  };
}

/**
 * Strict validator for admin-supplied Render worker server URLs (blocks SSRF to loopback/private/link-local hosts).
 * Requires https:// and returns the normalized origin string only.
 */
export function validateWorkerUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) throw new Error('Enter a Render server URL (https://...).');
  let u;
  try {
    u = new URL(trimmed);
  } catch {
    throw new Error('Invalid URL. Example: https://nest-worker.onrender.com');
  }
  if (u.protocol !== 'https:') throw new Error('Server URL must start with https://.');
  if (u.username || u.password) throw new Error('Server URL must not include credentials.');
  const host = u.hostname.toLowerCase();
  if (
    !host
    || host.includes('..')
    || PRIVATE_HOST_RE.test(host)
    || IPV4_LITERAL_RE.test(host)
    || host.startsWith('[')
    || host.endsWith('.local')
    || host.endsWith('.internal')
  ) {
    throw new Error('Server URL must be a public domain name (no localhost or private IPs).');
  }
  return u.origin;
}

export function getEnvRenderWorkers() {
  const list = [];
  const seen = new Set();
  for (let slot = 1; slot <= MAX_ENV_SLOTS; slot += 1) {
    const urlKey = slot === 1 ? 'RENDER_WORKER_URL' : `RENDER_WORKER_${slot}_URL`;
    const labelKey = slot === 1 ? 'RENDER_WORKER_LABEL' : `RENDER_WORKER_${slot}_LABEL`;
    const srvKey = slot === 1 ? 'RENDER_SERVICE_ID' : `RENDER_WORKER_${slot}_SERVICE_ID`;
    const rawUrl = String(process.env[urlKey] || '').trim();
    if (!rawUrl) continue;
    let url;
    try {
      url = normalizeRenderBaseUrl(rawUrl);
    } catch {
      continue;
    }
    const norm = url.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    const serviceId = String(process.env[srvKey] || '').trim();
    const explicitApiKeyEnv = slot === 1 ? 'RENDER_API_KEY' : `RENDER_WORKER_${slot}_API_KEY`;
    const resolvedKey = resolveRenderApiKey({ apiKeyEnv: explicitApiKeyEnv, envSlot: slot });
    list.push({
      id: `env_${slot}`,
      envSlot: slot,
      label: String(process.env[labelKey] || '').trim() || `Render #${slot}`,
      url,
      serviceId: SERVICE_ID_RE.test(serviceId) ? serviceId : '',
      apiKeyEnv: resolvedKey.envName,
      hasApiKey: Boolean(resolvedKey.key),
      priority: slot * 10,
      enabled: true,
      source: 'env',
      envKey: urlKey,
      bytesIn: 0,
      bytesOut: 0,
    });
  }
  return list;
}

export async function listRenderWorkers() {
  const envList = getEnvRenderWorkers();
  envList.sort((a, b) => a.priority - b.priority);
  return envList;
}

export async function addRenderWorker({ label, url, serviceId = '', apiKeyEnv = '', priority = null }) {
  const cleanUrl = validateWorkerUrl(url);
  const cleanSrv = String(serviceId || '').trim();
  if (!isValidServiceId(cleanSrv)) {
    throw new Error('Service ID must look like srv-xxxxxxxxx (from your Render dashboard URL).');
  }
  const cleanKeyEnv = String(apiKeyEnv || '').trim().toUpperCase();
  if (!isValidApiKeyEnv(cleanKeyEnv)) {
    throw new Error('API key env name must look like RENDER_API_KEY or RENDER_WORKER_2_API_KEY (enter only the env variable name, never the secret key).');
  }
  const existing = await listRenderWorkers();
  if (existing.some((w) => w.url.toLowerCase() === cleanUrl.toLowerCase())) {
    throw new Error('That Render server URL is already added.');
  }
  const maxPri = existing.reduce((m, w) => Math.max(m, Number(w.priority) || 0), 0);
  const pri = Number.isFinite(Number(priority)) ? Math.max(1, Math.min(9999, Math.round(Number(priority)))) : maxPri + 10;
  const id = `rw_${crypto.randomBytes(6).toString('hex')}`;
  const cleanLabel = String(label || '').trim().slice(0, 60) || `Render #${existing.length + 1}`;
  const { rows } = await query(
    `insert into render_workers (id, label, url, service_id, api_key_env, priority, enabled)
     values ($1, $2, $3, $4, $5, $6, true)
     returning id, label, url, service_id, api_key_env, priority, enabled, bytes_in, bytes_out`,
    [id, cleanLabel, cleanUrl, cleanSrv, cleanKeyEnv, pri]
  );
  const r = rows[0];
  const resolved = resolveRenderApiKey({ apiKeyEnv: r.api_key_env || '' });
  return {
    id: r.id,
    label: r.label,
    url: r.url,
    serviceId: r.service_id || '',
    apiKeyEnv: r.api_key_env || resolved.envName,
    hasApiKey: Boolean(resolved.key),
    priority: Number(r.priority) || pri,
    enabled: Boolean(r.enabled),
    source: 'db',
    bytesIn: Number(r.bytes_in) || 0,
    bytesOut: Number(r.bytes_out) || 0,
  };
}

export async function updateRenderWorker(id, patch = {}) {
  const cleanId = String(id || '').trim();
  if (!cleanId || cleanId.startsWith('env_')) {
    throw new Error('Environment-configured servers are managed in Vercel/Render env vars.');
  }
  const sets = [];
  const vals = [cleanId];
  if (patch.label !== undefined) {
    vals.push(String(patch.label || '').trim().slice(0, 60) || 'Render worker');
    sets.push(`label = $${vals.length}`);
  }
  if (patch.url !== undefined) {
    vals.push(validateWorkerUrl(patch.url));
    sets.push(`url = $${vals.length}`);
  }
  if (patch.serviceId !== undefined) {
    const s = String(patch.serviceId || '').trim();
    if (!isValidServiceId(s)) throw new Error('Service ID must look like srv-xxxxxxxxx.');
    vals.push(s);
    sets.push(`service_id = $${vals.length}`);
  }
  if (patch.apiKeyEnv !== undefined) {
    const k = String(patch.apiKeyEnv || '').trim().toUpperCase();
    if (!isValidApiKeyEnv(k)) {
      throw new Error('API key env name must look like RENDER_API_KEY or RENDER_WORKER_2_API_KEY.');
    }
    vals.push(k);
    sets.push(`api_key_env = $${vals.length}`);
  }
  if (patch.enabled !== undefined) {
    vals.push(Boolean(patch.enabled));
    sets.push(`enabled = $${vals.length}`);
  }
  if (patch.priority !== undefined && Number.isFinite(Number(patch.priority))) {
    vals.push(Math.max(1, Math.min(9999, Math.round(Number(patch.priority)))));
    sets.push(`priority = $${vals.length}`);
  }
  if (!sets.length) throw new Error('Nothing to update.');
  const { rows } = await query(
    `update render_workers set ${sets.join(', ')} where id = $1
     returning id, label, url, service_id, api_key_env, priority, enabled, bytes_in, bytes_out`,
    vals
  );
  if (!rows.length) throw new Error('Server not found.');
  const r = rows[0];
  const resolved = resolveRenderApiKey({ apiKeyEnv: r.api_key_env || '' });
  return {
    id: r.id,
    label: r.label,
    url: r.url,
    serviceId: r.service_id || '',
    apiKeyEnv: r.api_key_env || resolved.envName,
    hasApiKey: Boolean(resolved.key),
    priority: Number(r.priority) || 100,
    enabled: Boolean(r.enabled),
    source: 'db',
    bytesIn: Number(r.bytes_in) || 0,
    bytesOut: Number(r.bytes_out) || 0,
  };
}

export async function deleteRenderWorker(id) {
  const cleanId = String(id || '').trim();
  if (!cleanId || cleanId.startsWith('env_')) {
    throw new Error('Environment-configured servers are managed in Vercel/Render env vars.');
  }
  const res = await query('delete from render_workers where id = $1', [cleanId]);
  if (!res.rowCount) throw new Error('Server not found.');
  return { ok: true };
}

/* Tracks real app-level sync transfer bytes inside the worker process and persists periodically to DB. */
export async function recordWorkerTransfer({ bytesIn = 0, bytesOut = 0 } = {}) {
  const inAdd = Math.max(0, Math.round(Number(bytesIn) || 0));
  const outAdd = Math.max(0, Math.round(Number(bytesOut) || 0));
  if (!inAdd && !outAdd) return;
  APP_BW_CACHE.inBytes += inAdd;
  APP_BW_CACHE.outBytes += outAdd;

  if (!dbConfigured()) return;
  const selfUrl = String(process.env.RENDER_EXTERNAL_URL || '').trim();
  try {
    if (selfUrl) {
      const origin = normalizeRenderBaseUrl(selfUrl);
      const upd = await query(
        `update render_workers
         set bytes_in = coalesce(bytes_in, 0) + $2,
             bytes_out = coalesce(bytes_out, 0) + $3
         where lower(url) = lower($1)`,
        [origin, inAdd, outAdd]
      );
      if (upd.rowCount > 0) return;
    }
    const key = selfUrl ? `worker_bw:${selfUrl.replace(/\/+$/, '').toLowerCase()}` : 'worker_bw:local';
    const cur = await query('select value from tg_sync where key = $1', [key]);
    let prev = { inBytes: 0, outBytes: 0 };
    try { prev = JSON.parse(cur.rows[0]?.value || '{}'); } catch {}
    const next = {
      inBytes: (Number(prev.inBytes) || 0) + inAdd,
      outBytes: (Number(prev.outBytes) || 0) + outAdd,
      updatedAt: Date.now(),
    };
    await query(
      `insert into tg_sync (key, value) values ($1, $2)
       on conflict (key) do update set value = excluded.value`,
      [key, JSON.stringify(next)]
    );
  } catch (e) {
    // Non-fatal: metrics should never interrupt sync transfers
  }
}

export async function loadAppTransferStats() {
  const out = { totalIn: 0, totalOut: 0, byUrl: {} };
  if (!canQueryWorkerDb()) return out;
  try {
    const { rows } = await query(`select key, value from tg_sync where key like 'worker_bw:%'`);
    for (const r of rows) {
      let data = {};
      try { data = JSON.parse(r.value || '{}'); } catch {}
      const inB = Number(data.inBytes) || 0;
      const outB = Number(data.outBytes) || 0;
      out.totalIn += inB;
      out.totalOut += outB;
      const urlKey = r.key.slice('worker_bw:'.length);
      out.byUrl[urlKey] = { bytesIn: inB, bytesOut: outB, updatedAt: data.updatedAt || null };
    }
  } catch {}
  return out;
}

export function hasRenderApiKeyEnv() {
  if (String(process.env.RENDER_API_KEY || '').trim()) return true;
  for (let slot = 2; slot <= MAX_ENV_SLOTS; slot += 1) {
    if (String(process.env[`RENDER_WORKER_${slot}_API_KEY`] || '').trim()) return true;
    if (String(process.env[`RENDER_API_KEY_${slot}`] || '').trim()) return true;
  }
  return false;
}

/**
 * Extracts matching Render service ID (`srv-...`) for a worker URL by hostname/slug.
 */
export function matchRenderServiceIdFromList(services = [], workerUrl = '') {
  if (!Array.isArray(services) || !workerUrl) return '';
  let targetHost = '';
  try {
    targetHost = new URL(String(workerUrl).trim()).hostname.toLowerCase();
  } catch {
    return '';
  }
  if (!targetHost) return '';
  const targetSub = targetHost.split('.')[0] || '';
  for (const item of services) {
    const svc = item?.service && typeof item.service === 'object' ? item.service : item;
    const id = String(svc?.id || '').trim();
    if (!SERVICE_ID_RE.test(id)) continue;
    const rawUrl = String(svc?.serviceDetails?.url || svc?.url || '').trim();
    if (rawUrl) {
      try {
        if (new URL(rawUrl).hostname.toLowerCase() === targetHost) return id;
      } catch { /* ignore invalid service url */ }
    }
  }
  for (const item of services) {
    const svc = item?.service && typeof item.service === 'object' ? item.service : item;
    const id = String(svc?.id || '').trim();
    if (!SERVICE_ID_RE.test(id)) continue;
    const slug = String(svc?.slug || svc?.name || '').trim().toLowerCase();
    if (slug && targetSub && slug === targetSub) return id;
  }
  return '';
}

/**
 * Auto-discovers a Render service ID (`srv-...`) from the Render API when only RENDER_API_KEY
 * and RENDER_WORKER_URL are configured in Vercel env vars. Cached for 10 minutes.
 */
export async function discoverRenderServiceId(workerUrl, { force = false, apiKeyEnv = '', envSlot = 0 } = {}) {
  const { key: apiKey, envName: usedEnvName } = resolveRenderApiKey({ apiKeyEnv, envSlot });
  if (!apiKey) return { serviceId: '', apiKeyEnv: usedEnvName, reason: 'no-api-key' };
  let targetHost = '';
  try {
    targetHost = new URL(String(workerUrl || '').trim()).hostname.toLowerCase();
  } catch {
    return { serviceId: '', apiKeyEnv: usedEnvName, reason: 'invalid-url' };
  }
  if (!targetHost) return { serviceId: '', apiKeyEnv: usedEnvName, reason: 'invalid-url' };

  const cacheKey = `${targetHost}:${usedEnvName}`;
  const hit = SRV_CACHE.get(cacheKey);
  if (!force && hit && Date.now() - hit.ts < SRV_CACHE_TTL_MS) {
    return { serviceId: hit.serviceId, apiKeyEnv: usedEnvName, reason: hit.reason, error: hit.error };
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 5000);
  timer.unref?.();
  try {
    const res = await fetch('https://api.render.com/v1/services?limit=100', {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      cache: 'no-store',
      signal: ac.signal,
    });
    if (!res.ok) {
      const out = { serviceId: '', reason: `http-${res.status}`, error: `Render API HTTP ${res.status}` };
      SRV_CACHE.set(cacheKey, { ts: Date.now(), ...out });
      return { ...out, apiKeyEnv: usedEnvName };
    }
    const list = await res.json().catch(() => []);
    const foundId = matchRenderServiceIdFromList(list, workerUrl);
    const out = foundId
      ? { serviceId: foundId, reason: 'matched', error: null }
      : { serviceId: '', reason: 'service-not-found', error: null };
    SRV_CACHE.set(cacheKey, { ts: Date.now(), ...out });
    return { ...out, apiKeyEnv: usedEnvName };
  } catch (e) {
    const out = {
      serviceId: '',
      reason: e?.name === 'AbortError' ? 'timeout' : 'fetch-error',
      error: e?.name === 'AbortError' ? 'Timed out reaching Render API' : 'Could not reach Render API',
    };
    SRV_CACHE.set(cacheKey, { ts: Date.now(), ...out });
    return { ...out, apiKeyEnv: usedEnvName };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches month-to-date real outbound bandwidth from Render's REST API (`GET /v1/metrics/bandwidth`).
 * Automatically discovers the service ID from `workerUrl` when RENDER_SERVICE_ID is not manually set.
 * Supports per-server API keys (e.g., RENDER_WORKER_2_API_KEY) falling back to RENDER_API_KEY.
 */
function extractRenderApiError(rawText, status) {
  if (rawText) {
    try {
      const parsed = JSON.parse(rawText);
      const msg = String(parsed?.message || parsed?.error || parsed?.code || '').trim();
      if (msg) return `Render API HTTP ${status}: ${msg.slice(0, 120)}`;
    } catch {
      const plain = String(rawText).trim().replace(/\s+/g, ' ');
      if (plain && !plain.startsWith('<')) return `Render API HTTP ${status}: ${plain.slice(0, 120)}`;
    }
  }
  return `Render API HTTP ${status}`;
}

function buildBandwidthQueryVariants(cleanSrv, now) {
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0));
  const dayStart = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const startIso = monthStart.toISOString();
  const endIso = now.toISOString();
  const dayStartIso = dayStart.toISOString();
  const startSec = Math.floor(monthStart.getTime() / 1000);
  const endSec = Math.floor(now.getTime() / 1000);
  const dayStartSec = Math.floor(dayStart.getTime() / 1000);
  const res = encodeURIComponent(cleanSrv);
  const base = 'https://api.render.com/v1/metrics/bandwidth';
  return [
    {
      url: `${base}?resource=${res}&startTime=${encodeURIComponent(startIso)}&endTime=${encodeURIComponent(endIso)}&resolutionSeconds=3600`,
      periodStart: startIso,
      periodLabel: 'month',
    },
    {
      url: `${base}?resource=${res}&startTime=${encodeURIComponent(startIso)}&endTime=${encodeURIComponent(endIso)}`,
      periodStart: startIso,
      periodLabel: 'month',
    },
    {
      url: `${base}?resource=${res}&startTime=${startSec}&endTime=${endSec}&resolutionSeconds=3600`,
      periodStart: startIso,
      periodLabel: 'month',
    },
    {
      url: `${base}?resource=${res}&startTime=${startSec}&endTime=${endSec}`,
      periodStart: startIso,
      periodLabel: 'month',
    },
    {
      url: `${base}?resource=${res}&startTime=${encodeURIComponent(dayStartIso)}&endTime=${encodeURIComponent(endIso)}`,
      periodStart: dayStartIso,
      periodLabel: '24h',
    },
    {
      url: `${base}?resource=${res}&startTime=${dayStartSec}&endTime=${endSec}`,
      periodStart: dayStartIso,
      periodLabel: '24h',
    },
    {
      url: `${base}?resource=${res}`,
      periodStart: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
      periodLabel: '1h',
    },
  ];
}

function sumBandwidthSeriesMib(json) {
  let mibTotal = 0;
  if (!Array.isArray(json)) return 0;
  for (const series of json) {
    if (!Array.isArray(series?.values)) continue;
    for (const pt of series.values) {
      const rawVal = Array.isArray(pt) ? pt[1] : pt?.value;
      const v = Number(rawVal);
      if (Number.isFinite(v) && v > 0) mibTotal += v;
    }
  }
  return mibTotal;
}

export async function fetchRenderBandwidth(serviceId, { force = false, apiKeyEnv = '', envSlot = 0, workerUrl = '' } = {}) {
  const { key: apiKey, envName: usedEnvName } = resolveRenderApiKey({ apiKeyEnv, envSlot });
  if (!apiKey) {
    return { available: false, connected: false, reason: 'no-api-key', apiKeyEnv: usedEnvName, bytes: null, limitBytes: RENDER_FREE_BANDWIDTH_BYTES, source: null };
  }

  let cleanSrv = String(serviceId || '').trim();
  let autoDiscovered = false;
  if (!SERVICE_ID_RE.test(cleanSrv)) {
    if (!workerUrl) {
      return { available: false, connected: true, reason: 'no-service-id', apiKeyEnv: usedEnvName, bytes: null, limitBytes: RENDER_FREE_BANDWIDTH_BYTES, source: 'render-api' };
    }
    const found = await discoverRenderServiceId(workerUrl, { force, apiKeyEnv, envSlot });
    if (!found.serviceId) {
      return {
        available: false,
        connected: !found.error,
        reason: found.reason || 'service-not-found',
        apiKeyEnv: usedEnvName,
        bytes: null,
        limitBytes: RENDER_FREE_BANDWIDTH_BYTES,
        error: found.error || null,
        source: 'render-api',
      };
    }
    cleanSrv = found.serviceId;
    autoDiscovered = true;
  }

  const cacheKey = `${cleanSrv}:${usedEnvName}`;
  const hit = BW_CACHE.get(cacheKey);
  if (hit && !force) {
    const ttl = hit.data?.available ? BW_CACHE_TTL_MS : BW_ERR_CACHE_TTL_MS;
    if (Date.now() - hit.ts < ttl) return hit.data;
  }

  const now = new Date();
  const variants = buildBandwidthQueryVariants(cleanSrv, now);

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 7000);
  timer.unref?.();
  try {
    let lastStatus = 0;
    let lastError = 'Render API error';
    for (const variant of variants) {
      const res = await fetch(variant.url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        cache: 'no-store',
        signal: ac.signal,
      });
      if (res.ok) {
        const json = await res.json().catch(() => []);
        const mibTotal = sumBandwidthSeriesMib(json);
        const data = {
          available: true,
          connected: true,
          apiKeyEnv: usedEnvName,
          serviceId: cleanSrv,
          autoDiscovered,
          bytes: Math.round(mibTotal * 1024 * 1024),
          limitBytes: RENDER_FREE_BANDWIDTH_BYTES,
          mib: Math.round(mibTotal * 100) / 100,
          periodStart: variant.periodStart,
          periodLabel: variant.periodLabel,
          checkedAt: Date.now(),
          source: 'render-api',
        };
        BW_CACHE.set(cacheKey, { ts: Date.now(), data });
        return data;
      }
      const errText = await res.text().catch(() => '');
      lastStatus = res.status;
      lastError = extractRenderApiError(errText, res.status);
      // Only fall back to alternate time/resolution query formats on HTTP 400
      if (res.status !== 400) break;
    }
    const data = {
      available: false,
      connected: false,
      reason: `http-${lastStatus}`,
      apiKeyEnv: usedEnvName,
      serviceId: cleanSrv,
      autoDiscovered,
      bytes: null,
      limitBytes: RENDER_FREE_BANDWIDTH_BYTES,
      error: lastError,
      source: 'render-api',
    };
    BW_CACHE.set(cacheKey, { ts: Date.now(), data });
    return data;
  } catch (e) {
    const data = {
      available: false,
      connected: false,
      reason: e?.name === 'AbortError' ? 'timeout' : 'fetch-error',
      apiKeyEnv: usedEnvName,
      serviceId: cleanSrv,
      autoDiscovered,
      bytes: null,
      limitBytes: RENDER_FREE_BANDWIDTH_BYTES,
      error: e?.name === 'AbortError' ? 'Timed out fetching bandwidth' : 'Could not reach Render API',
      source: 'render-api',
    };
    BW_CACHE.set(cacheKey, { ts: Date.now(), data });
    return data;
  } finally {
    clearTimeout(timer);
  }
}
