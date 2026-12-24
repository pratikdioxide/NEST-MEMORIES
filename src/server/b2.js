/* Zero-dependency multi-account Backblaze B2 S3-compatible client (AWS Signature Version 4).
   Supports unlimited Backblaze B2 accounts configured cleanly via env vars:
   - Account 1: B2_KEY_ID, B2_APPLICATION_KEY, B2_BUCKET, B2_ENDPOINT, B2_REGION, B2_CDN_URL, B2_MAX_GB, B2_LABEL
   - Account 2+: B2_2_KEY_ID, B2_2_APPLICATION_KEY, B2_2_BUCKET, B2_2_ENDPOINT, B2_2_REGION, B2_2_CDN_URL, B2_2_MAX_GB, B2_2_LABEL
     (works for B2_2_*, B2_3_*, ... B2_20_*)
   Automatically routes new uploads to the first account with free space and alerts when accounts near/hit capacity.
   Secrets stay strictly server-side; never exposed in client responses. */
import crypto from 'crypto';
import fs from 'fs';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { isSafeB2Key } from '../core/mediaPolicy.mjs';

const PLACEHOLDER_RE = /your[_-]|placeholder|example\.com|<[^>]+>/i;
const DEFAULT_MAX_GB = 10; // Backblaze B2 free tier is 10 GB
const FULL_THRESHOLD = 0.98; // Treat account as full at 98% to avoid failed uploads mid-transfer
const WARN_THRESHOLD = 0.85; // Show "connect another account" warning at 85%
const MAX_ACCOUNT_SLOTS = 20;

const g = globalThis;
const FULL_FLAGS = (g.__nestB2FullFlags = g.__nestB2FullFlags || new Map()); // accountId -> { at, reason }

function env(name) {
  const v = String(process.env[name] || '').trim();
  return v && !PLACEHOLDER_RE.test(v) ? v : '';
}

function inferRegion(endpoint) {
  const m = /s3\.([a-z0-9-]+)\.backblazeb2\.com/i.exec(String(endpoint || ''));
  return m ? m[1] : '';
}

function parseAccount(slot) {
  const prefix = slot === 1 ? 'B2_' : `B2_${slot}_`;
  const keyId = env(`${prefix}KEY_ID`);
  const applicationKey = env(`${prefix}APPLICATION_KEY`);
  const bucket = env(`${prefix}BUCKET`);
  const rawEndpoint = env(`${prefix}ENDPOINT`);
  if (!keyId || !applicationKey || !bucket) return null;
  const region = env(`${prefix}REGION`) || inferRegion(rawEndpoint) || 'us-west-004';
  const endpoint = rawEndpoint
    ? (rawEndpoint.startsWith('http') ? rawEndpoint : `https://${rawEndpoint}`).replace(/\/+$/, '')
    : `https://s3.${region}.backblazeb2.com`;
  const cdnUrl = env(`${prefix}CDN_URL`).replace(/\/+$/, '');
  const maxGbRaw = Number(env(`${prefix}MAX_GB`));
  const maxGb = Number.isFinite(maxGbRaw) && maxGbRaw > 0 ? maxGbRaw : DEFAULT_MAX_GB;
  const label = env(`${prefix}LABEL`) || `Backblaze #${slot}`;
  return {
    id: `b2_${slot}`,
    slot,
    prefix,
    label,
    keyId,
    applicationKey,
    bucket,
    endpoint,
    region,
    cdnUrl,
    maxGb,
    maxBytes: Math.round(maxGb * 1024 * 1024 * 1024),
  };
}

export function getB2Accounts() {
  const list = [];
  for (let slot = 1; slot <= MAX_ACCOUNT_SLOTS; slot += 1) {
    const acc = parseAccount(slot);
    if (acc) list.push(acc);
  }
  return list;
}

export function getB2Account(accountId = 'b2_1') {
  const accounts = getB2Accounts();
  if (!accounts.length) return null;
  const id = String(accountId || 'b2_1').trim() || 'b2_1';
  return accounts.find((a) => a.id === id) || accounts[0];
}

