import test from 'node:test';
import assert from 'node:assert/strict';
import { detectDevice, extractIp, sanitizeClientDevice } from '../src/core/deviceDetect.mjs';
import {
  SESSION_TTL_MS,
  MAX_LOGIN_RECORDS,
  computeExpiresAt,
  evaluateSession,
  selectIdsToPrune,
  formatRemaining,
  formatLoginDateTime,
  scopeSessionsForUser,
  canManageSession,
} from '../src/core/sessionRules.mjs';

test('detects iPhone Safari with iOS version and mobile type', () => {
  const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
  const d = detectDevice({ userAgent: ua });
  assert.equal(d.deviceType, 'mobile');
  assert.equal(d.deviceModel, 'iPhone');
  assert.equal(d.os, 'iOS 18.1');
  assert.equal(d.browser, 'Safari 18.1');
  assert.equal(d.deviceName, 'iPhone · Safari');
});

test('detects iPadOS desktop-mode Safari using touchPoints', () => {
  const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
  const d = detectDevice({ userAgent: ua, clientHints: { touchPoints: 5 } });
  assert.equal(d.deviceType, 'tablet');
  assert.equal(d.deviceModel, 'iPad');
  assert.equal(d.os, 'iPadOS');
  assert.equal(d.deviceName, 'iPad · Safari');
});

test('detects Windows 11 vs Windows 10 via UA-CH platformVersion', () => {
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
  const win11 = detectDevice({ userAgent: ua, clientHints: { platform: 'Windows', platformVersion: '15.0.0' } });
  assert.equal(win11.os, 'Windows 11');
  assert.equal(win11.browser, 'Edge 131');
  assert.equal(win11.deviceType, 'desktop');
  assert.equal(win11.deviceName, 'Windows 11 PC · Edge');

  const win10 = detectDevice({ userAgent: ua, clientHints: { platform: 'Windows', platformVersion: '10.0.0' } });
  assert.equal(win10.os, 'Windows 10');
});

test('maps Samsung Galaxy model codes and Android Pixel models accurately', () => {
  const s23 = detectDevice({
    userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
  });
  assert.equal(s23.deviceType, 'mobile');
  assert.equal(s23.deviceModel, 'Samsung Galaxy S23 Ultra');
  assert.equal(s23.os, 'Android 14');
  assert.equal(s23.browser, 'Chrome 130');

  const pixel = detectDevice({
    userAgent: 'Mozilla/5.0 (Linux; Android 15; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    clientHints: { model: 'Pixel 9 Pro', platform: 'Android', platformVersion: '15.0', mobile: true },
  });
  assert.equal(pixel.deviceModel, 'Pixel 9 Pro');
  assert.equal(pixel.os, 'Android 15');
  assert.equal(pixel.deviceName, 'Pixel 9 Pro · Chrome');
});

test('sanitizes untrusted client device hints and extracts IP cleanly', () => {
  const clean = sanitizeClientDevice({
    model: '<script>alert(1)</script>Pixel\u0000',
    touchPoints: 999,
    screenWidth: -50,
  });
  assert.equal(clean.model.includes('<'), false);
  assert.equal(clean.touchPoints, 20);
  assert.equal(clean.screenWidth, 0);

  assert.equal(extractIp({ 'x-forwarded-for': '203.0.113.42, 10.0.0.1' }), '203.0.113.42');
  assert.equal(extractIp({ 'x-forwarded-for': '::1' }), 'Local');
});

test('standard session expires automatically after exactly 1 hour', () => {
  const t0 = Date.UTC(2026, 11, 8, 12, 0, 0);
  const exp = computeExpiresAt(t0, false);
  assert.equal(exp, t0 + SESSION_TTL_MS);

  const before = evaluateSession({ loggedInAt: t0, expiresAt: exp, isPermanent: false, loggedOutAt: null }, t0 + SESSION_TTL_MS - 1000);
  assert.equal(before.active, true);
  assert.equal(before.status, 'active');
  assert.equal(before.remainingMs, 1000);

  const atLimit = evaluateSession({ loggedInAt: t0, expiresAt: exp, isPermanent: false, loggedOutAt: null }, t0 + SESSION_TTL_MS);
  assert.equal(atLimit.active, false);
  assert.equal(atLimit.status, 'expired');
});

