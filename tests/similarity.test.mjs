import test from 'node:test';
import assert from 'node:assert/strict';
import { dHashFromGray, grayGridFromRGBA, hamming, isHash, isInformative } from '../src/core/similarity.mjs';

test('dHash: identical grids match, brightness shift does not matter', () => {
  const g = Array.from({ length: 72 }, (_, i) => (i * 37) % 255);
  const brighter = g.map((v) => v + 20);
  assert.equal(dHashFromGray(g), dHashFromGray(brighter));
  assert.ok(isHash(dHashFromGray(g)));
});

test('dHash: different pictures are far apart, hamming is symmetric', () => {
  const a = Array.from({ length: 72 }, (_, i) => (i * 37) % 255);
  const b = Array.from({ length: 72 }, (_, i) => (i * 91 + 13) % 255);
  const ha = dHashFromGray(a);
  const hb = dHashFromGray(b);
  assert.ok(hamming(ha, hb) > 10);
  assert.equal(hamming(ha, hb), hamming(hb, ha));
  assert.equal(hamming(ha, ha), 0);
  assert.equal(hamming(ha, null), 64);
});

test('blank pictures are not informative', () => {
  assert.equal(isInformative('0000000000000000'), false);
  assert.equal(isInformative('ffffffffffffffff'), false);
  assert.equal(isInformative('0f0f0f0f0f0f0f0f'), true);
});

test('grayGridFromRGBA averages down to 9x8', () => {
  const w = 18; const h = 16;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const grid = grayGridFromRGBA(data, w, h);
  assert.equal(grid.length, 72);
  assert.ok(grid.every((v) => Math.abs(v - 255) < 0.5));
});