export function getB2Config(accountId = 'b2_1') {
  const acc = getB2Account(accountId);
  if (acc) return acc;
  const rawEndpoint = env('B2_ENDPOINT');
  const region = env('B2_REGION') || inferRegion(rawEndpoint) || 'us-west-004';
  return {
    id: 'b2_1',
    slot: 1,
    prefix: 'B2_',
    label: 'Backblaze #1',
    keyId: '',
    applicationKey: '',
    bucket: '',
    endpoint: rawEndpoint ? (rawEndpoint.startsWith('http') ? rawEndpoint : `https://${rawEndpoint}`).replace(/\/+$/, '') : `https://s3.${region}.backblazeb2.com`,
    region,
    cdnUrl: env('B2_CDN_URL').replace(/\/+$/, ''),
    maxGb: DEFAULT_MAX_GB,
    maxBytes: DEFAULT_MAX_GB * 1024 * 1024 * 1024,
  };
}

export function b2Configured() {
  return getB2Accounts().length > 0;
}

export function isValidB2AccountId(id) {
  return typeof id === 'string' && /^b2_([1-9]|1[0-9]|20)$/.test(id);
}

export function markB2AccountFull(accountId, reason = 'storage-cap-exceeded') {
  if (!accountId) return;
  FULL_FLAGS.set(accountId, { at: Date.now(), reason: String(reason).slice(0, 140) });
}

export function clearB2AccountFull(accountId) {
  if (accountId) FULL_FLAGS.delete(accountId);
}

export function isQuotaError(errOrText, status = 0) {
  const m = String(errOrText?.message || errOrText || '').toLowerCase();
  return status === 507 || /cap_exceeded|storage_cap|quota|insufficientstorage|account is out of storage|limit exceeded/.test(m);
}

/**
 * Pure selector: picks the first Backblaze B2 account with room for `incomingBytes`.
 * Returns { account, allFull, needsMoreSpace, nextSlotPrefix, summaries }.
 */
export function selectB2Account(accounts, usedByAccount = {}, incomingBytes = 0, fullFlagsMap = FULL_FLAGS) {
  const need = Math.max(0, Number(incomingBytes) || 0);
  const summaries = accounts.map((acc) => {
    const used = Math.max(0, Number(usedByAccount[acc.id]) || 0);
    const maxBytes = acc.maxBytes || DEFAULT_MAX_GB * 1024 * 1024 * 1024;
    const pct = maxBytes > 0 ? Math.min(100, Math.round((used / maxBytes) * 1000) / 10) : 0;
    const flagged = fullFlagsMap instanceof Map ? fullFlagsMap.get(acc.id) : fullFlagsMap?.[acc.id];
    const isFull = Boolean(flagged) || (maxBytes > 0 && used + need >= maxBytes * FULL_THRESHOLD);
    const isNearFull = !isFull && maxBytes > 0 && used / maxBytes >= WARN_THRESHOLD;
    return {
      id: acc.id,
      slot: acc.slot,
      label: acc.label,
      bucket: acc.bucket,
      region: acc.region,
      hasCdn: Boolean(acc.cdnUrl),
      maxGb: acc.maxGb,
      maxBytes,
      usedBytes: used,
      pct,
      isFull,
      isNearFull,
      fullReason: flagged?.reason || (isFull ? 'Storage limit reached' : null),
    };
  });

  const activeSummary = summaries.find((s) => !s.isFull) || null;
  const activeAccount = activeSummary ? accounts.find((a) => a.id === activeSummary.id) || null : null;
  const usedSlots = new Set(accounts.map((a) => a.slot));
  let nextSlot = 1;
  while (usedSlots.has(nextSlot) && nextSlot <= MAX_ACCOUNT_SLOTS) nextSlot += 1;
  const nextSlotPrefix = nextSlot === 1 ? 'B2_' : `B2_${nextSlot}_`;
  const allFull = accounts.length > 0 && !activeAccount;
  const needsMoreSpace = allFull || (Boolean(activeSummary) && activeSummary.isNearFull && summaries.filter((s) => !s.isFull).length === 1);

  return {
    account: activeAccount,
    activeId: activeAccount?.id || null,
    allFull,
    needsMoreSpace,
    nextSlot,
    nextSlotPrefix,
    summaries: summaries.map((s) => ({
      ...s,
      active: s.id === (activeAccount?.id || null),
      status: s.isFull ? 'full' : s.id === (activeAccount?.id || null) ? (s.isNearFull ? 'warning' : 'active') : 'standby',
    })),
  };
}

