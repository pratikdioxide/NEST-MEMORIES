/* Server-side device login session store (Postgres / PGlite).
   Enforces:
   - Accurate device, OS, browser, IP, and timestamp recording on every login
   - Strictly at most 10 login records stored in the database (oldest non-permanent / logged-out pruned first)
   - Automatic 1-hour expiry unless an admin explicitly marks the device session as permanent
   - Immediate revocation when logged out by user or remotely by admin/owner */
import { randomBytes } from 'crypto';
import { COOKIE, readSessionPayload, sessionCookieOptions } from '../core/auth';
import { USERS } from '../core/users';
import { detectDevice } from '../core/deviceDetect.mjs';
import {
  MAX_LOGIN_RECORDS,
  SESSION_TTL_MS,
  buildDeviceFingerprint,
  evaluateSession,
  isUnrecognizedDevice,
  selectIdsToPrune,
  shouldShowDeviceAlert,
} from '../core/sessionRules.mjs';
import { dbConfigured, query, tx } from './db';

const g = globalThis;
const TOUCH_GAP_MS = 60 * 1000;
const LAST_TOUCH = (g.__nestSessionTouch = g.__nestSessionTouch || new Map());
// Short-lived auth cache: video streaming sends many requests; checking the DB on each one can time out and wrongly sign you out.
const AUTH_CACHE = (g.__nestAuthCache = g.__nestAuthCache || new Map());
const AUTH_FRESH_MS = 20 * 1000; // reuse a verified session for 20s without touching the DB
const AUTH_STALE_MS = 10 * 60 * 1000; // if the DB is briefly down, trust a session verified within the last 10 min

const toIso = (v) => (v ? new Date(v).toISOString() : null);

function formatRow(row, currentSid = null, nowMs = Date.now()) {
  const ev = evaluateSession(row, nowMs);
  return {
    id: row.id,
    userId: row.user_id,
    deviceName: row.device_name || 'Web Browser',
    deviceType: row.device_type || 'desktop',
    browser: row.browser || '',
    os: row.os || '',
    deviceModel: row.device_model || '',
    ipAddress: row.ip_address || '',
    deviceFingerprint: row.device_fingerprint || '',
    isNewDevice: Boolean(row.is_new_device),
    alertDismissedAt: toIso(row.alert_dismissed_at),
    loggedInAt: toIso(row.logged_in_at),
    lastActiveAt: toIso(row.last_active_at),
    expiresAt: row.is_permanent ? null : toIso(row.expires_at),
    isPermanent: Boolean(row.is_permanent),
    loggedOutAt: toIso(row.logged_out_at),
    logoutReason: row.logout_reason || (ev.status === 'expired' ? 'expired' : ''),
    status: ev.status,
    active: ev.active,
    remainingMs: Number.isFinite(ev.remainingMs) ? ev.remainingMs : null,
    isCurrent: Boolean(currentSid && row.id === currentSid),
  };
}

/* Marks any non-permanent sessions past their 1-hour expires_at as automatically logged out. */
export async function sweepExpiredSessions() {
  if (!dbConfigured()) return;
  try {
    await query(
      `update login_sessions
       set logged_out_at = coalesce(expires_at, now()),
           logout_reason = 'expired'
       where logged_out_at is null
         and is_permanent = false
         and expires_at is not null
         and expires_at <= now()`,
    );
  } catch (e) {
    // Non-fatal; evaluateSession also enforces expiry dynamically.
  }
}

