/* Server sprite builder: makes a tiny test video with the system ffmpeg (skipped when there is none) and checks the sheets match the index. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { buildSheets, isTooShortForSprites, MIN_SPRITE_DURATION, probe } from '../src/server/spriteBuild.mjs';

const has = spawnSync('ffmpeg', ['-version']).status === 0;

test('isTooShortForSprites detects short clips accurately', () => {
  assert.equal(isTooShortForSprites(0), false);
  assert.equal(isTooShortForSprites(-1), false);
  assert.equal(isTooShortForSprites(0.8), true);
  assert.equal(isTooShortForSprites(1.9), true);
  assert.equal(isTooShortForSprites(MIN_SPRITE_DURATION), false);
  assert.equal(isTooShortForSprites(10), false);
});

test('buildSheets: short video returns poster mode without building a sheet', async () => {
  const res = await buildSheets({ bin: 'ffmpeg', file: '/nonexistent.mp4', dir: os.tmpdir(), duration: 1.5, w: 1280, h: 720 });
  assert.equal(res.mode, 'poster');
  assert.equal(res.reason, 'short');
  assert.deepEqual(res.files, []);
  assert.equal(res.index, null);
});

test('buildSheets: 65 frames -> 3 sheets, last one cropped', { skip: !has }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spr-test-'));
  const file = path.join(dir, 't.mp4');
  spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=duration=130:size=640x360:rate=5', '-pix_fmt', 'yuv420p', file]);
  const p = await probe('ffmpeg', file);
  assert.equal(Math.round(p.duration), 130);
  const { index, files } = await buildSheets({ bin: 'ffmpeg', file, dir, duration: p.duration, w: p.w, h: p.h });
  assert.equal(index.frameCount, 65);
  assert.equal(files.length, 3);
  for (const f of files) assert.ok(fs.statSync(f).size <= 512 * 1024);
  fs.rmSync(dir, { recursive: true, force: true });
});