export function b2PublicStatus(usedByAccount = {}) {
  const accounts = getB2Accounts();
  if (!accounts.length) {
    return {
      configured: false,
      hasCdn: false,
      region: null,
      accounts: [],
      activeId: null,
      allFull: false,
      needsMoreSpace: true,
      nextSlot: 1,
      nextSlotPrefix: 'B2_',
      totalUsedBytes: 0,
      totalMaxBytes: 0,
    };
  }
  const picked = selectB2Account(accounts, usedByAccount, 0);
  const totalUsedBytes = picked.summaries.reduce((a, s) => a + s.usedBytes, 0);
  const totalMaxBytes = picked.summaries.reduce((a, s) => a + s.maxBytes, 0);
  return {
    configured: true,
    hasCdn: accounts.some((a) => Boolean(a.cdnUrl)),
    region: picked.account?.region || accounts[0].region,
    activeId: picked.activeId,
    allFull: picked.allFull,
    needsMoreSpace: picked.needsMoreSpace,
    nextSlot: picked.nextSlot,
    nextSlotPrefix: picked.nextSlotPrefix,
    totalUsedBytes,
    totalMaxBytes,
    accounts: picked.summaries,
  };
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmac(key, msg) {
  return crypto.createHmac('sha256', key).update(msg).digest();
}

function hmacHex(key, msg) {
  return crypto.createHmac('sha256', key).update(msg).digest('hex');
}

function encodeRfc3986(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeObjectPath(bucket, key) {
  const parts = key.split('/').map((seg) => encodeRfc3986(seg));
  return `/${encodeRfc3986(bucket)}/${parts.join('/')}`;
}

function amzDateNow(date = new Date()) {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function signingKey(secret, dateStamp, region, service = 's3') {
  const kDate = hmac(`AWS4${secret}`, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  return hmac(kService, 'aws4_request');
}

function buildCanonicalQuery(params) {
  return Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    // AWS signatures need byte order ("X-Amz-*" before "response-*"); localeCompare ignores case and breaks them.
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(String(v))}`)
    .join('&');
}

function assertValidKey(key) {
  if (!isSafeB2Key(key)) throw new Error('Invalid Backblaze B2 object key');
}

function resolveConfig(config, accountId) {
  if (config) return config;
  const acc = getB2Account(accountId);
  if (!acc) throw new Error('Backblaze B2 is not configured');
  return acc;
}

/**
 * Generates an AWS SigV4 presigned URL (path-style for maximum Backblaze B2 compatibility).
 */
export function presignUrl({ method = 'GET', key, expiresSec = 900, contentType = '', responseDisposition = '', responseContentType = '', config = null, accountId = 'b2_1' } = {}) {
  const c = resolveConfig(config, accountId);
  if (!c.keyId || !c.applicationKey || !c.bucket || !c.endpoint) {
    throw new Error('Backblaze B2 is not configured');
  }
  assertValidKey(key);
  const m = String(method || 'GET').toUpperCase();
  if (m !== 'GET' && m !== 'PUT' && m !== 'HEAD' && m !== 'DELETE') throw new Error('Unsupported HTTP method');
  const ttl = Math.min(86400, Math.max(60, Math.round(Number(expiresSec) || 900)));

  const parsed = new URL(c.endpoint);
  const host = parsed.host;
  const canonicalUri = encodeObjectPath(c.bucket, key);
  const { amzDate, dateStamp } = amzDateNow();
  const credentialScope = `${dateStamp}/${c.region}/s3/aws4_request`;

  const signedHeadersMap = { host };
  if (m === 'PUT' && contentType) signedHeadersMap['content-type'] = contentType;
  const sortedHeaderNames = Object.keys(signedHeadersMap).sort();
  const canonicalHeaders = sortedHeaderNames.map((h) => `${h}:${String(signedHeadersMap[h]).trim()}\n`).join('');
  const signedHeaders = sortedHeaderNames.join(';');

  const queryParams = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${c.keyId}/${credentialScope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(ttl),
    'X-Amz-SignedHeaders': signedHeaders,
  };
  if (responseDisposition) queryParams['response-content-disposition'] = responseDisposition;
  if (responseContentType) queryParams['response-content-type'] = responseContentType;

  const canonicalQuery = buildCanonicalQuery(queryParams);
  const canonicalRequest = [m, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, 'UNSIGNED-PAYLOAD'].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');
  const signature = hmacHex(signingKey(c.applicationKey, dateStamp, c.region, 's3'), stringToSign);

  return `${parsed.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export function presignPutUrl({ key, contentType = 'application/octet-stream', expiresSec = 900, config = null, accountId = 'b2_1' } = {}) {
  return presignUrl({ method: 'PUT', key, contentType, expiresSec, config, accountId });
}

export function presignGetUrl({ key, expiresSec = 3600, responseDisposition = '', responseContentType = '', config = null, accountId = 'b2_1' } = {}) {
  return presignUrl({ method: 'GET', key, expiresSec, responseDisposition, responseContentType, config, accountId });
}

/**
 * Returns the fastest low-bandwidth URL for reading an object from the right Backblaze B2 account.
 * Private Vault objects NEVER use the public CDN URL; they always receive a short-lived signed B2 URL.
 */
export function mediaReadUrl({ key, accountId = 'b2_1', isVaulted = false, wantDownload = false, filename = '', contentType = '', expiresSec = null } = {}) {
  const c = getB2Config(accountId);
  assertValidKey(key);
  if (!isVaulted && !wantDownload && c.cdnUrl) {
    const encoded = key.split('/').map((s) => encodeRfc3986(s)).join('/');
    return { url: `${c.cdnUrl}/${encoded}`, viaCdn: true, accountId: c.id };
  }
  const ttl = expiresSec || (isVaulted ? 600 : 3600);
  const disposition = wantDownload && filename
    ? `attachment; filename="nest-media"; filename*=UTF-8''${encodeRfc3986(filename)}`
    : '';
  return {
    url: presignGetUrl({
      key,
      expiresSec: ttl,
      responseDisposition: disposition,
      responseContentType: contentType || '',
      config: c,
    }),
    viaCdn: false,
    accountId: c.id,
  };
}

function signedRequestHeaders({ method, key = '', query = null, contentLength, contentType, contentMd5 = '', payloadHash = 'UNSIGNED-PAYLOAD', config = null, accountId = 'b2_1' }) {
  const c = resolveConfig(config, accountId);
  if (key) assertValidKey(key);
  const parsed = new URL(c.endpoint);
  const canonicalUri = key ? encodeObjectPath(c.bucket, key) : `/${encodeRfc3986(c.bucket)}`;
  const canonicalQuery = query ? buildCanonicalQuery(query) : '';
  const { amzDate, dateStamp } = amzDateNow();
  const credentialScope = `${dateStamp}/${c.region}/s3/aws4_request`;

  const headers = {
    host: parsed.host,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
  };
  if (contentType) headers['content-type'] = contentType;
  if (contentMd5) headers['content-md5'] = contentMd5;
  if (Number.isFinite(contentLength)) headers['content-length'] = String(contentLength);

  const sorted = Object.keys(headers).sort();
  const canonicalHeaders = sorted.map((h) => `${h}:${String(headers[h]).trim()}\n`).join('');
  const signedHeaders = sorted.join(';');
  const canonicalRequest = [method, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n');
  const signature = hmacHex(signingKey(c.applicationKey, dateStamp, c.region, 's3'), stringToSign);

  headers.authorization = `AWS4-HMAC-SHA256 Credential=${c.keyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  delete headers.host;
  const fullUrl = canonicalQuery ? `${parsed.origin}${canonicalUri}?${canonicalQuery}` : `${parsed.origin}${canonicalUri}`;
  return { url: fullUrl, headers, accountId: c.id };
}

export async function putObjectBuffer({ key, buffer, contentType = 'application/octet-stream', cacheControl = '', accountId = 'b2_1' }) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const payloadHash = sha256Hex(buf);
  const { url, headers, accountId: resolvedId } = signedRequestHeaders({
    method: 'PUT',
    key,
    contentLength: buf.length,
    contentType,
    payloadHash,
    accountId,
  });
  if (cacheControl) headers['cache-control'] = cacheControl;
  const res = await fetch(url, { method: 'PUT', headers, body: buf });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    if (isQuotaError(txt, res.status)) markB2AccountFull(resolvedId, txt || `HTTP ${res.status}`);
    throw new Error(`B2 PUT failed (${res.status}): ${txt.slice(0, 180)}`);
  }
  return { key, size: buf.length, accountId: resolvedId };
}

export async function putObjectFromFile({ key, filePath, contentType = 'application/octet-stream', cacheControl = '', accountId = 'b2_1' }) {
  const acc = getB2Account(accountId);
  if (!acc) throw new Error('Backblaze B2 is not configured');
  const stat = await fs.promises.stat(filePath);
  const putUrl = presignPutUrl({ key, contentType, expiresSec: 3600, config: acc });
  const stream = fs.createReadStream(filePath);
  const headers = {
    'Content-Type': contentType,
    'Content-Length': String(stat.size),
  };
  if (cacheControl) headers['Cache-Control'] = cacheControl;
  const res = await fetch(putUrl, {
    method: 'PUT',
    headers,
    body: Readable.toWeb(stream),
    duplex: 'half',
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    if (isQuotaError(txt, res.status)) markB2AccountFull(acc.id, txt || `HTTP ${res.status}`);
    throw new Error(`B2 file PUT failed (${res.status}): ${txt.slice(0, 180)}`);
  }
  return { key, size: stat.size, accountId: acc.id };
}

export async function headObject(key, accountId = 'b2_1') {
  if (!b2Configured()) return null;
  const { url, headers } = signedRequestHeaders({ method: 'HEAD', key, payloadHash: sha256Hex(''), accountId });
  const res = await fetch(url, { method: 'HEAD', headers });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`B2 HEAD failed (${res.status})`);
  return {
    size: Number(res.headers.get('content-length')) || 0,
    contentType: res.headers.get('content-type') || 'application/octet-stream',
    etag: res.headers.get('etag') || '',
  };
}

export async function getObjectToFile({ key, destPath, accountId = 'b2_1', onProgress = null }) {
  if (!b2Configured()) throw new Error('Backblaze B2 is not configured');
  const getUrl = presignGetUrl({ key, expiresSec: 3600, accountId });
  const res = await fetch(getUrl);
  if (res.status === 404) throw new Error('b2-object-not-found');
  if (!res.ok || !res.body) throw new Error(`B2 GET failed (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  let loaded = 0;
  const out = fs.createWriteStream(destPath);
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      loaded += chunk.length;
      if (onProgress && total > 0) onProgress(Math.min(100, Math.round((loaded / total) * 100)));
    }
  } finally {
    await new Promise((r) => out.end(r));
  }
  return { size: loaded };
}

export async function deleteObject(key, accountId = 'b2_1') {
  if (!b2Configured()) return false;
  const { url, headers } = signedRequestHeaders({ method: 'DELETE', key, payloadHash: sha256Hex(''), accountId });
  const res = await fetch(url, { method: 'DELETE', headers });
  if (res.status === 404) return true;
  if (!res.ok) throw new Error(`B2 DELETE failed (${res.status})`);
  return true;
}

const B2_PROBE_CACHE = (g.__nestB2Probe = g.__nestB2Probe || { ts: 0, value: null });
const B2_PROBE_TTL_MS = 25000;

function extractXmlTags(xml, tagName) {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
  const out = [];
  let m;
  while ((m = re.exec(String(xml || ''))) !== null) {
    const val = String(m[1] || '').trim();
    if (val) out.push(val);
  }
  return out;
}

export function corsOriginMatches(allowedOrigins = [], currentOrigin = '') {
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

/* Sends an actual HTTP OPTIONS CORS preflight request to the B2 S3 endpoint.
   This detects CORS accurately whether enabled via Backblaze Web UI ("Share everything with every origin -> Both"), B2 Native CLI, or S3 PutBucketCors. */
async function probeCorsPreflight(acc, requestOrigin = '') {
  if (!acc?.endpoint || !acc?.bucket) return { checked: false, originOk: false, hasPut: false, hasRead: false };
  const cleanOrigin = String(requestOrigin || '').trim().replace(/\/+$/, '');
  const testOrigin = /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(cleanOrigin)
    ? cleanOrigin
    : 'https://nest-cors-check.vercel.app';
  const parsed = new URL(acc.endpoint);
  const targetUrl = `${parsed.origin}${encodeObjectPath(acc.bucket, 'cors-preflight-probe')}`;

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 4500);
  timer.unref?.();
  try {
    const res = await fetch(targetUrl, {
      method: 'OPTIONS',
      headers: {
        Origin: testOrigin,
        'Access-Control-Request-Method': 'PUT',
        'Access-Control-Request-Headers': 'content-type',
      },
      signal: ac.signal,
    });
    const acao = String(res.headers.get('access-control-allow-origin') || '').trim();
    const acam = String(res.headers.get('access-control-allow-methods') || '').trim();
    const originOk = Boolean(acao) && (acao === '*' || acao.toLowerCase() === testOrigin.toLowerCase());
    const methods = acam.split(',').map((m) => m.trim().toUpperCase()).filter(Boolean);
    const hasPut = methods.includes('PUT') || methods.includes('*');
    const hasRead = methods.includes('GET') || methods.includes('HEAD') || methods.includes('*');
    return {
      checked: true,
      originOk,
      hasPut,
      hasRead,
      allowedOrigin: acao,
      methods,
      status: res.status,
    };
  } catch {
    return { checked: false, originOk: false, hasPut: false, hasRead: false };
  } finally {
    clearTimeout(timer);
  }
}

/* Reads Backblaze B2 CORS status using both live OPTIONS preflight and S3 ?cors= XML. */
export async function getBucketCors(accountId = 'b2_1', requestOrigin = '') {
  const acc = getB2Account(accountId);
  if (!acc) return { checked: false, configured: null, hasPut: false, hasRead: false, origins: [] };

  const preflightPromise = probeCorsPreflight(acc, requestOrigin);
  const xmlPromise = (async () => {
    try {
      const { url, headers } = signedRequestHeaders({
        method: 'GET',
        key: '',
        query: { cors: '' },
        payloadHash: sha256Hex(''),
        config: acc,
      });
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 4500);
      timer.unref?.();
      let res;
      try {
        res = await fetch(url, { method: 'GET', headers, signal: ac.signal });
      } finally {
        clearTimeout(timer);
      }
      if (res.status === 404) return { status: 404, checked: true, configured: false, hasPut: false, hasRead: false, origins: [] };
      if (!res.ok) return { status: res.status, checked: false, configured: null, hasPut: false, hasRead: false, origins: [] };
      const xml = await res.text().catch(() => '');
      const rules = extractXmlTags(xml, 'CORSRule');
      const allOrigins = new Set();
      let hasPut = false;
      let hasRead = false;
      for (const r of (rules.length ? rules : [xml])) {
        const methods = extractXmlTags(r, 'AllowedMethod').map((m) => m.toUpperCase());
        const origins = extractXmlTags(r, 'AllowedOrigin');
        for (const o of origins) allOrigins.add(o);
        if (methods.includes('PUT') || methods.includes('S3_PUT') || methods.includes('B2_UPLOAD_FILE')) hasPut = true;
        if (
          methods.includes('GET') || methods.includes('HEAD')
          || methods.includes('S3_GET') || methods.includes('S3_HEAD')
          || methods.includes('B2_DOWNLOAD_FILE_BY_NAME')
        ) {
          hasRead = true;
        }
      }
      const originsList = Array.from(allOrigins);
      return {
        status: res.status,
        checked: true,
        configured: originsList.length > 0 && hasPut && hasRead,
        hasPut,
        hasRead,
        origins: originsList,
      };
    } catch {
      return { status: 0, checked: false, configured: null, hasPut: false, hasRead: false, origins: [] };
    }
  })();

  const [preflight, xmlRes] = await Promise.all([preflightPromise, xmlPromise]);

  // Live OPTIONS preflight is the ground truth for browser direct PUT uploads
  if (preflight.checked && preflight.originOk && preflight.hasPut) {
    const origins = preflight.allowedOrigin === '*'
      ? ['*']
      : (xmlRes.origins?.length ? xmlRes.origins : [preflight.allowedOrigin]);
    return {
      checked: true,
      configured: true,
      hasPut: true,
      hasRead: preflight.hasRead || xmlRes.hasRead || true,
      origins,
      via: 'preflight',
      error: null,
    };
  }

  if (xmlRes.checked && xmlRes.configured) {
    return {
      checked: true,
      configured: true,
      hasPut: xmlRes.hasPut,
      hasRead: xmlRes.hasRead,
      origins: xmlRes.origins,
      via: 's3-xml',
      error: null,
    };
  }

  if (preflight.checked || xmlRes.checked) {
    return {
      checked: true,
      configured: false,
      hasPut: Boolean(preflight.hasPut || xmlRes.hasPut),
      hasRead: Boolean(preflight.hasRead || xmlRes.hasRead),
      origins: xmlRes.origins || [],
      error: xmlRes.status === 404
        ? 'No S3 CORS rule active on bucket yet'
        : preflight.checked && !preflight.originOk
          ? 'Bucket did not allow this origin in OPTIONS preflight'
          : 'Bucket CORS is missing PUT permission',
    };
  }

  return { checked: false, configured: null, hasPut: false, hasRead: false, origins: [] };
}

const B2_AUTH_URL = 'https://api.backblazeb2.com/b2api/v4/b2_authorize_account';
const CORS_RULE_NAME = 'nest-direct-media';

async function b2NativeJson(url, options) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(7000) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json.message || json.code || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

/* Sets CORS through the B2 Native API. The S3 PutBucketCors call cannot change rules created by the
   Backblaze web console, and the console presets allow downloads only (no s3_put). Needs writeBuckets. */
export async function setBucketCorsNative({ keyId, applicationKey, bucket }) {
  const auth = await b2NativeJson(B2_AUTH_URL, {
    headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${applicationKey}`).toString('base64')}` },
  });
  const apiUrl = auth.apiInfo?.storageApi?.apiUrl;
  const call = (name, body) => b2NativeJson(`${apiUrl}/b2api/v4/${name}`, {
    method: 'POST',
    headers: { Authorization: auth.authorizationToken, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const list = await call('b2_list_buckets', { accountId: auth.accountId, bucketName: bucket });
  const found = list.buckets?.find((b) => b.bucketName === bucket);
  if (!found) throw new Error(`Bucket "${bucket}" not found for this key`);

  const rule = {
    corsRuleName: CORS_RULE_NAME,
    allowedOrigins: ['*'],
    allowedHeaders: ['*'],
    allowedOperations: ['s3_put', 's3_get', 's3_head', 'b2_download_file_by_id', 'b2_download_file_by_name'],
    exposeHeaders: ['etag', 'content-range', 'content-length', 'accept-ranges'],
    maxAgeSeconds: 3600,
  };
  // Our rule goes first; any other existing rules are kept.
  const others = (found.corsRules || []).filter((r) => r.corsRuleName !== CORS_RULE_NAME);
  await call('b2_update_bucket', { accountId: auth.accountId, bucketId: found.bucketId, corsRules: [rule, ...others] });
}

/* Allows direct browser PUT uploads and GET/HEAD playback on the bucket. */
export async function applyBucketCors(accountId = 'b2_1', extraOrigin = '') {
  const acc = getB2Account(accountId);
  if (!acc) return { ok: false, id: accountId, error: 'Backblaze B2 account is not configured.' };

  const success = (extra = {}) => {
    B2_PROBE_CACHE.ts = 0;
    B2_PROBE_CACHE.value = null;
    return { ok: true, id: acc.id, bucket: acc.bucket, origins: ['*'], ...extra };
  };

  try {
    await setBucketCorsNative({ keyId: acc.keyId, applicationKey: acc.applicationKey, bucket: acc.bucket });
    return success();
  } catch (e) {
    const preflight = await probeCorsPreflight(acc, extraOrigin);
    if (preflight.checked && preflight.originOk && preflight.hasPut) return success({ alreadyEnabled: true });
    const msg = String(e?.message || e).slice(0, 160);
    const error = e?.status === 401 || e?.status === 403
      ? `Your B2 App Key cannot change bucket settings (${msg}). Run "node scripts/enable-b2-cors.mjs" once with your Master Application Key (see README). The Backblaze web CORS options do not allow uploads.`
      : `Could not update B2 CORS: ${msg}`;
    return { ok: false, id: acc.id, status: e?.status, error };
  }
}

/* Lightweight live bucket connectivity + CORS check (never writes data, uses HEAD on bucket root + OPTIONS preflight + GET ?cors). */
export async function checkB2Connection(accountId = 'b2_1', requestOrigin = '') {
  const acc = getB2Account(accountId);
  if (!acc) return { ok: false, id: accountId, error: 'Not configured', checkedAt: Date.now() };
  const started = Date.now();
  try {
    const { url, headers } = signedRequestHeaders({ method: 'HEAD', key: '', payloadHash: sha256Hex(''), config: acc });
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 5000);
    timer.unref?.();
    let res;
    try {
      res = await fetch(url, { method: 'HEAD', headers, signal: ac.signal });
    } finally {
      clearTimeout(timer);
    }
    const ms = Date.now() - started;
    const checkedAt = Date.now();
    if (res.ok) {
      const cors = await getBucketCors(acc.id, requestOrigin).catch(() => ({ checked: false }));
      return { ok: true, id: acc.id, label: acc.label, bucket: acc.bucket, ms, status: res.status, checkedAt, cors };
    }
    if (res.status === 404) {
      return { ok: false, id: acc.id, label: acc.label, bucket: acc.bucket, ms, status: 404, checkedAt, error: 'Bucket not found (check B2_BUCKET and B2_ENDPOINT).' };
    }
    if (res.status === 403) {
      return { ok: false, id: acc.id, label: acc.label, bucket: acc.bucket, ms, status: 403, checkedAt, error: 'Access denied (check B2_KEY_ID, B2_APPLICATION_KEY, and bucket permissions).' };
    }
    return { ok: false, id: acc.id, label: acc.label, bucket: acc.bucket, ms, status: res.status, checkedAt, error: `HTTP ${res.status}` };
  } catch (e) {
    const isAbort = e?.name === 'AbortError';
    return {
      ok: false,
      id: acc.id,
      label: acc.label,
      bucket: acc.bucket,
      ms: Date.now() - started,
      checkedAt: Date.now(),
      error: isAbort ? 'Timed out (check B2_ENDPOINT / B2_REGION)' : String(e?.message || e).slice(0, 140),
    };
  }
}

export async function checkAllB2Connections(requestOrigin = '') {
  const accounts = getB2Accounts();
  return Promise.all(accounts.map((a) => checkB2Connection(a.id, requestOrigin)));
}

export async function probeAllB2Connections({ force = false, origin = '' } = {}) {
  const accounts = getB2Accounts();
  if (!accounts.length) return [];
  if (!force && B2_PROBE_CACHE.value && Date.now() - B2_PROBE_CACHE.ts < B2_PROBE_TTL_MS) {
    return B2_PROBE_CACHE.value;
  }
  const checks = await checkAllB2Connections(origin);
  B2_PROBE_CACHE.ts = Date.now();
  B2_PROBE_CACHE.value = checks;
  return checks;
}

export { pipeline };
