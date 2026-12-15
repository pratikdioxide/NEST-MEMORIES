import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ffmpegPath from 'ffmpeg-static';
import { buildSheets, runFfmpeg } from '../src/server/spriteBuild.mjs';
import { loadOrBuildSprites } from '../src/core/spriteGenerator.js';
import {
  normalizeRotateDegrees,
  parseVideoMeta,
  computeRotationPlan,
  rotateVideoFile,
} from '../src/server/videoRotate.mjs';

test('normalizeRotateDegrees snaps right angles and rejects non-multiples of 90', () => {
  assert.equal(normalizeRotateDegrees(90), 90);
  assert.equal(normalizeRotateDegrees(180), 180);
  assert.equal(normalizeRotateDegrees(270), 270);
  assert.equal(normalizeRotateDegrees(-90), 270);
  assert.equal(normalizeRotateDegrees(360), 0);
  assert.equal(normalizeRotateDegrees(450), 90);
  assert.equal(normalizeRotateDegrees(0), 0);
  assert.equal(normalizeRotateDegrees(45), 0);
  assert.equal(normalizeRotateDegrees('abc'), 0);
});

test('parseVideoMeta reads FFmpeg 7 displaymatrix rotation and legacy rotate tag', () => {
  const ff7Cw90 = `
  Duration: 00:00:12.50, start: 0.000000, bitrate: 800 kb/s
  Stream #0:0[0x1](und): Video: h264 (High), yuv420p(progressive), 1920x1080 [SAR 1:1 DAR 16:9], 30 fps
    Side data:
      displaymatrix: rotation of -90.00 degrees
`;
  const m1 = parseVideoMeta(ff7Cw90);
  assert.equal(m1.duration, 12.5);
  assert.equal(m1.rawW, 1920);
  assert.equal(m1.rawH, 1080);
  assert.equal(m1.existingCw, 90);
  assert.equal(m1.displayW, 1080);
  assert.equal(m1.displayH, 1920);

  const ff7Cw270 = `
  Duration: 00:01:05.00, start: 0.000000
  Stream #0:0: Video: h264, yuv420p, 1280x720, 24 fps
      displaymatrix: rotation of 90.00 degrees
`;
  const m2 = parseVideoMeta(ff7Cw270);
  assert.equal(m2.existingCw, 270);
  assert.equal(m2.displayW, 720);
  assert.equal(m2.displayH, 1280);

  const legacy = `
  Duration: 00:00:05.00
  Stream #0:0: Video: h264, yuv420p, 640x480
    Metadata:
      rotate          : 90
`;
  const m3 = parseVideoMeta(legacy);
  assert.equal(m3.existingCw, 90);
  assert.equal(m3.displayW, 480);
  assert.equal(m3.displayH, 640);
});

test('computeRotationPlan composes existing and incremental rotations accurately', () => {
  const p1 = computeRotationPlan({ existingCw: 0, deltaCw: 90, rawW: 1920, rawH: 1080 });
  assert.deepEqual(p1, { targetCw: 90, displayRotationArg: -90, displayW: 1080, displayH: 1920 });

  const p2 = computeRotationPlan({ existingCw: 90, deltaCw: 90, rawW: 1920, rawH: 1080 });
  assert.deepEqual(p2, { targetCw: 180, displayRotationArg: 180, displayW: 1920, displayH: 1080 });

  const p3 = computeRotationPlan({ existingCw: 90, deltaCw: 270, rawW: 1920, rawH: 1080 });
  assert.deepEqual(p3, { targetCw: 0, displayRotationArg: 0, displayW: 1920, displayH: 1080 });

  const p4 = computeRotationPlan({ existingCw: 180, deltaCw: 90, rawW: 1280, rawH: 720 });
  assert.deepEqual(p4, { targetCw: 270, displayRotationArg: 90, displayW: 720, displayH: 1280 });
});

