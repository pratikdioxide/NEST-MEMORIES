import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSafeB2Key,
  getAppRole,
  isAllowedUploadMime,
  isSafeB2Key,
  safeUploadMime,
  SERVER_MEDIA_MAX_BYTES,
  shouldGenerateInBrowser,
  shouldRunWorkers,
} from '../src/core/mediaPolicy.mjs';
import {
  isQuotaError,
  isValidB2AccountId,
  mediaReadUrl,
  presignGetUrl,
  presignPutUrl,
  selectB2Account,
} from '../src/server/b2.js';

test('shouldGenerateInBrowser strictly enforces <= 500 MB on Render and > 500 MB on browser', () => {
  assert.equal(SERVER_MEDIA_MAX_BYTES, 500 * 1024 * 1024);
  assert.equal(shouldGenerateInBrowser(0), false);
  assert.equal(shouldGenerateInBrowser(-100), false);
  assert.equal(shouldGenerateInBrowser(1024), false);
  assert.equal(shouldGenerateInBrowser(500 * 1024 * 1024), false);
  assert.equal(shouldGenerateInBrowser(500 * 1024 * 1024 + 1), true);
  assert.equal(shouldGenerateInBrowser(1.2 * 1024 * 1024 * 1024), true);
});

test('APP_ROLE separates web (Vercel) from worker (Render)', () => {
  assert.equal(getAppRole('web'), 'web');
  assert.equal(getAppRole('worker'), 'worker');
  assert.equal(getAppRole('all'), 'all');
  assert.equal(getAppRole(''), 'all');
  assert.equal(getAppRole('unknown'), 'all');

  assert.equal(shouldRunWorkers('web'), false);
  assert.equal(shouldRunWorkers('WEB'), false);
  assert.equal(shouldRunWorkers('worker'), true);
  assert.equal(shouldRunWorkers('all'), true);
  assert.equal(shouldRunWorkers(undefined), true);
});

