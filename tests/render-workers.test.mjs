import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchRenderBandwidth,
  getEnvRenderWorkers,
  getNextRenderEnvSlot,
  isValidApiKeyEnv,
  isValidServiceId,
  listRenderWorkers,
  matchRenderServiceIdFromList,
  resolveRenderApiKey,
  validateWorkerUrl,
} from '../src/server/renderWorkers.js';
import { clearRenderProbeCache, probeAllRenderWorkers, wakeRemoteWorker } from '../src/server/renderProbe.js';

function withEnv(vars, fn) {
  const prev = {};
  for (const k of Object.keys(vars)) {
    prev[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  const restore = () => {
    for (const k of Object.keys(vars)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  };
  try {
    const res = fn();
    if (res && typeof res.then === 'function') return res.finally(restore);
    restore();
    return res;
  } catch (e) {
    restore();
    throw e;
  }
}

test('validateWorkerUrl allows public HTTPS domains and blocks SSRF targets', () => {
  assert.equal(validateWorkerUrl('https://nest-worker.onrender.com/'), 'https://nest-worker.onrender.com');
  assert.equal(validateWorkerUrl('https://worker-2.example.org/api/ping'), 'https://worker-2.example.org');

  assert.throws(() => validateWorkerUrl(''), /Enter a Render server URL/);
  assert.throws(() => validateWorkerUrl('http://nest-worker.onrender.com'), /https/);
  assert.throws(() => validateWorkerUrl('https://user:pass@nest-worker.onrender.com'), /credentials/);
  assert.throws(() => validateWorkerUrl('https://localhost:3000'), /public domain/);
  assert.throws(() => validateWorkerUrl('https://127.0.0.1'), /public domain/);
  assert.throws(() => validateWorkerUrl('https://169.254.169.254/latest/meta-data'), /public domain/);
  assert.throws(() => validateWorkerUrl('https://10.0.0.5'), /public domain/);
  assert.throws(() => validateWorkerUrl('https://192.168.1.20'), /public domain/);
  assert.throws(() => validateWorkerUrl('https://[::1]/'), /public domain/);
  assert.throws(() => validateWorkerUrl('https://worker.local'), /public domain/);
  assert.throws(() => validateWorkerUrl('https://service.internal'), /public domain/);
});

test('isValidServiceId accepts empty or Render srv- identifiers', () => {
  assert.equal(isValidServiceId(''), true);
  assert.equal(isValidServiceId('srv-abc12345xyz'), true);
  assert.equal(isValidServiceId('svc-123456789'), false);
  assert.equal(isValidServiceId('srv-short'), false);
  assert.equal(isValidServiceId('srv-bad/path'), false);
});

test('getEnvRenderWorkers loads multiple slots, labels, service IDs, and deduplicates URLs', () => {
  withEnv({
    RENDER_WORKER_URL: 'https://worker-one.onrender.com/',
    RENDER_WORKER_LABEL: 'Primary Render',
    RENDER_SERVICE_ID: 'srv-primary123',
    RENDER_WORKER_2_URL: 'https://worker-two.onrender.com',
    RENDER_WORKER_2_LABEL: 'Backup Render',
    RENDER_WORKER_2_SERVICE_ID: 'srv-backup4567',
    RENDER_WORKER_3_URL: 'https://worker-one.onrender.com/dup',
  }, () => {
    const list = getEnvRenderWorkers();
    assert.equal(list.length, 2);
    assert.equal(list[0].label, 'Primary Render');
    assert.equal(list[0].serviceId, 'srv-primary123');
    assert.equal(list[0].url, 'https://worker-one.onrender.com');
    assert.equal(list[1].label, 'Backup Render');
    assert.equal(list[1].serviceId, 'srv-backup4567');
    assert.equal(list[1].url, 'https://worker-two.onrender.com');
  });
});

test('wakeRemoteWorker automatically fails over to next enabled server when primary fails', async () => {
  const prevFetch = globalThis.fetch;
  const called = [];
  globalThis.fetch = async (url) => {
    called.push(String(url));
    if (String(url).includes('worker-one')) {
      return new Response(JSON.stringify({ error: 'Sleeping' }), { status: 503 });
    }
    return new Response(JSON.stringify({ ok: true, woken: true }), { status: 200 });
  };
  try {
    await withEnv({
      APP_ROLE: 'web',
      DATABASE_URL: '',
      WORKER_SECRET: 'test-secret-123',
      RENDER_WORKER_URL: 'https://worker-one.onrender.com',
      RENDER_WORKER_LABEL: 'Primary',
      RENDER_WORKER_2_URL: 'https://worker-two.onrender.com',
      RENDER_WORKER_2_LABEL: 'Backup',
    }, async () => {
      clearRenderProbeCache();
      const res = await wakeRemoteWorker({ reason: 'test', syncChannel: true, timeoutMs: 5000 });
      assert.equal(res.ok, true);
      assert.equal(res.failover, true);
      assert.equal(res.usedWorkerLabel, 'Backup');
      assert.equal(called.length, 2);
      assert.match(called[0], /worker-one\.onrender\.com\/api\/worker\/wake/);
      assert.match(called[1], /worker-two\.onrender\.com\/api\/worker\/wake/);

      const probed = await probeAllRenderWorkers({ force: true, includeBandwidth: false });
      assert.equal(probed.online, true);
      assert.equal(probed.activeWorker?.label, 'Backup');
      assert.equal(probed.workers[0].role, 'offline');
      assert.equal(probed.workers[1].role, 'active');
    });
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('fetchRenderBandwidth sums Render API MiB samples into bytes accurately', async () => {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /^https:\/\/api\.render\.com\/v1\/metrics\/bandwidth\?resource=srv-testbw1234/);
    assert.equal(init?.headers?.Authorization, 'Bearer rnd_test_key');
    return new Response(JSON.stringify([
      {
        labels: [{ field: 'resource', value: 'srv-testbw1234' }],
        values: [
          { timestamp: 1700000000, value: 12.5 },
          { timestamp: 1700003600, value: 7.5 },
        ],
      },
    ]), { status: 200 });
  };
  try {
    await withEnv({ RENDER_API_KEY: 'rnd_test_key' }, async () => {
      const bw = await fetchRenderBandwidth('srv-testbw1234', { force: true });
      assert.equal(bw.available, true);
      assert.equal(bw.mib, 20);
      assert.equal(bw.bytes, 20 * 1024 * 1024);
      assert.equal(bw.source, 'render-api');
    });
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('isValidApiKeyEnv allows only RENDER_*_API_KEY env var names, never raw secret keys', () => {
  assert.equal(isValidApiKeyEnv(''), true);
  assert.equal(isValidApiKeyEnv('RENDER_API_KEY'), true);
  assert.equal(isValidApiKeyEnv('RENDER_WORKER_2_API_KEY'), true);
  assert.equal(isValidApiKeyEnv('RENDER_API_KEY_3'), true);
  assert.equal(isValidApiKeyEnv('rnd_secretvalue12345'), false);
  assert.equal(isValidApiKeyEnv('B2_APPLICATION_KEY'), false);
  assert.equal(isValidApiKeyEnv('RENDER_API_KEY;rm -rf'), false);
});

test('resolveRenderApiKey prefers per-server env key over default RENDER_API_KEY', () => {
  withEnv({
    RENDER_API_KEY: 'rnd_default_key',
    RENDER_WORKER_2_API_KEY: 'rnd_worker2_key',
    RENDER_WORKER_3_API_KEY: undefined,
  }, () => {
    assert.deepEqual(resolveRenderApiKey({ apiKeyEnv: 'RENDER_WORKER_2_API_KEY' }), {
      key: 'rnd_worker2_key',
      envName: 'RENDER_WORKER_2_API_KEY',
    });
    assert.deepEqual(resolveRenderApiKey({ envSlot: 2 }), {
      key: 'rnd_worker2_key',
      envName: 'RENDER_WORKER_2_API_KEY',
    });
    assert.deepEqual(resolveRenderApiKey({ envSlot: 3 }), {
      key: 'rnd_default_key',
      envName: 'RENDER_API_KEY',
    });
  });
});

test('getNextRenderEnvSlot auto-increments fresh template keys as servers are added', () => {
  assert.deepEqual(getNextRenderEnvSlot([]), {
    slot: 1,
    urlKey: 'RENDER_WORKER_URL',
    labelKey: 'RENDER_WORKER_LABEL',
    serviceIdKey: 'RENDER_SERVICE_ID',
    apiKeyKey: 'RENDER_API_KEY',
  });
  assert.deepEqual(getNextRenderEnvSlot([{ id: 'env_1', envSlot: 1 }]), {
    slot: 2,
    urlKey: 'RENDER_WORKER_2_URL',
    labelKey: 'RENDER_WORKER_2_LABEL',
    serviceIdKey: 'RENDER_WORKER_2_SERVICE_ID',
    apiKeyKey: 'RENDER_WORKER_2_API_KEY',
  });
  assert.deepEqual(
    getNextRenderEnvSlot([
      { id: 'env_1', envSlot: 1 },
      { id: 'rw_abc', apiKeyEnv: 'RENDER_WORKER_2_API_KEY' },
    ]),
    {
      slot: 3,
      urlKey: 'RENDER_WORKER_3_URL',
      labelKey: 'RENDER_WORKER_3_LABEL',
      serviceIdKey: 'RENDER_WORKER_3_SERVICE_ID',
      apiKeyKey: 'RENDER_WORKER_3_API_KEY',
    }
  );
});

test('fetchRenderBandwidth uses per-server apiKeyEnv token when configured', async () => {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /resource=srv-worker2bw99/);
    assert.equal(init?.headers?.Authorization, 'Bearer rnd_account2_key');
    return new Response(JSON.stringify([
      { values: [{ timestamp: 1700000000, value: 5 }] },
    ]), { status: 200 });
  };
  try {
    await withEnv({
      RENDER_API_KEY: 'rnd_account1_key',
      RENDER_WORKER_2_API_KEY: 'rnd_account2_key',
    }, async () => {
      const bw = await fetchRenderBandwidth('srv-worker2bw99', {
        force: true,
        apiKeyEnv: 'RENDER_WORKER_2_API_KEY',
      });
      assert.equal(bw.available, true);
      assert.equal(bw.apiKeyEnv, 'RENDER_WORKER_2_API_KEY');
      assert.equal(bw.mib, 5);
    });
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('matchRenderServiceIdFromList matches by hostname or slug and auto-links bandwidth without RENDER_SERVICE_ID', async () => {
  const sampleServices = [
    { service: { id: 'srv-other123456', name: 'other', serviceDetails: { url: 'https://other-app.onrender.com' } } },
    { service: { id: 'srv-nestmuq299', name: 'nest-memories-muq2', serviceDetails: { url: 'https://nest-memories-muq2.onrender.com' } } },
  ];
  assert.equal(matchRenderServiceIdFromList(sampleServices, 'https://nest-memories-muq2.onrender.com/'), 'srv-nestmuq299');
  assert.equal(matchRenderServiceIdFromList(sampleServices, 'https://unknown-host.onrender.com'), '');

  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const s = String(url);
    if (s.includes('/v1/services')) {
      return new Response(JSON.stringify(sampleServices), { status: 200 });
    }
    if (s.includes('/v1/metrics/bandwidth') && s.includes('resource=srv-nestmuq299')) {
      return new Response(JSON.stringify([{ values: [{ timestamp: 1700000000, value: 14 }] }]), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
  try {
    await withEnv({ RENDER_API_KEY: 'rnd_auto_key' }, async () => {
      const bw = await fetchRenderBandwidth('', {
        force: true,
        workerUrl: 'https://nest-memories-muq2.onrender.com',
      });
      assert.equal(bw.available, true);
      assert.equal(bw.connected, true);
      assert.equal(bw.autoDiscovered, true);
      assert.equal(bw.serviceId, 'srv-nestmuq299');
      assert.equal(bw.mib, 14);
      assert.equal(bw.limitBytes, 100 * 1024 * 1024 * 1024);
    });
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('listRenderWorkers returns strictly env-configured workers', async () => {
  await withEnv({
    DATABASE_URL: 'postgres://user:pass@invalid-host.local/db',
    RENDER_WORKER_URL: 'https://env-only-worker.onrender.com',
    RENDER_WORKER_LABEL: 'Env Worker',
    RENDER_WORKER_2_URL: undefined,
  }, async () => {
    const list = await listRenderWorkers();
    assert.equal(list.length, 1);
    assert.equal(list[0].source, 'env');
    assert.equal(list[0].label, 'Env Worker');
  });
});

test('fetchRenderBandwidth falls back on HTTP 400 and surfaces Render API error message when all fail', async () => {
  const prevFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls += 1;
    const s = String(url);
    if (s.includes('resolutionSeconds=3600') && s.includes('T00%3A00%3A00')) {
      return new Response(JSON.stringify({ message: 'resolution invalid for range' }), { status: 400 });
    }
    return new Response(JSON.stringify([{ values: [[1700000000, 9.25]] }]), { status: 200 });
  };
  try {
    await withEnv({ RENDER_API_KEY: 'rnd_fb_key' }, async () => {
      const ok = await fetchRenderBandwidth('srv-fallback1234', { force: true });
      assert.equal(ok.available, true);
      assert.equal(ok.mib, 9.25);
      assert.equal(calls, 2);

      globalThis.fetch = async () => new Response(JSON.stringify({ message: 'bad startTime parameter' }), { status: 400 });
      const bad = await fetchRenderBandwidth('srv-fallback9999', { force: true });
      assert.equal(bad.available, false);
      assert.match(bad.error, /Render API HTTP 400: bad startTime parameter/);
    });
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('callRemoteWorkerFaces returns actionable status hint on 404 or 401', async () => {
  const { callRemoteWorkerFaces } = await import('../src/server/renderProbe.js');
  const prevFetch = globalThis.fetch;
  try {
    await withEnv({
      DATABASE_URL: '',
      WORKER_SECRET: 'test-secret',
      RENDER_WORKER_URL: 'https://face-worker.onrender.com',
      RENDER_WORKER_LABEL: 'Render #1',
    }, async () => {
      globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Not Found' }), { status: 404 });
      const r404 = await callRemoteWorkerFaces({ userId: 'u1', photoId: 'p1', timeoutMs: 3000 });
      assert.equal(r404.ok, false);
      assert.match(r404.error, /HTTP 404/);
      assert.match(r404.error, /redeploy Render worker/i);

      globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Not signed in.', expired: false }), { status: 401 });
      const rMw = await callRemoteWorkerFaces({ userId: 'u1', photoId: 'p1', timeoutMs: 3000 });
      assert.equal(rMw.ok, false);
      assert.match(rMw.error, /login middleware/i);

      globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
      const rSec = await callRemoteWorkerFaces({ userId: 'u1', photoId: 'p1', timeoutMs: 3000 });
      assert.equal(rSec.ok, false);
      assert.match(rSec.error, /WORKER_SECRET mismatch/i);
    });
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('middleware lets x-worker-secret reach worker secret endpoints without opening other routes', async () => {
  const fs = await import('node:fs');
  const mw = fs.readFileSync('src/middleware.js', 'utf8');
  assert.match(mw, /req\.headers\.get\('x-worker-secret'\)/);
  assert.match(mw, /pathname === '\/api\/worker\/wake' && req\.method === 'POST'/);
  assert.match(mw, /pathname === '\/api\/worker\/faces' && req\.method === 'POST'/);
  assert.match(mw, /pathname === '\/api\/worker\/status' && \(req\.method === 'GET' \|\| req\.method === 'POST'\)/);
  assert.doesNotMatch(mw, /\/api\/worker\/servers/);
  assert.doesNotMatch(mw, /\/api\/worker\/browser-queue/);
});


