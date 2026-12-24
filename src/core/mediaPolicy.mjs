/* Pure shared policy for Nest's low-bandwidth split architecture (Vercel + Render + Backblaze B2 + Dual Neon + Telegram).
   Keep browser-safe: zero Node-only imports so both client and server modules can share exact rules. */

export const DEFAULT_SERVER_MEDIA_MAX_MB = 500;
export const SERVER_MEDIA_MAX_BYTES = DEFAULT_SERVER_MEDIA_MAX_MB * 1024 * 1024; // 500 MB
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB (matches Telegram's per-file limit)

/**
 * Only files STRICTLY larger than the server limit (> 500 MB) are processed in the browser.
 * Everything <= 500 MB has its preview image and video hover sprites built on Render.
 */
export function shouldGenerateInBrowser(sizeBytes, maxBytes = SERVER_MEDIA_MAX_BYTES) {
  const size = Number(sizeBytes);
  const limit = Number(maxBytes) > 0 ? Number(maxBytes) : SERVER_MEDIA_MAX_BYTES;
  if (!Number.isFinite(size) || size <= 0) return false;
  return size > limit;
}

export function getAppRole(envValue) {
  const raw = String(envValue ?? '').trim().toLowerCase();
  if (raw === 'web' || raw === 'worker' || raw === 'all') return raw;
  return 'all';
}

export function shouldRunWorkers(envValue) {
  return getAppRole(envValue) !== 'web';
}

export function webMediaFlags(row, appRole) {
  const webTgOff = !shouldRunWorkers(appRole);
  const b2 = Boolean(row?.b2_key);
  const b2Th = Boolean(row?.b2_thumb_key);
  const th = Boolean(row?.thumb_msg_id || b2Th);
  const tgOnly = webTgOff && !b2;
  return { th, b2, b2Th, tgOnly };
}

const SAFE_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9/_\-.]{0,299}$/;

export function isSafeB2Key(key) {
  if (typeof key !== 'string' || !key) return false;
  if (key.startsWith('/') || key.includes('..') || key.includes('\\') || key.includes('//')) return false;
  return SAFE_KEY_RE.test(key);
}

export function sanitizeFilePart(name, fallback = 'file') {
  const clean = String(name || fallback)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^[._-]+/, '')
    .slice(-80);
  return clean || fallback;
}

export function buildSafeB2Key({ scope = 'media', owner = 'u', id = '', name = 'file', ext = '' } = {}) {
  const cleanScope = scope === 'thumbs' || scope === 'sprites' || scope === 'vault' ? scope : 'media';
  const cleanOwner = sanitizeFilePart(owner, 'u').slice(0, 24);
  const cleanId = sanitizeFilePart(id, `${Date.now().toString(36)}`).slice(0, 60);
  const rawName = sanitizeFilePart(name, 'file');
  const suffix = ext ? `.${String(ext).replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 8)}` : '';
  const key = `${cleanScope}/${cleanOwner}/${cleanId}/${rawName}${suffix && !rawName.toLowerCase().endsWith(suffix) ? suffix : ''}`;
  if (!isSafeB2Key(key)) throw new Error('Generated invalid storage key');
  return key;
}

const ALLOWED_MIME_PREFIXES = ['image/', 'video/'];
const ALLOWED_EXACT_MIMES = new Set(['application/octet-stream']);

export function isAllowedUploadMime(mime) {
  const m = String(mime || '').trim().toLowerCase().split(';')[0];
  if (!m) return false;
  if (ALLOWED_EXACT_MIMES.has(m)) return true;
  return ALLOWED_MIME_PREFIXES.some((p) => m.startsWith(p));
}

export function safeUploadMime(mime, kind = 'image') {
  const m = String(mime || '').trim().toLowerCase().split(';')[0];
  if (isAllowedUploadMime(m) && m !== 'application/octet-stream') return m;
  return kind === 'video' ? 'video/mp4' : 'image/jpeg';
}