test('isSafeB2Key and buildSafeB2Key reject traversal and build valid keys', () => {
  assert.equal(isSafeB2Key('media/pratik/u_123/photo.jpg'), true);
  assert.equal(isSafeB2Key('vault/pratik/u_123/clip.mp4'), true);
  assert.equal(isSafeB2Key('../secret'), false);
  assert.equal(isSafeB2Key('/etc/passwd'), false);
  assert.equal(isSafeB2Key('media//double/slash.jpg'), false);
  assert.equal(isSafeB2Key('media/pratik/../other/x.jpg'), false);
  assert.equal(isSafeB2Key('media\\pratik\\x.jpg'), false);
  assert.equal(isSafeB2Key(''), false);

  const key = buildSafeB2Key({ scope: 'media', owner: 'pratik', id: 'abc123', name: 'my photo (1).HEIC' });
  assert.equal(isSafeB2Key(key), true);
  assert.match(key, /^media\/pratik\/abc123\//);

  const badScopeKey = buildSafeB2Key({ scope: 'evil', owner: '../x', id: '1', name: 'a.jpg' });
  assert.match(badScopeKey, /^media\//);
  assert.equal(isSafeB2Key(badScopeKey), true);
});

test('MIME allowlist only accepts image/video/octet-stream uploads', () => {
  assert.equal(isAllowedUploadMime('image/jpeg'), true);
  assert.equal(isAllowedUploadMime('video/mp4'), true);
  assert.equal(isAllowedUploadMime('video/quicktime; codecs="hvc1"'), true);
  assert.equal(isAllowedUploadMime('application/octet-stream'), true);
  assert.equal(isAllowedUploadMime('text/html'), false);
  assert.equal(isAllowedUploadMime('application/javascript'), false);
  assert.equal(safeUploadMime('text/html', 'image'), 'image/jpeg');
  assert.equal(safeUploadMime('application/octet-stream', 'video'), 'video/mp4');
});

test('Backblaze B2 SigV4 presign generates valid URLs and isolates Private Vault from CDN', () => {
  const cfg = {
    keyId: 'testKeyId123',
    applicationKey: 'testAppKeySecret456',
    bucket: 'nest-backup-bucket',
    endpoint: 'https://s3.us-west-004.backblazeb2.com',
    region: 'us-west-004',
    cdnUrl: 'https://cdn.nest.example',
  };

  const putUrl = presignPutUrl({ key: 'media/pratik/p1/photo.jpg', contentType: 'image/jpeg', expiresSec: 900, config: cfg });
  assert.ok(putUrl.startsWith('https://s3.us-west-004.backblazeb2.com/nest-backup-bucket/media/pratik/p1/photo.jpg?'));
  assert.match(putUrl, /X-Amz-Algorithm=AWS4-HMAC-SHA256/);
  assert.match(putUrl, /X-Amz-Signature=[0-9a-f]{64}/);
  assert.match(putUrl, /X-Amz-SignedHeaders=content-type%3Bhost/);

  const getUrl = presignGetUrl({ key: 'vault/pratik/v1/secret.jpg', expiresSec: 600, config: cfg });
  assert.match(getUrl, /X-Amz-Signature=[0-9a-f]{64}/);
  assert.match(getUrl, /X-Amz-Expires=600/);

  assert.throws(() => presignGetUrl({ key: '../escape.jpg', config: cfg }), /Invalid Backblaze B2 object key/);

  // Regular media uses Cloudflare CDN when B2_CDN_URL is set
  const prevCdn = process.env.B2_CDN_URL;
  const prevKey = process.env.B2_KEY_ID;
  const prevApp = process.env.B2_APPLICATION_KEY;
  const prevBucket = process.env.B2_BUCKET;
  const prevEp = process.env.B2_ENDPOINT;
  const prevReg = process.env.B2_REGION;
  try {
    process.env.B2_KEY_ID = cfg.keyId;
    process.env.B2_APPLICATION_KEY = cfg.applicationKey;
    process.env.B2_BUCKET = cfg.bucket;
    process.env.B2_ENDPOINT = cfg.endpoint;
    process.env.B2_REGION = cfg.region;
    process.env.B2_CDN_URL = 'https://media.mydomain.com';

    const pub = mediaReadUrl({ key: 'media/pratik/p1/photo.jpg', isVaulted: false });
    assert.equal(pub.viaCdn, true);
    assert.equal(pub.url, 'https://media.mydomain.com/media/pratik/p1/photo.jpg');

    // Private Vault NEVER goes through public CDN — always signed short-lived B2 URL
    const priv = mediaReadUrl({ key: 'vault/pratik/v1/secret.jpg', isVaulted: true });
    assert.equal(priv.viaCdn, false);
    assert.ok(priv.url.startsWith('https://s3.us-west-004.backblazeb2.com/nest-backup-bucket/vault/pratik/v1/secret.jpg?'));
    assert.match(priv.url, /X-Amz-Expires=600/);
    assert.match(priv.url, /X-Amz-Signature=[0-9a-f]{64}/);
  } finally {
    if (prevCdn === undefined) delete process.env.B2_CDN_URL; else process.env.B2_CDN_URL = prevCdn;
    if (prevKey === undefined) delete process.env.B2_KEY_ID; else process.env.B2_KEY_ID = prevKey;
    if (prevApp === undefined) delete process.env.B2_APPLICATION_KEY; else process.env.B2_APPLICATION_KEY = prevApp;
    if (prevBucket === undefined) delete process.env.B2_BUCKET; else process.env.B2_BUCKET = prevBucket;
    if (prevEp === undefined) delete process.env.B2_ENDPOINT; else process.env.B2_ENDPOINT = prevEp;
    if (prevReg === undefined) delete process.env.B2_REGION; else process.env.B2_REGION = prevReg;
  }
});

test('selectB2Account routes new uploads to first free account, warns at 85%, fails over at 98%, and prompts next slot when all full', () => {
  const GB = 1024 * 1024 * 1024;
  const accounts = [
    { id: 'b2_1', slot: 1, label: 'B2 #1', bucket: 'bucket-1', region: 'us-west-004', cdnUrl: '', maxGb: 10, maxBytes: 10 * GB },
    { id: 'b2_2', slot: 2, label: 'B2 #2', bucket: 'bucket-2', region: 'us-west-004', cdnUrl: 'https://cdn2.example', maxGb: 10, maxBytes: 10 * GB },
  ];

  // Plenty of space on b2_1
  let res = selectB2Account(accounts, { b2_1: 2 * GB, b2_2: 0 }, 0.1 * GB, new Map());
  assert.equal(res.activeId, 'b2_1');
  assert.equal(res.allFull, false);
  assert.equal(res.needsMoreSpace, false);
  assert.equal(res.nextSlotPrefix, 'B2_3_');
  assert.equal(res.summaries[0].status, 'active');
  assert.equal(res.summaries[1].status, 'standby');

  // b2_1 at 98%+ -> auto-failover to b2_2
  res = selectB2Account(accounts, { b2_1: 9.85 * GB, b2_2: 1 * GB }, 0.1 * GB, new Map());
  assert.equal(res.activeId, 'b2_2');
  assert.equal(res.allFull, false);
  assert.equal(res.needsMoreSpace, false);
  assert.equal(res.summaries[0].status, 'full');
  assert.equal(res.summaries[1].status, 'active');

  // b2_1 flagged full by API quota error -> auto-failover to b2_2
  res = selectB2Account(accounts, { b2_1: 1 * GB, b2_2: 0 }, 0, new Map([['b2_1', { reason: 'cap_exceeded' }]]));
  assert.equal(res.activeId, 'b2_2');
  assert.equal(res.summaries[0].isFull, true);
  assert.equal(res.summaries[0].fullReason, 'cap_exceeded');

  // Only remaining account at >= 85% -> warn user to connect B2_3_*
  res = selectB2Account(accounts, { b2_1: 9.9 * GB, b2_2: 8.6 * GB }, 0, new Map());
  assert.equal(res.activeId, 'b2_2');
  assert.equal(res.allFull, false);
  assert.equal(res.needsMoreSpace, true);
  assert.equal(res.summaries[1].status, 'warning');
  assert.equal(res.nextSlotPrefix, 'B2_3_');

  // Both accounts full -> allFull true with nextSlotPrefix B2_3_
  res = selectB2Account(accounts, { b2_1: 9.9 * GB, b2_2: 9.9 * GB }, 0, new Map());
  assert.equal(res.activeId, null);
  assert.equal(res.allFull, true);
  assert.equal(res.needsMoreSpace, true);
  assert.equal(res.nextSlotPrefix, 'B2_3_');
});

test('isQuotaError and isValidB2AccountId validate failover guards safely', () => {
  assert.equal(isQuotaError('storage cap_exceeded', 403), true);
  assert.equal(isQuotaError('anything', 507), true);
  assert.equal(isQuotaError('InsufficientStorage', 500), true);
  assert.equal(isQuotaError('network timeout', 503), false);

  assert.equal(isValidB2AccountId('b2_1'), true);
  assert.equal(isValidB2AccountId('b2_20'), true);
  assert.equal(isValidB2AccountId('b2_0'), false);
  assert.equal(isValidB2AccountId('b2_21'), false);
  assert.equal(isValidB2AccountId('../b2_1'), false);
  assert.equal(isValidB2AccountId(''), false);
});

test('probeRenderWorker reports local online, not-configured, and rejects bad protocols safely', async () => {
  const { probeRenderWorker } = await import('../src/server/renderProbe.js');
  const prevRole = process.env.APP_ROLE;
  const prevUrl = process.env.RENDER_WORKER_URL;
  try {
    process.env.APP_ROLE = 'all';
    let rw = await probeRenderWorker({ force: true });
    assert.equal(rw.online, true);
    assert.equal(rw.self, true);

    process.env.APP_ROLE = 'web';
    delete process.env.RENDER_WORKER_URL;
    rw = await probeRenderWorker({ force: true });
    assert.equal(rw.configured, false);
    assert.equal(rw.online, false);
    assert.equal(rw.status, 'not-configured');

    process.env.RENDER_WORKER_URL = 'ftp://invalid.example';
    rw = await probeRenderWorker({ force: true });
    assert.equal(rw.configured, true);
    assert.equal(rw.online, false);
    assert.equal(rw.status, 'offline');
    assert.match(rw.error || '', /Invalid/i);
  } finally {
    if (prevRole === undefined) delete process.env.APP_ROLE; else process.env.APP_ROLE = prevRole;
    if (prevUrl === undefined) delete process.env.RENDER_WORKER_URL; else process.env.RENDER_WORKER_URL = prevUrl;
  }
});

test('hasWorkerSecretEnv and hasRenderUrlEnv check trimmed env vars cleanly', async () => {
  const { hasWorkerSecretEnv, hasRenderUrlEnv } = await import('../src/server/renderProbe.js');
  const prevSecret = process.env.WORKER_SECRET;
  const prevUrl = process.env.RENDER_WORKER_URL;
  try {
    process.env.WORKER_SECRET = '   ';
    process.env.RENDER_WORKER_URL = '';
    assert.equal(hasWorkerSecretEnv(), false);
    assert.equal(hasRenderUrlEnv(), false);

    process.env.WORKER_SECRET = 'super-secret-value';
    process.env.RENDER_WORKER_URL = 'https://nest-worker.onrender.com';
    assert.equal(hasWorkerSecretEnv(), true);
    assert.equal(hasRenderUrlEnv(), true);
  } finally {
    if (prevSecret === undefined) delete process.env.WORKER_SECRET; else process.env.WORKER_SECRET = prevSecret;
    if (prevUrl === undefined) delete process.env.RENDER_WORKER_URL; else process.env.RENDER_WORKER_URL = prevUrl;
  }
});

test('isAdmin recognizes both admin userId strings and user objects', async () => {
  const { isAdmin, USERS } = await import('../src/core/users.js');
  assert.equal(isAdmin('pratik'), true);
  assert.equal(isAdmin(USERS.pratik), true);
  assert.equal(isAdmin('ashish'), false);
  assert.equal(isAdmin(USERS.ashish), false);
  assert.equal(isAdmin(null), false);
  assert.equal(isAdmin(''), false);
});

test('normalizeRenderBaseUrl strips accidental paths and corsOriginMatches validates wildcard origins', async () => {
  const { normalizeRenderBaseUrl } = await import('../src/server/renderProbe.js');
  const { corsOriginMatches } = await import('../src/server/b2.js');

  assert.equal(normalizeRenderBaseUrl('https://nest-worker.onrender.com/'), 'https://nest-worker.onrender.com');
  assert.equal(normalizeRenderBaseUrl('https://nest-worker.onrender.com/login'), 'https://nest-worker.onrender.com');
  assert.equal(normalizeRenderBaseUrl('https://nest-worker.onrender.com/api/ping?x=1'), 'https://nest-worker.onrender.com');
  assert.throws(() => normalizeRenderBaseUrl('ftp://bad.example'), /invalid-protocol/);

  assert.equal(corsOriginMatches(['*'], 'https://nest-memories-abc.vercel.app'), true);
  assert.equal(corsOriginMatches(['https://*.vercel.app'], 'https://nest-memories-abc.vercel.app'), true);
  assert.equal(corsOriginMatches(['https://other.example'], 'https://nest-memories-abc.vercel.app'), false);
  assert.equal(corsOriginMatches(['http://localhost:3000'], 'http://localhost:3000'), true);
  assert.equal(corsOriginMatches([], 'https://nest-memories-abc.vercel.app'), false);
});

test('webMediaFlags turns Telegram streaming off on APP_ROLE=web and signals preview state cleanly', async () => {
  const { webMediaFlags } = await import('../src/core/mediaPolicy.mjs');

  assert.deepEqual(
    webMediaFlags({ b2_key: null, b2_thumb_key: null, thumb_msg_id: 123 }, 'web'),
    { th: true, b2: false, b2Th: false, tgOnly: true }
  );
  assert.deepEqual(
    webMediaFlags({ b2_key: null, b2_thumb_key: 'thumbs/u/1.jpg', thumb_msg_id: 123 }, 'web'),
    { th: true, b2: false, b2Th: true, tgOnly: true }
  );
  assert.deepEqual(
    webMediaFlags({ b2_key: 'media/u/1.jpg', b2_thumb_key: null, thumb_msg_id: null }, 'web'),
    { th: false, b2: true, b2Th: false, tgOnly: false }
  );
  assert.deepEqual(
    webMediaFlags({ b2_key: null, b2_thumb_key: null, thumb_msg_id: 123 }, 'worker'),
    { th: true, b2: false, b2Th: false, tgOnly: false }
  );
  assert.deepEqual(
    webMediaFlags({ b2_key: null, b2_thumb_key: null, thumb_msg_id: 123 }, 'all'),
    { th: true, b2: false, b2Th: false, tgOnly: false }
  );
});

test('backupDbStatus returns persisted mirror metadata shape safely', async () => {
  const { backupDbStatus } = await import('../src/server/dbBackup.js');
  const st = await backupDbStatus();
  assert.equal(typeof st.configured, 'boolean');
  assert.equal(typeof st.running, 'boolean');
  assert.ok('lastSyncAt' in st);
  assert.ok('lastAttemptAt' in st);
  assert.ok('lastOk' in st);
  assert.ok('lastError' in st);
  assert.ok('lastCounts' in st);
  assert.equal(typeof st.readingFallback, 'boolean');
});



