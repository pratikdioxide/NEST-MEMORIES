/* Pure session lifecycle rules: 1-hour automatic logout, admin permanent override, and max-10 DB retention. */

export const SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour
export const MAX_LOGIN_RECORDS = 10;          // never keep more than 10 login records in the database
export const COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year transport cookie; DB enforces 1h vs permanent

export function computeExpiresAt(loggedInAtMs, isPermanent = false) {
  if (isPermanent) return null;
  const base = Number(loggedInAtMs);
  return Number.isFinite(base) ? base + SESSION_TTL_MS : Date.now() + SESSION_TTL_MS;
}

const toMs = (v) => {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
};

/* Determines whether a login session record is currently active, permanent, expired (after 1h), or logged out. */
export function evaluateSession(record, nowMs = Date.now()) {
  if (!record) return { active: false, status: 'missing', reason: 'missing', remainingMs: 0 };
  const loggedOutMs = toMs(record.loggedOutAt ?? record.logged_out_at);
  if (loggedOutMs != null) {
    const reason = record.logoutReason || record.logout_reason || 'user';
    return {
      active: false,
      status: reason === 'expired' ? 'expired' : 'logged_out',
      reason,
      remainingMs: 0,
    };
  }
  const permanent = Boolean(record.isPermanent ?? record.is_permanent);
  if (permanent) {
    return { active: true, status: 'permanent', reason: '', remainingMs: Infinity };
  }
  const loggedInMs = toMs(record.loggedInAt ?? record.logged_in_at) ?? nowMs;
  const expiresMs = toMs(record.expiresAt ?? record.expires_at) ?? (loggedInMs + SESSION_TTL_MS);
  if (nowMs >= expiresMs) {
    return { active: false, status: 'expired', reason: 'expired', remainingMs: 0 };
  }
  return {
    active: true,
    status: 'active',
    reason: '',
    remainingMs: Math.max(0, expiresMs - nowMs),
  };
}

/* Chooses which record IDs to prune so the DB NEVER stores more than `limit` (10) rows.
   Evicts oldest non-permanent / logged-out records first so permanent active sessions stay protected. */
export function selectIdsToPrune(records, limit = MAX_LOGIN_RECORDS) {
  const list = Array.isArray(records) ? records : [];
  if (list.length <= limit) return [];
  const excess = list.length - limit;
  const ranked = [...list].sort((a, b) => {
    const aPermActive = Boolean((a.isPermanent ?? a.is_permanent) && !(a.loggedOutAt ?? a.logged_out_at));
    const bPermActive = Boolean((b.isPermanent ?? b.is_permanent) && !(b.loggedOutAt ?? b.logged_out_at));
    if (aPermActive !== bPermActive) return aPermActive ? 1 : -1; // evict non-permanent / logged-out first
    const aTime = toMs(a.loggedInAt ?? a.logged_in_at) ?? 0;
    const bTime = toMs(b.loggedInAt ?? b.logged_in_at) ?? 0;
    if (aTime !== bTime) return aTime - bTime; // oldest first
    return String(a.id).localeCompare(String(b.id));
  });
  return ranked.slice(0, excess).map((r) => r.id);
}

/* Formats remaining auto-logout time cleanly (e.g. "58m 12s", "4m 05s", "32s"). */
export function formatRemaining(ms) {
  if (!Number.isFinite(ms)) return 'Permanent';
  if (ms <= 0) return 'Expired';
  const totalSec = Math.ceil(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remM = mins % 60;
    return remM > 0 ? `${hrs}h ${remM}m` : `${hrs}h`;
  }
  if (mins > 0) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
}

/* Formats an ISO timestamp into readable local date + time strings. */
export function formatLoginDateTime(iso, locale = undefined) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: '', time: '', full: '' };
  const date = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric' }).format(d);
  const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(d);
  return { date, time, full: `${date} · ${time}` };
}

