import test from 'node:test';
import assert from 'node:assert/strict';
import { findDuplicateGroups, normalizeMediaName, pickRecommendedCopy } from '../src/core/duplicates.mjs';

/* Flips the first n bits of a hex string (to simulate pictures that differ by n fine bits). */
function flipBits(hex, n) {
  const d = hex.split('');
  for (let i = 0; i < n; i += 1) d[Math.floor(i / 4)] = (parseInt(d[Math.floor(i / 4)], 16) ^ (8 >> (i % 4))).toString(16);
  return d.join('');
}
const FP = (coarse, fineFlip = 0) => coarse + flipBits('5a'.repeat(32), fineFlip);

test('normalizeMediaName strips copy suffixes and normalizes extensions', () => {
  assert.equal(normalizeMediaName('IMG_1234 (1).JPG'), 'img_1234.jpg');
  assert.equal(normalizeMediaName('IMG_1234 - Copy.jpeg'), 'img_1234.jpg');
  assert.equal(normalizeMediaName('VID_001_copy 2.MP4'), 'vid_001.mp4');
  assert.equal(normalizeMediaName('IMG_20260410_001.jpg'), 'img_20260410_001.jpg');
  assert.equal(normalizeMediaName('IMG_20260410_002.jpg'), 'img_20260410_002.jpg');
});

test('detects exact photo duplicates even when renamed', () => {
  const photos = [
    { id: 'p1', kind: 'image', name: 'IMG_1001.jpg', size: 2450123, w: 4032, h: 3024, takenAt: '2026-10-12T10:11:12Z', albumId: 'e1' },
    { id: 'p2', kind: 'image', name: 'vacation_copy.jpg', size: 2450123, w: 4032, h: 3024, takenAt: '2026-10-12T10:11:12Z', albumId: null },
    { id: 'p3', kind: 'image', name: 'IMG_1002.jpg', size: 1980000, w: 4032, h: 3024, takenAt: '2026-10-12T10:15:00Z', albumId: 'e1' },
  ];
  const albums = [{ id: 'e1', type: 'event', title: 'Goa Trip' }];
  const { groups, summary } = findDuplicateGroups(photos, { albums });

  assert.equal(groups.length, 1);
  assert.equal(groups[0].kind, 'image');
  assert.equal(groups[0].matchType, 'exact');
  assert.equal(groups[0].recommendedId, 'p1'); // event copy preferred over lobby copy
  assert.equal(groups[0].reclaimableBytes, 2450123);
  assert.equal(summary.photoGroups, 1);
  assert.equal(summary.videoGroups, 0);
  assert.equal(summary.totalExtraCopies, 1);
});

test('detects video duplicates and distinguishes different-length clips', () => {
  const photos = [
    { id: 'v1', kind: 'video', name: 'VID_900.mp4', size: 15_400_000, w: 1920, h: 1080, duration: 24.3, takenAt: '2026-11-01T14:22:10Z', albumId: 'd1' },
    { id: 'v2', kind: 'video', name: 'VID_900 (1).mp4', size: 15_400_000, w: 1920, h: 1080, duration: 24.5, takenAt: '2026-11-01T14:22:10Z', albumId: null },
    { id: 'v3', kind: 'video', name: 'VID_900_short.mp4', size: 15_400_000, w: 1920, h: 1080, duration: 8.0, takenAt: '2026-11-02T09:00:00Z', albumId: null },
  ];
  const albums = [{ id: 'd1', type: 'day', title: 'Sunday snaps' }];
  const { groups, summary } = findDuplicateGroups(photos, { albums });

  assert.equal(groups.length, 1);
  assert.equal(groups[0].kind, 'video');
  assert.deepEqual(groups[0].items.map((p) => p.id), ['v1', 'v2']);
  assert.equal(summary.videoGroups, 1);
});

test('detects likely re-encoded duplicate with same exact capture time and filename, ignoring midnight placeholders', () => {
  const photos = [
    { id: 'a1', kind: 'image', name: 'DSC_4410.jpg', size: 4_800_000, w: 4000, h: 3000, takenAt: '2026-08-19T16:45:23Z', albumId: null },
    { id: 'a2', kind: 'image', name: 'DSC_4410 (1).jpg', size: 620_000, w: 1600, h: 1200, takenAt: '2026-08-19T16:45:23Z', albumId: null },
    // Two unrelated photos on the same day with midnight placeholder should NOT match
    { id: 'b1', kind: 'image', name: 'DSC_5000.jpg', size: 1_200_000, w: 4000, h: 3000, takenAt: '2026-08-19T00:00:00Z', albumId: null },
    { id: 'b2', kind: 'image', name: 'DSC_5001.jpg', size: 1_300_000, w: 4000, h: 3000, takenAt: '2026-08-19T00:00:00Z', albumId: null },
  ];
  const { groups } = findDuplicateGroups(photos);

  assert.equal(groups.length, 1);
  assert.equal(groups[0].matchType, 'likely');
  // Higher-resolution / larger file is recommended to keep
  assert.equal(groups[0].recommendedId, 'a1');
  assert.equal(groups[0].reclaimableBytes, 620_000);
});

