import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BURN_SHRED_CFG,
  DELETE_EFFECT_KEY,
  DELETE_EFFECT_MODES,
  burnField,
  burnThreshold,
  computeFittedRect,
  normalizeDeleteEffect,
  trimParticleQueue,
} from '../src/core/burnShredConfig.mjs';

test('normalizeDeleteEffect defaults cleanly to burn and accepts shred', () => {
  assert.equal(normalizeDeleteEffect(undefined), 'burn');
  assert.equal(normalizeDeleteEffect(''), 'burn');
  assert.equal(normalizeDeleteEffect('fly'), 'burn');
  assert.equal(normalizeDeleteEffect('burn'), 'burn');
  assert.equal(normalizeDeleteEffect('shred'), 'shred');
  assert.deepEqual(DELETE_EFFECT_MODES, ['burn', 'shred']);
  assert.equal(DELETE_EFFECT_KEY, 'nest-delete-effect');
});

test('burnThreshold sweeps strictly from before min contour to beyond max contour', () => {
  const t0 = burnThreshold(0);
  const t1 = burnThreshold(1);
  assert.ok(t0 < 0, `expected initial threshold < 0, got ${t0}`);
  assert.ok(t1 > 1.25, `expected final threshold > 1.25, got ${t1}`);

  // Sample field across unit square and ensure threshold starts below minimum and ends above maximum
  let minF = Infinity;
  let maxF = -Infinity;
  for (let i = 0; i <= 10; i += 1) {
    for (let j = 0; j <= 10; j += 1) {
      const f = burnField(i / 10, j / 10, 3.2);
      if (f < minF) minF = f;
      if (f > maxF) maxF = f;
    }
  }
  assert.ok(t0 < minF, `expected t0 (${t0}) < minField (${minF})`);
  assert.ok(t1 > maxF, `expected t1 (${t1}) > maxField (${maxF})`);
});

test('computeFittedRect tightly fits contain media and preserves cover boxes', () => {
  const box = { left: 100, top: 50, width: 400, height: 400 };
  // Portrait photo inside square container with object-fit: contain
  const portrait = computeFittedRect(box, 600, 1200, 'contain');
  assert.equal(portrait.height, 400);
  assert.equal(portrait.width, 200);
  assert.equal(portrait.left, 200);
  assert.equal(portrait.top, 50);

  // Landscape photo inside square container with object-fit: contain
  const landscape = computeFittedRect(box, 1600, 800, 'contain');
  assert.equal(landscape.width, 400);
  assert.equal(landscape.height, 200);
  assert.equal(landscape.left, 100);
  assert.equal(landscape.top, 150);

  // Cover always matches full box
  const cover = computeFittedRect(box, 600, 1200, 'cover');
  assert.deepEqual(cover, box);
});

test('trimParticleQueue enforces hard ceiling so heavy bursts never lag', () => {
  const q = Array.from({ length: 240 }, (_, i) => ({ id: i }));
  trimParticleQueue(q, BURN_SHRED_CFG.maxParticles);
  assert.equal(q.length, BURN_SHRED_CFG.maxParticles);
  assert.equal(q[0].id, 240 - BURN_SHRED_CFG.maxParticles);
});