test('permanent session stays active beyond 1 hour until logged out by user', () => {
  const t0 = Date.UTC(2026, 11, 8, 12, 0, 0);
  assert.equal(computeExpiresAt(t0, true), null);

  const later = t0 + 1000 * 60 * 60 * 24 * 45; // 45 days later
  const activePerm = evaluateSession({ loggedInAt: t0, expiresAt: null, isPermanent: true, loggedOutAt: null }, later);
  assert.equal(activePerm.active, true);
  assert.equal(activePerm.status, 'permanent');
  assert.equal(activePerm.remainingMs, Infinity);

  const afterLogout = evaluateSession({ loggedInAt: t0, expiresAt: null, isPermanent: true, loggedOutAt: later, logoutReason: 'user' }, later + 1000);
  assert.equal(afterLogout.active, false);
  assert.equal(afterLogout.status, 'logged_out');
  assert.equal(afterLogout.reason, 'user');
});

test('DB retention prunes strictly to latest 10 while protecting active permanent sessions', () => {
  assert.equal(MAX_LOGIN_RECORDS, 10);
  const base = Date.UTC(2026, 11, 8, 10, 0, 0);
  const rows = [];
  // Row 0 is an older permanent active session
  rows.push({ id: 'perm-1', loggedInAt: base, isPermanent: true, loggedOutAt: null });
  // Rows 1..12 are 12 newer temporary logins (total = 13 rows)
  for (let i = 1; i <= 12; i += 1) {
    rows.push({ id: `temp-${i}`, loggedInAt: base + i * 60000, isPermanent: false, loggedOutAt: null });
  }
  const toDelete = selectIdsToPrune(rows, 10);
  assert.equal(toDelete.length, 3);
  assert.deepEqual(toDelete, ['temp-1', 'temp-2', 'temp-3']);
  assert.equal(toDelete.includes('perm-1'), false);
});

test('remaining time and date/time formatters produce clean output', () => {
  assert.equal(formatRemaining(Infinity), 'Permanent');
  assert.equal(formatRemaining(0), 'Expired');
  assert.equal(formatRemaining(5 * 60 * 1000 + 7000), '5m 07s');
  assert.equal(formatRemaining(42000), '42s');
  const dt = formatLoginDateTime('2026-12-08T17:04:12Z', 'en-US');
  assert.ok(dt.date.length > 0 && dt.time.length > 0 && dt.full.includes('·'));
});

test('Ashish only sees Ashish sessions and count while Pratik (admin) sees all', () => {
  const all = [
    { id: 's1', userId: 'pratik' },
    { id: 's2', userId: 'pratik' },
    { id: 's3', userId: 'ashish' },
    { id: 's4', userId: 'pratik' },
  ];
  const ashishView = scopeSessionsForUser(all, 'ashish', false);
  assert.equal(ashishView.totalCount, 1);
  assert.deepEqual(ashishView.sessions.map((s) => s.id), ['s3']);

  const pratikView = scopeSessionsForUser(all, 'pratik', true);
  assert.equal(pratikView.totalCount, 4);
  assert.deepEqual(pratikView.sessions.map((s) => s.id), ['s1', 's2', 's3', 's4']);
});

test('Pratik (admin) can manage all users and self; Ashish can only manage own sessions', () => {
  assert.equal(canManageSession('pratik', true, 'pratik'), true);
  assert.equal(canManageSession('pratik', true, 'ashish'), true);
  assert.equal(canManageSession('ashish', false, 'ashish'), true);
  assert.equal(canManageSession('ashish', false, 'pratik'), false);
});