/* Helper: decodes frame 0 of a video to raw RGB24 pixels and reads pixel (x, y) */
async function readPixel(videoPath, w, h, x, y, tmpDir) {
  const rawPath = path.join(tmpDir, `frame_${Date.now()}_${Math.random().toString(36).slice(2)}.rgb`);
  const r = await runFfmpeg(ffmpegPath, [
    '-y', '-i', videoPath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', rawPath,
  ]);
  assert.equal(r.code, 0, `raw decode failed: ${r.stderr}`);
  const buf = fs.readFileSync(rawPath);
  assert.equal(buf.length, w * h * 3, `unexpected decoded frame size ${buf.length} vs ${w}x${h}x3`);
  const off = (y * w + x) * 3;
  return [buf[off], buf[off + 1], buf[off + 2]];
}

test('rotateVideoFile rotates MP4 losslessly, chains 90+90=180, builds rotated thumb, and transcodes MKV fallback', async () => {
  assert.ok(ffmpegPath && fs.existsSync(ffmpegPath), 'ffmpeg-static binary missing');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nest-vrot-test-'));
  try {
    // Generate a 2-second 120x80 MP4: blue background with a bright red bar across the TOP 24px
    const srcMp4 = path.join(tmp, 'src.mp4');
    const gen = await runFfmpeg(ffmpegPath, [
      '-y',
      '-f', 'lavfi', '-i', 'color=c=blue:s=120x80:d=2:r=15',
      '-vf', 'drawbox=x=0:y=0:w=120:h=24:color=red:t=fill',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      srcMp4,
    ]);
    assert.equal(gen.code, 0, `failed to generate fixture mp4: ${gen.stderr}`);

    // 1. Rotate +90° CW (lossless copy): 120x80 -> 80x120; top red bar moves to RIGHT edge
    const d1 = path.join(tmp, 'r90');
    fs.mkdirSync(d1);
    const r90 = await rotateVideoFile({
      bin: ffmpegPath,
      inputPath: srcMp4,
      dir: d1,
      deltaCw: 90,
      mime: 'video/mp4',
      name: 'clip.mp4',
    });
    assert.equal(r90.method, 'copy');
    assert.equal(r90.targetCw, 90);
    assert.equal(r90.w, 80);
    assert.equal(r90.h, 120);
    assert.ok(r90.thumbPath && fs.existsSync(r90.thumbPath), 'rotated thumbnail should exist');

    // Probe thumbnail dimensions: portrait (h > w)
    const thProbe = await runFfmpeg(ffmpegPath, ['-i', r90.thumbPath]);
    const thMeta = parseVideoMeta(thProbe.stderr);
    assert.ok(thMeta.displayH > thMeta.displayW, `expected portrait thumb, got ${thMeta.displayW}x${thMeta.displayH}`);

    // Verify right edge is RED and left edge is BLUE in decoded 80x120 frame
    const rightPx = await readPixel(r90.outputPath, 80, 120, 72, 60, d1);
    const leftPx = await readPixel(r90.outputPath, 80, 120, 8, 60, d1);
    assert.ok(rightPx[0] > 180 && rightPx[2] < 80, `expected red at right edge, got rgb(${rightPx})`);
    assert.ok(leftPx[2] > 180 && leftPx[0] < 80, `expected blue at left edge, got rgb(${leftPx})`);

    // 2. Chain another +90° CW on the already-rotated output: 90+90=180°, 120x80; red bar moves to BOTTOM edge
    const d2 = path.join(tmp, 'r180');
    fs.mkdirSync(d2);
    const r180 = await rotateVideoFile({
      bin: ffmpegPath,
      inputPath: r90.outputPath,
      dir: d2,
      deltaCw: 90,
      mime: 'video/mp4',
      name: 'clip.mp4',
    });
    assert.equal(r180.method, 'copy');
    assert.equal(r180.targetCw, 180);
    assert.equal(r180.w, 120);
    assert.equal(r180.h, 80);
    const bottomPx = await readPixel(r180.outputPath, 120, 80, 60, 72, d2);
    const topPx = await readPixel(r180.outputPath, 120, 80, 60, 8, d2);
    assert.ok(bottomPx[0] > 180 && bottomPx[2] < 80, `expected red at bottom edge, got rgb(${bottomPx})`);
    assert.ok(topPx[2] > 180 && topPx[0] < 80, `expected blue at top edge, got rgb(${topPx})`);

    // 3. Non-MP4 container (MKV) falls back to libx264 transpose: +270° CW (90° CCW) -> red bar moves to LEFT edge
    const srcMkv = path.join(tmp, 'src.mkv');
    const mkvGen = await runFfmpeg(ffmpegPath, ['-y', '-i', srcMp4, '-c', 'copy', srcMkv]);
    assert.equal(mkvGen.code, 0);
    const d3 = path.join(tmp, 'r270_mkv');
    fs.mkdirSync(d3);
    const r270 = await rotateVideoFile({
      bin: ffmpegPath,
      inputPath: srcMkv,
      dir: d3,
      deltaCw: 270,
      mime: 'video/x-matroska',
      name: 'clip.mkv',
    });
    assert.equal(r270.method, 'transcode');
    assert.equal(r270.w, 80);
    assert.equal(r270.h, 120);
    assert.equal(r270.mime, 'video/mp4');
    assert.equal(r270.name, 'clip.mp4');
    const mkvLeft = await readPixel(r270.outputPath, 80, 120, 8, 60, d3);
    const mkvRight = await readPixel(r270.outputPath, 80, 120, 72, 60, d3);
    assert.ok(mkvLeft[0] > 180 && mkvLeft[2] < 80, `expected red at left edge after 270° CW, got rgb(${mkvLeft})`);
    assert.ok(mkvRight[2] > 180 && mkvRight[0] < 80, `expected blue at right edge after 270° CW, got rgb(${mkvRight})`);

    // 4. Rotated MP4 builds portrait-oriented sprite sheets cleanly
    const src5s = path.join(tmp, 'src5s.mp4');
    const g5 = await runFfmpeg(ffmpegPath, [
      '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:d=6:r=10',
      '-vf', 'drawbox=x=0:y=0:w=160:h=30:color=red:t=fill',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', src5s,
    ]);
    assert.equal(g5.code, 0);
    const d4 = path.join(tmp, 'r90_spr');
    fs.mkdirSync(d4);
    const r5 = await rotateVideoFile({ bin: ffmpegPath, inputPath: src5s, dir: d4, deltaCw: 90, mime: 'video/mp4', name: 'long.mp4' });
    const spr = await buildSheets({ bin: ffmpegPath, file: r5.outputPath, dir: d4, duration: r5.duration, w: r5.w, h: r5.h });
    assert.ok(spr.files.length >= 1, 'expected at least 1 rotated sprite sheet');
    assert.ok(spr.index.tileH > spr.index.tileW, `expected portrait sprite tiles, got ${spr.index.tileW}x${spr.index.tileH}`);
    assert.ok(fs.existsSync(spr.files[0]), 'rotated sprite sheet file should exist');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('loadOrBuildSprites isolates cache by edited version so rotated video never serves old sprites', async () => {
  const prevDoc = globalThis.document;
  const prevFetch = globalThis.fetch;
  const calls = [];
  globalThis.document = { createElement: () => { throw new Error('should not build'); } };
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const isNew = String(url).includes('v=2002');
    return {
      ok: true,
      json: async () => ({
        ready: true,
        index: {
          version: 1, interval: 2, cols: 5, rows: 5, perSheet: 25,
          tileW: isNew ? 90 : 160,
          tileH: isNew ? 160 : 90,
          duration: 10, frameCount: 5,
          sheets: [{ index: 0, url: isNew ? '/api/media/v-cache/sprites?sheet=0&m=999' : '/api/media/v-cache/sprites?sheet=0&m=111' }],
          cues: [{ index: 0, start: 0, end: 2, sheet: 0, col: 0, row: 0, x: 0, y: 0 }],
        },
      }),
    };
  };
  try {
    const oldIdx = await loadOrBuildSprites({ photoId: 'v-cache', src: '/api/media/v-cache', version: 0 });
    assert.equal(oldIdx.tileW, 160);
    assert.equal(oldIdx.tileH, 90);

    const newIdx = await loadOrBuildSprites({ photoId: 'v-cache', src: '/api/media/v-cache?v=2002', version: 2002 });
    assert.equal(newIdx.tileW, 90);
    assert.equal(newIdx.tileH, 160);
    assert.equal(calls.length, 2);
  } finally {
    globalThis.document = prevDoc;
    globalThis.fetch = prevFetch;
  }
});
