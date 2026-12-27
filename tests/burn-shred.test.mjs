import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BURN_CFG,
  burnContourBands,
  burnField,
  burnThreshold,
  computeFittedRect,
  trimParticleQueue,
} from '../src/core/burnShredConfig.mjs';

test('burnThreshold sweeps strictly from before min contour to beyond max contour', () => {
  const t0 = burnThreshold(0);
  const t1 = burnThreshold(1);
  assert.ok(t0 < 0, `expected initial threshold < 0, got ${t0}`);
  assert.ok(t1 > 1.25, `expected final threshold > 1.25, got ${t1}`);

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
  const portrait = computeFittedRect(box, 600, 1200, 'contain');
  assert.equal(portrait.height, 400);
  assert.equal(portrait.width, 200);
  assert.equal(portrait.left, 200);
  assert.equal(portrait.top, 50);

  const landscape = computeFittedRect(box, 1600, 800, 'contain');
  assert.equal(landscape.width, 400);
  assert.equal(landscape.height, 200);
  assert.equal(landscape.left, 100);
  assert.equal(landscape.top, 150);

  const cover = computeFittedRect(box, 600, 1200, 'cover');
  assert.deepEqual(cover, box);
});

test('trimParticleQueue enforces hard ceiling so heavy bursts never lag', () => {
  const q = Array.from({ length: 240 }, (_, i) => ({ id: i }));
  trimParticleQueue(q, BURN_CFG.maxParticles);
  assert.equal(q.length, BURN_CFG.maxParticles);
  assert.equal(q[0].id, 240 - BURN_CFG.maxParticles);
});

test('burnContourBands separates burnt void, glowing seam, char rim, and intact paper', () => {
  const burnt = burnContourBands(-0.3);
  assert.equal(burnt.paper, 0);
  assert.equal(burnt.char, 0);
  assert.equal(burnt.flameZone, 0);

  const edge = burnContourBands(0.0);
  assert.ok(edge.seam > 0.99, `expected peak seam glow at d=0, got ${edge.seam}`);
  assert.ok(edge.core > 0.99, `expected peak core glow at d=0, got ${edge.core}`);

  const charBand = burnContourBands(0.03);
  assert.equal(charBand.paper, 1);
  assert.ok(charBand.char > 0.5, `expected strong char intensity at d=0.03, got ${charBand.char}`);

  const intact = burnContourBands(0.4);
  assert.equal(intact.paper, 1);
  assert.equal(intact.char, 0);
  assert.ok(intact.seam < 0.01);
});