/* Filters sessions and computes scoped count: admin sees all accounts; non-admin (e.g. Ashish) strictly sees only their own sessions and count. */
export function scopeSessionsForUser(records, viewerUserId, isAdmin = false) {
  const list = Array.isArray(records) ? records : [];
  const visible = isAdmin
    ? list
    : list.filter((r) => (r.userId ?? r.user_id) === viewerUserId);
  return {
    sessions: visible,
    totalCount: visible.length,
  };
}

/* Permission rule: admin (Pratik) can log out or toggle permanent on all users and self; member (Ashish) can only do so on their own sessions. */
export function canManageSession(actorUserId, isAdmin, targetUserId) {
  if (!actorUserId || !targetUserId) return false;
  return Boolean(isAdmin) || actorUserId === targetUserId;
}

const normFamily = (s) => String(s || '').trim().toLowerCase().replace(/\s+\d[\d._-]*.*$/, '').replace(/\s+/g, ' ');

/* Builds a stable device fingerprint (ignoring minor browser/OS patch version bumps) to detect genuinely new unrecognized devices. */
export function buildDeviceFingerprint(dev = {}) {
  const type = String(dev.deviceType || dev.device_type || 'desktop').trim().toLowerCase();
  const os = normFamily(dev.os || '');
  const browser = normFamily(dev.browser || '');
  const model = String(dev.deviceModel || dev.device_model || '').trim().toLowerCase();
  return [type, os, browser, model].join('|');
}

/* Returns true only when the user already has prior login history AND this device fingerprint has never been seen for that user. */
export function isUnrecognizedDevice(fingerprint, priorFingerprints = []) {
  const fp = String(fingerprint || '').trim();
  const priors = (Array.isArray(priorFingerprints) ? priorFingerprints : [])
    .map((p) => String(p || '').trim())
    .filter(Boolean);
  if (!fp || priors.length === 0) return false;
  return !priors.includes(fp);
}

/* Decides whether a new-device sign-in alert should pop up on `viewerSession`:
   - NEVER on the newly signed-in session itself (`alertRow.id === viewerSession.id`)
   - NEVER on the same device (`deviceFingerprint` match)
   - ONLY on previously logged-in devices (`alertLoggedInMs > viewerLoggedInMs`), never older alerts on a newly logged-in device. */
export function shouldShowDeviceAlert(alertRow, viewerSession) {
  if (!alertRow || !viewerSession) return false;
  const alertId = String(alertRow.id || '').trim();
  const viewerId = String(viewerSession.id || '').trim();
  if (!alertId || !viewerId || alertId === viewerId) return false;

  const alertFp = String(alertRow.deviceFingerprint ?? alertRow.device_fingerprint ?? '').trim();
  const viewerFp = String(viewerSession.deviceFingerprint ?? viewerSession.device_fingerprint ?? '').trim();
  if (alertFp && viewerFp && alertFp === viewerFp) return false;

  const alertMs = toMs(alertRow.loggedInAt ?? alertRow.logged_in_at);
  const viewerMs = toMs(viewerSession.loggedInAt ?? viewerSession.logged_in_at);
  if (alertMs == null || viewerMs == null) return false;
  return alertMs > viewerMs;
}

/* Validates a numeric Vault PIN (4 to 8 digits). */
export function validateVaultPin(pin) {
  if (typeof pin !== 'string') return { ok: false, error: 'Enter a 4 to 8 digit PIN.' };
  const clean = pin.trim();
  if (!/^\d{4,8}$/.test(clean)) return { ok: false, error: 'PIN must be 4 to 8 digits.' };
  return { ok: true, pin: clean };
}

/* Authoritative access rule for vaulted photos: only the vault_owner with an unlocked vault session may view/fetch a vaulted item. */
export function canAccessVaultPhoto(photo, viewerUserId, vaultUnlocked = false) {
  if (!photo) return false;
  const vaultOwner = photo.vault_owner ?? photo.vaultOwner ?? null;
  if (!vaultOwner) return true; // not vaulted -> normal library access applies
  return Boolean(viewerUserId && vaultUnlocked && vaultOwner === viewerUserId);
}