/* Records a new login session in DB, checks if the device fingerprint is unrecognized for this user, and prunes strictly to at most 10 records total. */
export async function recordLoginSession({ userId, req, clientHints }) {
  const id = 's-' + randomBytes(12).toString('base64url');
  const dev = detectDevice({ headers: req?.headers, clientHints });
  const fingerprint = buildDeviceFingerprint(dev);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_MS);

  const created = await tx(async (c) => {
    const prior = await c.query(
      'select device_fingerprint, device_type, os, browser, device_model from login_sessions where user_id = $1',
      [userId],
    );
    const priorFps = prior.rows.map((r) => r.device_fingerprint || buildDeviceFingerprint(r));
    const isNew = isUnrecognizedDevice(fingerprint, priorFps);

    const ins = await c.query(
      `insert into login_sessions
        (id, user_id, device_name, device_type, browser, os, device_model, ip_address, user_agent, device_fingerprint, is_new_device, logged_in_at, last_active_at, expires_at, is_permanent)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, $13, false)
       returning *`,
      [
        id,
        userId,
        dev.deviceName,
        dev.deviceType,
        dev.browser,
        dev.os,
        dev.deviceModel,
        dev.ipAddress,
        dev.userAgent,
        fingerprint,
        isNew,
        now.toISOString(),
        expires.toISOString(),
      ],
    );

    // Strictly enforce at most MAX_LOGIN_RECORDS (10) rows in DB.
    const all = await c.query(
      'select id, logged_in_at, is_permanent, logged_out_at from login_sessions order by logged_in_at desc, id desc',
    );
    const pruneIds = selectIdsToPrune(all.rows, MAX_LOGIN_RECORDS);
    if (pruneIds.length > 0) {
      await c.query('delete from login_sessions where id = any($1)', [pruneIds]);
    }
    return ins.rows[0];
  });

  return { sid: id, session: formatRow(created, id, now.getTime()) };
}

/* Authoritative server-side session verification (Node runtime): validates v2 HMAC cookie AND active DB session row (1h expiry, permanent override, logout). Legacy pre-feature cookies are strictly rejected. */
export async function verifyServerSession(token) {
  const payload = await readSessionPayload(token);
  if (!payload || !payload.sid) return null;

  const now = Date.now();

  const cached = AUTH_CACHE.get(payload.sid);
  if (cached && cached.userId === payload.userId && now - cached.ts < AUTH_FRESH_MS && cached.expMs > now) return cached.result;

  try {
    const { rows } = await query('select * from login_sessions where id = $1 and user_id = $2', [payload.sid, payload.userId]);
    const row = rows[0];
    if (!row) { AUTH_CACHE.delete(payload.sid); return null; }

    const ev = evaluateSession(row, now);
    if (!ev.active) {
      AUTH_CACHE.delete(payload.sid);
      if (ev.status === 'expired' && !row.logged_out_at) {
        await query(
          `update login_sessions set logged_out_at = coalesce(expires_at, now()), logout_reason = 'expired'
           where id = $1 and logged_out_at is null`,
          [row.id],
        ).catch(() => {});
      }
      return null;
    }

    // Throttled activity heartbeat (at most once per 60s per session).
    const prevTouch = LAST_TOUCH.get(row.id) || 0;
    if (now - prevTouch >= TOUCH_GAP_MS) {
      LAST_TOUCH.set(row.id, now);
      if (LAST_TOUCH.size > 200) LAST_TOUCH.delete(LAST_TOUCH.keys().next().value);
      query('update login_sessions set last_active_at = now() where id = $1 and logged_out_at is null', [row.id]).catch(() => {});
    }

    const result = {
      userId: payload.userId,
      sid: payload.sid,
      session: formatRow(row, payload.sid, now),
    };
    const expMs = row.is_permanent || !row.expires_at ? Infinity : new Date(row.expires_at).getTime();
    AUTH_CACHE.set(payload.sid, { userId: payload.userId, ts: now, expMs, result });
    if (AUTH_CACHE.size > 200) AUTH_CACHE.delete(AUTH_CACHE.keys().next().value);
    return result;
  } catch (e) {
    console.error('verifyServerSession failed:', e.message);
    // A database hiccup is not a logout: keep a recently verified session alive instead of clearing the cookie.
    if (cached && cached.userId === payload.userId && now - cached.ts < AUTH_STALE_MS && cached.expMs > now) return cached.result;
    return null;
  }
}

