import test from 'node:test';
import assert from 'node:assert/strict';
import { loadOrBuildSprites } from '../src/core/spriteGenerator.js';

/* The browser must never build sprite sheets while the "Video previews" switch is OFF (or unknown),
   but sheets that already exist on the server must still be used. */
function withEnv(serverJson, fn) {
  const created = [];
  const prevDoc = globalThis.document;
  const prevFetch = globalThis.fetch;
  globalThis.document = { createElement: (tag) => { created.push(tag); throw new Error('build started'); } };
  globalThis.fetch = async () => (serverJson === 'network-error'
    ? Promise.reject(new Error('offline'))
    : { ok: true, json: async () => serverJson });
  return fn(created).finally(() => { globalThis.document = prevDoc; globalThis.fetch = prevFetch; });
}

test('switch OFF: nothing is built in the browser', () => withEnv({ ready: false, enabled: false }, async (created) => {
  const out = await loadOrBuildSprites({ photoId: 'v-off', src: '/api/media/v-off' });
  assert.equal(out, null);
  assert.equal(created.length, 0);
}));

test('switch state unknown (server unreachable): nothing is built either', () => withEnv('network-error', async (created) => {
  assert.equal(await loadOrBuildSprites({ photoId: 'v-unk', src: '/api/media/v-unk' }), null);
  assert.equal(created.length, 0);
}));

test('switch OFF: a vaulted video builds nothing too', () => withEnv({ ready: false, enabled: false }, async (created) => {
  assert.equal(await loadOrBuildSprites({ photoId: 'v-vault', src: '/api/media/v-vault', isVaulted: true }), null);
  assert.equal(created.length, 0);
}));

test('switch OFF: existing server sheets are still shown', () => withEnv({ ready: true, mode: 'poster', reason: 'short' }, async (created) => {
  const updates = [];
  const out = await loadOrBuildSprites({ photoId: 'v-old', src: '/api/media/v-old', onUpdate: (u) => updates.push(u) });
  assert.equal(out.mode, 'poster');
  assert.equal(updates.length, 1);
  assert.equal(created.length, 0);
}));

test('switch ON and <= 500 MB: browser does NOT build (Render builds it)', () => withEnv({ ready: false, enabled: true, browserAllowed: false }, async (created) => {
  const out = await loadOrBuildSprites({ photoId: 'v-on-small', src: '/api/media/v-on-small', size: 120 * 1024 * 1024 });
  assert.equal(out, null);
  assert.equal(created.length, 0);
}));

test('switch ON and > 500 MB: the browser starts building', () => withEnv({ ready: false, enabled: true, browserAllowed: true }, async (created) => {
  await loadOrBuildSprites({ photoId: 'v-on-big', src: '/api/media/v-on-big', size: 501 * 1024 * 1024 }).catch(() => null);
  assert.deepEqual(created, ['video']);
}));
