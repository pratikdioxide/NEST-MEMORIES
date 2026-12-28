import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { wakeRemoteWorker } from '../src/server/renderProbe.js';
import { mimeFromMediaName } from '../src/core/zipExtract.mjs';

test('mimeFromMediaName resolves Telegram document extensions with empty or generic MIME types', () => {
  assert.equal(mimeFromMediaName('IMG_001.HEIC'), 'image/heic');
  assert.equal(mimeFromMediaName('clip.mkv'), 'video/x-matroska');
  assert.equal(mimeFromMediaName('home.avi'), 'video/x-msvideo');
  assert.equal(mimeFromMediaName('phone.3gp'), 'video/3gpp');
  assert.equal(mimeFromMediaName('notes.pdf'), '');
});

test('wakeRemoteWorker reports missing RENDER_WORKER_URL or WORKER_SECRET clearly', async () => {
  const prevUrl = process.env.RENDER_WORKER_URL;
  const prevSecret = process.env.WORKER_SECRET;
  try {
    delete process.env.RENDER_WORKER_URL;
    delete process.env.WORKER_SECRET;
    const missingUrl = await wakeRemoteWorker({ reason: 'channel-sync', syncChannel: true });
    assert.equal(missingUrl.ok, false);
    assert.match(missingUrl.error, /RENDER_WORKER_URL/);

    process.env.RENDER_WORKER_URL = 'https://worker.example.com';
    const missingSecret = await wakeRemoteWorker({ reason: 'channel-sync', syncChannel: true });
    assert.equal(missingSecret.ok, false);
    assert.match(missingSecret.error, /WORKER_SECRET/);
  } finally {
    if (prevUrl === undefined) delete process.env.RENDER_WORKER_URL; else process.env.RENDER_WORKER_URL = prevUrl;
    if (prevSecret === undefined) delete process.env.WORKER_SECRET; else process.env.WORKER_SECRET = prevSecret;
  }
});

test('web/worker Telegram channel sync wiring, document detection, and non-fatal B2 thumb mirroring', () => {
  const telegram = fs.readFileSync('src/server/telegram.js', 'utf8');
  const ping = fs.readFileSync('src/app/api/ping/route.js', 'utf8');
  const syncRoute = fs.readFileSync('src/app/api/sync/route.js', 'utf8');
  const wakeRoute = fs.readFileSync('src/app/api/worker/wake/route.js', 'utf8');
  const channelSync = fs.readFileSync('src/server/channelSync.js', 'utf8');
  const syncWorker = fs.readFileSync('src/server/syncWorker.js', 'utf8');

  assert.match(telegram, /String\(process\.env\.TELEGRAM_CHAT_ID \|\| ''\)\.trim\(\)\.replace\(\/\^-100\/, ''\)/);
  assert.match(telegram, /mimeFromMediaName\(fileName\)/);
  assert.match(telegram, /export const isOwnRecent = \(id, maxAgeMs = 90 \* 60 \* 1000\)/);
  assert.match(ping, /shouldRunWorkers\(process\.env\.APP_ROLE\)/);
  assert.match(syncRoute, /wakeRemoteWorker\(\{ reason: 'channel-sync', syncChannel: true/);
  assert.match(wakeRoute, /syncNow\(\)\.finally\(\(\) => wakeSyncWorker\(\)\)/);
  assert.match(channelSync, /isOwnRecent\(id, 2 \* 60 \* 1000\)/);
  assert.match(channelSync, /shouldRunWorkers\(process\.env\.APP_ROLE\)/);
  assert.match(channelSync, /attachLiveHandler\(\)/);
  assert.match(channelSync, /Telegram channel sync is turned off/);
  assert.match(syncWorker, /thumb mirror skipped/);
  assert.match(syncWorker, /sprite mirror skipped/);
});
