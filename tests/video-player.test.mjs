import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VIDEO_CHUNK_BYTES,
  VIDEO_INITIAL_BYTES,
  parseMediaRange,
} from '../src/core/videoRange.mjs';
import {
  SPRITES_PER_SHEET,
  buildSpriteIndex,
  computeTileSize,
  formatVideoTime,
  lookupSpriteCue,
} from '../src/core/videoSprites.mjs';
import {
  clearMediaCache,
  getCachedChunk,
  getMediaCacheStats,
  getOrFetchChunk,
  setCachedChunk,
} from '../src/server/mediaCache.js';

test('parseMediaRange caps open-ended video ranges into 1 MB initial and 2 MB chunked parts', () => {
  const total = 50 * 1024 * 1024; // 50 MB video
  const first = parseMediaRange('bytes=0-', total, { isVideo: true });
  assert.equal(first.start, 0);
  assert.equal(first.end, VIDEO_INITIAL_BYTES - 1);
  assert.equal(first.capped, true);

  const next = parseMediaRange(`bytes=${VIDEO_INITIAL_BYTES}-`, total, { isVideo: true });
  assert.equal(next.start, VIDEO_INITIAL_BYTES);
  assert.equal(next.end, VIDEO_INITIAL_BYTES + VIDEO_CHUNK_BYTES - 1);
  assert.equal(next.capped, true);

  const tinyProbe = parseMediaRange('bytes=0-1', total, { isVideo: true });
  assert.equal(tinyProbe.start, 0);
  assert.equal(tinyProbe.end, 1);
  assert.equal(tinyProbe.capped, false);

  const dl = parseMediaRange('bytes=0-', total, { isVideo: true, download: true });
  assert.equal(dl.end, total - 1);
  assert.equal(dl.capped, false);

  const suffix = parseMediaRange('bytes=-4096', total, { isVideo: true });
  assert.equal(suffix.start, total - 4096);
  assert.equal(suffix.end, total - 1);

  assert.deepEqual(parseMediaRange('bytes=999999999-', total, { isVideo: true }), { invalid: true });
  assert.deepEqual(parseMediaRange('items=0-5', total, { isVideo: true }), { invalid: true });
});

test('buildSpriteIndex creates 2s snapshots packed 25 per 5x5 grid with exact O(1) hover lookup', () => {
  const idx = buildSpriteIndex(60, {
    videoW: 1920,
    videoH: 1080,
    sheetUrls: ['blob:sheet-0', 'blob:sheet-1'],
  });
  assert.equal(idx.interval, 2);
  assert.equal(idx.perSheet, SPRITES_PER_SHEET);
  assert.equal(idx.frameCount, 30);
  assert.equal(idx.sheets.length, 2);
  assert.equal(idx.sheets[0].count, 25);
  assert.equal(idx.sheets[0].width, 800);
  assert.equal(idx.sheets[0].height, 450);
  assert.equal(idx.sheets[1].count, 5);
  assert.equal(idx.sheets[1].width, 800);
  assert.equal(idx.sheets[1].height, 90);

  // t = 0s -> sheet 0, col 0, row 0
  const c0 = lookupSpriteCue(idx, 0);
  assert.equal(c0.url, 'blob:sheet-0');
  assert.equal(c0.bgPosition, '-0px -0px');
  assert.equal(c0.bgSize, '800px 450px');

  // t = 13.4s -> frame 6 -> sheet 0, row 1, col 1 -> x=160, y=90
  const c6 = lookupSpriteCue(idx, 13.4);
  assert.equal(c6.cue.index, 6);
  assert.equal(c6.cue.sheet, 0);
  assert.equal(c6.cue.col, 1);
  assert.equal(c6.cue.row, 1);
  assert.equal(c6.bgPosition, '-160px -90px');

  // t = 52.1s -> frame 26 -> sheet 1, row 0, col 1 -> x=160, y=0
  const c26 = lookupSpriteCue(idx, 52.1);
  assert.equal(c26.cue.index, 26);
  assert.equal(c26.url, 'blob:sheet-1');
  assert.equal(c26.bgPosition, '-160px -0px');
  assert.equal(c26.bgSize, '800px 90px');

  // Missing sheet URL gracefully returns null
  const unready = buildSpriteIndex(60, { videoW: 1920, videoH: 1080 });
  assert.equal(lookupSpriteCue(unready, 10), null);

  // Portrait video preserves portrait framing without distortion
  const portrait = computeTileSize(1080, 1920);
  assert.ok(portrait.tileH > portrait.tileW);
  assert.equal(formatVideoTime(125), '2:05');
  assert.equal(formatVideoTime(3661), '1:01:01');
});