test('respects ignoredKeys and canDelete permissions', () => {
  const photos = [
    { id: 'x1', kind: 'image', name: 'trip.jpg', size: 500_000, w: 1200, h: 900, owner: 'pratik' },
    { id: 'x2', kind: 'image', name: 'trip (1).jpg', size: 500_000, w: 1200, h: 900, owner: 'ashish' },
  ];
  // Non-admin who owns x2 can still clean up their own copy, while x1 is recommended to keep (protected)
  const res = findDuplicateGroups(photos, { canDelete: (p) => p.owner === 'ashish' });
  assert.equal(res.groups.length, 1);
  assert.equal(res.groups[0].recommendedId, 'x1');

  // If user can delete neither, group is omitted
  const none = findDuplicateGroups(photos, { canDelete: () => false });
  assert.equal(none.groups.length, 0);

  // Ignored group is counted and hidden
  const key = res.groups[0].key;
  const hidden = findDuplicateGroups(photos, { ignoredKeys: [key] });
  assert.equal(hidden.groups.length, 0);
  assert.equal(hidden.ignoredCount, 1);
});

test('pickRecommendedCopy prefers favourited & captioned event copies', () => {
  const items = [
    { id: 'c1', kind: 'image', name: 'pic.jpg', size: 1000, w: 1000, h: 1000, albumId: null, caption: '' },
    { id: 'c2', kind: 'image', name: 'pic (1).jpg', size: 1000, w: 1000, h: 1000, albumId: 'e1', caption: 'Best shot!' },
  ];
  const albumMap = new Map([['e1', { id: 'e1', type: 'event', title: 'Trip' }]]);
  const favSet = new Set(['c2']);
  assert.equal(pickRecommendedCopy(items, { albumMap, favSet }), 'c2');
});

/* Regression: a batch upload shares one capture time and one resolution. Different photos must NOT be grouped (they were, as one giant "Exact duplicate"). */
test('batch of different photos with the same capture time and resolution is not a duplicate', () => {
  const photos = Array.from({ length: 40 }, (_, i) => ({
    id: `t${i}`, kind: 'image', name: `telegram-${3900 + i}.jpg`, size: 300_000 + i * 1_337, w: 960, h: 1280, takenAt: '2026-08-23T10:00:00Z', albumId: 'e1',
  }));
  const { groups } = findDuplicateGroups(photos);
  assert.equal(groups.length, 0);
});

test('weak matches never chain onto an exact pair', () => {
  const photos = [
    { id: 'a', kind: 'image', name: 'telegram-1.jpg', size: 360_000, w: 960, h: 1280, takenAt: '2026-08-23T10:00:00Z' },
    { id: 'b', kind: 'image', name: 'telegram-2.jpg', size: 360_000, w: 960, h: 1280, takenAt: '2026-08-23T10:00:00Z' }, // exact pair with a
    { id: 'c', kind: 'image', name: 'telegram-3.jpg', size: 336_000, w: 960, h: 1280, takenAt: '2026-08-23T10:00:00Z' }, // only shares time + size class
  ];
  const { groups } = findDuplicateGroups(photos);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].items.map((p) => p.id).sort(), ['a', 'b']);
  assert.equal(groups[0].matchType, 'exact');
});

test('a copy is never placed in two groups', () => {
  const photos = [
    { id: 'a', kind: 'image', name: 'x.jpg', size: 1000, w: 100, h: 100 },
    { id: 'b', kind: 'image', name: 'y.jpg', size: 1000, w: 100, h: 100 },
    { id: 'c', kind: 'image', name: 'x.jpg', size: 1000, w: 90, h: 100 },
  ];
  const { groups } = findDuplicateGroups(photos);
  const seen = groups.flatMap((g) => g.items.map((p) => p.id));
  assert.equal(new Set(seen).size, seen.length);
});

