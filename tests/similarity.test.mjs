import test from 'node:test';
import assert from 'node:assert/strict';
import { dHashFromGray, fineHashFromGray, hammingFine, makeFingerprint, parseFine, grayGridFromRGBA, hamming, isHash, isInformative } from '../src/core/similarity.mjs';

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

test('fine hash: 64 hex chars, brightness-proof, and sees changes the coarse hash misses', () => {
  const g = Array.from({ length: 272 }, (_, i) => (i * 37) % 255);
  const h = fineHashFromGray(g);
  assert.equal(h.length, 64);
  assert.equal(fineHashFromGray(g.map((v) => v + 15)), h);
  const g2 = g.slice();
  for (let i = 100; i < 140; i += 1) g2[i] = 255 - g2[i];
  const d = hammingFine(parseFine('0'.repeat(16) + h), parseFine('0'.repeat(16) + fineHashFromGray(g2)));
  assert.ok(d > 3);
});

test('full fingerprint is 80 hex chars and legacy 16-char ones stay valid but have no fine part', () => {
  const fp = makeFingerprint(Array.from({ length: 72 }, (_, i) => (i * 37) % 255), Array.from({ length: 272 }, (_, i) => (i * 37) % 255));
  assert.equal(fp.length, 80);
  assert.ok(isHash(fp));
  assert.ok(parseFine(fp));
  assert.equal(parseFine('0f0f0f0f0f0f0f0f'), null);
  assert.ok(isHash('0f0f0f0f0f0f0f0f'));
});