test('mediaCache caches chunks, deduplicates concurrent fetches, and bypasses cache when disabled', async () => {
  clearMediaCache();
  const sample = Buffer.from('hello-video-chunk');
  setCachedChunk(101, 0, sample);
  assert.deepEqual(getCachedChunk(101, 0), sample);
  assert.equal(getMediaCacheStats().entries, 1);

  let fetches = 0;
  const fetcher = async () => {
    fetches += 1;
    await new Promise((r) => setTimeout(r, 20));
    return Buffer.from('dedup-chunk');
  };
  const [a, b] = await Promise.all([
    getOrFetchChunk(202, 524288, fetcher, { cacheable: true }),
    getOrFetchChunk(202, 524288, fetcher, { cacheable: true }),
  ]);
  assert.equal(fetches, 1);
  assert.deepEqual(a, Buffer.from('dedup-chunk'));
  assert.deepEqual(b, Buffer.from('dedup-chunk'));

  // Non-cacheable (Private Vault) never writes into shared RAM cache
  await getOrFetchChunk(303, 0, async () => Buffer.from('vault-secret'), { cacheable: false });
  assert.equal(getCachedChunk(303, 0), null);
  clearMediaCache();
});

import { VIDEO_MAX_WINDOW_BYTES, videoWindowBytes } from '../src/core/videoRange.mjs';
import { pipelineChunks } from '../src/core/chunkPipeline.mjs';

test('videoWindowBytes follows the bitrate so a request covers ~10 s of video', () => {
  const MB = 1024 * 1024;
  // 1.2 GB over 8 minutes (~2.6 MB/s): the old flat 2 MB was under 1 second of video
  const big = videoWindowBytes(1.2 * 1024 * MB, 480);
  assert.ok(big >= 24 * MB && big <= VIDEO_MAX_WINDOW_BYTES, `got ${big}`);
  assert.equal(big % (512 * 1024), 0);
  // low bitrate stays at the 2 MB floor; absurd bitrate is capped; unknown length still gets a sensible window
  assert.equal(videoWindowBytes(20 * MB, 120), VIDEO_CHUNK_BYTES);
  assert.equal(videoWindowBytes(50 * 1024 * MB, 60), VIDEO_MAX_WINDOW_BYTES);
  assert.ok(videoWindowBytes(1.2 * 1024 * MB, null) > VIDEO_CHUNK_BYTES);
  assert.equal(videoWindowBytes(0, 10), VIDEO_CHUNK_BYTES);
});

test('parseMediaRange honours a bigger window for high-bitrate video', () => {
  const total = 1.2 * 1024 * 1024 * 1024;
  const win = videoWindowBytes(total, 480);
  const r = parseMediaRange(`bytes=${5 * 1024 * 1024}-`, total, { isVideo: true, maxBytes: win });
  assert.equal(r.end - r.start + 1, win);
  assert.equal(r.capped, true);
});

test('pipelineChunks yields in order while keeping several downloads in flight', async () => {
  let inFlight = 0;
  let peak = 0;
  const fetchAt = async (i) => {
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 25 - i * 2 > 1 ? 25 - i * 2 : 1)); // later pieces finish sooner: order must still hold
    inFlight -= 1;
    return Buffer.from([i]);
  };
  const seen = [];
  for await (const { index, buf } of pipelineChunks(10, fetchAt, { prefetch: 4 })) seen.push([index, buf[0]]);
  assert.deepEqual(seen, Array.from({ length: 10 }, (_, i) => [i, i]));
  assert.ok(peak >= 3 && peak <= 4, `peak ${peak}`);
});

test('pipelineChunks stops cleanly when the viewer leaves, and surfaces real errors', async () => {
  let started = 0;
  const gen = pipelineChunks(100, async (i) => { started += 1; return Buffer.from([i]); }, { prefetch: 5 });
  await gen.next();
  await gen.return();
  assert.ok(started <= 6, `started ${started}`); // never ran ahead of the whole file

  const failing = pipelineChunks(3, async (i) => { if (i === 1) throw new Error('boom'); return Buffer.from([i]); }, { prefetch: 3 });
  await failing.next();
  await assert.rejects(() => failing.next(), /boom/);
});