test('visual fingerprints find re-saved copies and reject look-different "exact" matches', () => {
  const F = (c, fineFlip = 0) => c + flipBits('5a'.repeat(32), fineFlip);
  const A = F('0f0f0f0f0f0f0f0f');
  const A2 = F('0f0f0f0f0f0f0f0e', 2); // 1 coarse + 2 fine bits away: the same picture re-saved
  const B = F('f0e1d2c3b4a59687', 100); // a different picture
  const photos = [
    { id: 's1', kind: 'image', name: 'one.jpg', size: 900_000, w: 4000, h: 3000, takenAt: '2026-01-01T09:00:01Z' },
    { id: 's2', kind: 'image', name: 'two.jpg', size: 120_000, w: 1600, h: 1200, takenAt: '2026-01-01T09:00:02Z' },
    { id: 's3', kind: 'image', name: 'three.jpg', size: 500_000, w: 1000, h: 1000, takenAt: '2026-01-02T09:00:02Z' },
    // same size + resolution, but they look completely different -> vetoed
    { id: 'v1', kind: 'image', name: 'p.jpg', size: 77_777, w: 800, h: 600 },
    { id: 'v2', kind: 'image', name: 'q.jpg', size: 77_777, w: 800, h: 600 },
  ];
  const visualHashes = new Map([['s1', A], ['s2', A2], ['s3', B], ['v1', F('aa55aa55aa55aa55', 50)], ['v2', B]]);

  const without = findDuplicateGroups(photos);
  assert.equal(without.groups.length, 1); // v1 + v2 look exact by metadata alone
  const withHashes = findDuplicateGroups(photos, { visualHashes });
  assert.equal(withHashes.groups.length, 1);
  assert.equal(withHashes.groups[0].matchType, 'similar');
  assert.deepEqual(withHashes.groups[0].items.map((p) => p.id).sort(), ['s1', 's2']);
});

test('similar clustering is complete-linkage: A~B and B~C does not merge A with C', () => {
  const H = (bits) => { // coarse 0f0f0f0f + low `bits` flipped; fine identical
    let lo = 0x0f0f0f0f;
    for (let i = 0; i < bits; i += 1) lo ^= 1 << i;
    return `0f0f0f0f${(lo >>> 0).toString(16).padStart(8, '0')}${'5a'.repeat(32)}`;
  };
  const photos = ['a', 'b', 'c'].map((id) => ({ id, kind: 'image', name: `${id}.jpg`, size: Number(id.charCodeAt(0)) * 1000, w: 100, h: 100 }));
  const visualHashes = new Map([['a', H(0)], ['b', H(1)], ['c', H(2)]]); // a-b 1, b-c 1, a-c 2 -> pick via resized dims below
  const { groups } = findDuplicateGroups(photos, { visualHashes });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].items.length, 2);
});

test('burst shots: same size and ratio, only slightly different, are NOT similar', () => {
  const photos = [
    { id: 'b1', kind: 'image', name: 'IMG_0001.jpg', size: 212_000, w: 960, h: 1280, takenAt: '2026-03-01T10:00:00Z' },
    { id: 'b2', kind: 'image', name: 'IMG_0002.jpg', size: 210_000, w: 960, h: 1280, takenAt: '2026-03-01T10:00:01Z' },
  ];
  // coarse hashes only 3 bits apart (the old rule called this a duplicate), fine hashes 20 bits apart
  const visualHashes = new Map([['b1', FP('0f0f0f0f0f0f0f0f')], ['b2', FP('0f0f0f0f0f0f0f08', 20)]]);
  assert.equal(findDuplicateGroups(photos, { visualHashes }).groups.length, 0);
});

test('legacy 64-bit fingerprints can no longer create "similar" groups', () => {
  const photos = [
    { id: 'l1', kind: 'image', name: 'a.jpg', size: 1000, w: 100, h: 100 },
    { id: 'l2', kind: 'image', name: 'b.jpg', size: 2000, w: 100, h: 100 },
  ];
  const visualHashes = new Map([['l1', '0f0f0f0f0f0f0f0f'], ['l2', '0f0f0f0f0f0f0f0f']]);
  assert.equal(findDuplicateGroups(photos, { visualHashes }).groups.length, 0);
});

test('shots taken more than 2 seconds apart are never similar, even with matching fingerprints', () => {
  const photos = [
    { id: 't1', kind: 'image', name: 'a.jpg', size: 1000, w: 100, h: 100, takenAt: '2026-03-01T10:00:00Z' },
    { id: 't2', kind: 'image', name: 'b.jpg', size: 2000, w: 100, h: 100, takenAt: '2026-03-01T10:05:00Z' },
  ];
  const h = FP('0f0f0f0f0f0f0f0f');
  assert.equal(findDuplicateGroups(photos, { visualHashes: new Map([['t1', h], ['t2', h]]) }).groups.length, 0);
});

test('a resized copy (different pixel size, same picture) is still found', () => {
  const photos = [
    { id: 'r1', kind: 'image', name: 'a.jpg', size: 900_000, w: 4000, h: 3000, takenAt: '2026-03-01T10:00:00Z' },
    { id: 'r2', kind: 'image', name: 'a_small.jpg', size: 90_000, w: 1000, h: 750, takenAt: '2026-03-01T10:00:00Z' },
  ];
  const visualHashes = new Map([['r1', FP('0f0f0f0f0f0f0f0f')], ['r2', FP('0f0f0f0f0f0f0f0b', 8)]]);
  const { groups } = findDuplicateGroups(photos, { visualHashes });
  assert.equal(groups.length, 1);
  assert.equal(groups[0].matchType, 'similar');
});