/* Helper for API routes: returns authenticated userId (or null). */
export async function requireApiUser(req) {
  const res = await verifyServerSession(req.cookies.get(COOKIE)?.value);
  return res ? res.userId : null;
}

/* Helper for API routes: builds a 401 JSON response that also clears a stale/expired session cookie. */
export function unauthorizedResponse(req, message = 'Not signed in.') {
  const res = new Response(JSON.stringify({ error: message, expired: true }), {
    status: 401,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
  const opts = sessionCookieOptions(req, 0);
  const parts = [`${COOKIE}=`, `Path=${opts.path}`, 'Max-Age=0', 'HttpOnly'];
  if (opts.sameSite === 'none') parts.push('SameSite=None');
  else parts.push('SameSite=Lax');
  if (opts.secure) parts.push('Secure');
  if (opts.partitioned) parts.push('Partitioned');
  res.headers.set('set-cookie', parts.join('; '));
  return res;
}

export async function listSessions(me, currentSid) {
  await sweepExpiredSessions();
  const admin = USERS[me]?.role === 'admin';
  const [listRes, countRes] = await Promise.all([
    admin
      ? query('select * from login_sessions order by logged_in_at desc, id desc limit $1', [MAX_LOGIN_RECORDS])
      : query('select * from login_sessions where user_id = $1 order by logged_in_at desc, id desc limit $2', [me, MAX_LOGIN_RECORDS]),
    admin
      ? query('select count(*)::int as n from login_sessions')
      : query('select count(*)::int as n from login_sessions where user_id = $1', [me]),
  ]);
  const now = Date.now();
  const sessions = listRes.rows.map((r) => formatRow(r, currentSid, now));
  const currentSession = sessions.find((s) => s.isCurrent) || null;
  return {
    currentSid,
    isAdmin: admin,
    sessions,
    currentSession,
    totalInDb: Number(countRes.rows[0]?.n || 0),
    maxRecords: MAX_LOGIN_RECORDS,
    ttlMs: SESSION_TTL_MS,
    serverNow: now,
  };
}

export async function setSessionPermanent(me, id, permanent) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  if (typeof id !== 'string' || !id.trim()) return { error: 'Invalid session id.', status: 400 };
  await sweepExpiredSessions();

  const admin = USERS[me]?.role === 'admin';
  const want = Boolean(permanent);
  const newExpires = want ? null : new Date(Date.now() + SESSION_TTL_MS).toISOString();
  const { rows } = admin
    ? await query(
      `update login_sessions
       set is_permanent = $2,
           expires_at = $3
       where id = $1 and logged_out_at is null
       returning *`,
      [id.trim(), want, newExpires],
    )
    : await query(
      `update login_sessions
       set is_permanent = $2,
           expires_at = $3
       where id = $1 and user_id = $4 and logged_out_at is null
       returning *`,
      [id.trim(), want, newExpires, me],
    );
  if (!rows.length) {
    return {
      error: admin ? 'That device session is no longer active.' : 'You can only change permanent access for your own active devices.',
      status: admin ? 404 : 403,
    };
  }
  return { ok: true, session: formatRow(rows[0], null, Date.now()) };
}

export async function revokeSession(me, id, currentSid) {
  if (typeof id !== 'string' || !id.trim()) return { error: 'Invalid session id.', status: 400 };
  const admin = USERS[me]?.role === 'admin';
  const reason = id === currentSid ? 'user' : 'remote';
  const { rows } = admin
    ? await query(
      `update login_sessions set logged_out_at = now(), logout_reason = $2
       where id = $1 and logged_out_at is null returning *`,
      [id.trim(), reason],
    )
    : await query(
      `update login_sessions set logged_out_at = now(), logout_reason = $3
       where id = $1 and user_id = $2 and logged_out_at is null returning *`,
      [id.trim(), me, reason],
    );
  AUTH_CACHE.delete(id.trim());
  if (!rows.length) return { error: 'Session not found or already logged out.', status: 404 };
  return { ok: true, session: formatRow(rows[0], currentSid, Date.now()), wasCurrent: id === currentSid };
}

export async function revokeOtherSessions(me, currentSid, targetUser = null) {
  const admin = USERS[me]?.role === 'admin';
  const scopeUser = admin && targetUser && USERS[targetUser] ? targetUser : (admin && targetUser === 'all' ? null : me);
  const res = scopeUser
    ? await query(
      `update login_sessions set logged_out_at = now(), logout_reason = 'remote'
       where user_id = $1 and id <> coalesce($2, '') and logged_out_at is null returning id`,
      [scopeUser, currentSid],
    )
    : await query(
      `update login_sessions set logged_out_at = now(), logout_reason = 'remote'
       where id <> coalesce($1, '') and logged_out_at is null returning id`,
      [currentSid],
    );
  AUTH_CACHE.clear();
  return { ok: true, count: res.rows.length };
}

export async function logoutTokenSession(token) {
  const payload = await readSessionPayload(token);
  if (!payload?.sid) return;
  AUTH_CACHE.delete(payload.sid);
  try {
    await query(
      `update login_sessions set logged_out_at = now(), logout_reason = 'user'
       where id = $1 and user_id = $2 and logged_out_at is null`,
      [payload.sid, payload.userId],
    );
  } catch (e) {
    // Ignore DB errors during logout so cookie clearing always succeeds.
  }
}

/* Lists undismissed brand-new unrecognized device sign-ins from the last 24 hours.
   Scoped strictly: admin (Pratik) sees all accounts; member (Ashish) sees only their own account.
   Only returns alerts to OTHER previously logged-in devices — never to the newly logged-in device or same device. */
export async function listNewDeviceAlerts(me, currentSid, currentSession = null) {
  if (!USERS[me] || !currentSid) return [];
  const admin = USERS[me]?.role === 'admin';
  try {
    let viewer = currentSession;
    if (!viewer) {
      const cur = await query('select * from login_sessions where id = $1 and user_id = $2', [currentSid, me]);
      viewer = cur.rows[0] ? formatRow(cur.rows[0], currentSid, Date.now()) : null;
    }
    if (!viewer) return [];

    const res = admin
      ? await query(
        `select * from login_sessions
         where is_new_device = true
           and alert_dismissed_at is null
           and id <> $1
           and logged_in_at >= now() - interval '24 hours'
         order by logged_in_at desc
         limit 10`,
        [currentSid],
      )
      : await query(
        `select * from login_sessions
         where user_id = $1
           and is_new_device = true
           and alert_dismissed_at is null
           and id <> $2
           and logged_in_at >= now() - interval '24 hours'
         order by logged_in_at desc
         limit 10`,
        [me, currentSid],
      );
    const now = Date.now();
    return res.rows
      .map((r) => formatRow(r, currentSid, now))
      .filter((row) => shouldShowDeviceAlert(row, viewer))
      .slice(0, 5);
  } catch (e) {
    return [];
  }
}

/* Persists alert dismissal in DB. Strictly enforces admin or ownership scoping. */
export async function dismissDeviceAlert(me, id) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  if (typeof id !== 'string' || !id.trim()) return { error: 'Invalid session id.', status: 400 };
  const admin = USERS[me]?.role === 'admin';
  const { rows } = admin
    ? await query(
      `update login_sessions set alert_dismissed_at = now()
       where id = $1 and alert_dismissed_at is null returning id`,
      [id.trim()],
    )
    : await query(
      `update login_sessions set alert_dismissed_at = now()
       where id = $1 and user_id = $2 and alert_dismissed_at is null returning id`,
      [id.trim(), me],
    );
  if (!rows.length) return { error: 'Alert not found or already dismissed.', status: 404 };
  return { ok: true, id: rows[0].id };
}
