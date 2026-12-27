import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { isImage, isVideo, resolveUploadMime } from '../src/core/media.js';
import { buildSafeB2Key, isAllowedUploadMime, isSafeB2Key } from '../src/core/mediaPolicy.mjs';

test('resolveUploadMime handles empty and non-standard browser MIME types for images and videos', () => {
  assert.equal(resolveUploadMime({ name: 'clip.mkv', type: 'application/x-matroska' }, true), 'video/x-matroska');
  assert.equal(resolveUploadMime({ name: 'old.avi', type: 'application/x-msvideo' }, true), 'video/x-msvideo');
  assert.equal(resolveUploadMime({ name: 'phone.3gp', type: '' }, true), 'video/3gpp');
  assert.equal(resolveUploadMime({ name: 'shot.HEIC', type: '' }, false), 'image/heic');
  assert.equal(resolveUploadMime({ name: 'shot.heif', type: 'application/octet-stream' }, false), 'image/heif');
  assert.equal(resolveUploadMime({ name: 'anim.avif', type: '' }, false), 'image/avif');
  assert.equal(resolveUploadMime({ name: 'scan.tiff', type: '' }, false), 'image/tiff');
  assert.equal(resolveUploadMime({ name: 'clip.mov', type: 'video/quicktime; codecs="hvc1"' }, true), 'video/quicktime');
  assert.equal(resolveUploadMime({ name: 'unknown.bin', type: '' }, true), 'video/mp4');
  assert.equal(resolveUploadMime({ name: 'unknown.bin', type: '' }, false), 'image/jpeg');

  for (const sample of [
    { name: 'clip.mkv', type: 'application/x-matroska', video: true },
    { name: 'old.avi', type: 'application/x-msvideo', video: true },
    { name: 'shot.HEIC', type: '', video: false },
    { name: 'pic.webp', type: 'image/webp', video: false },
  ]) {
    assert.equal(sample.video ? isVideo(sample) : isImage(sample), true);
    assert.equal(isAllowedUploadMime(resolveUploadMime(sample, sample.video)), true);
  }
});

test('middleware allows unauthenticated POST /api/media/b2-presign without opening GET or other routes', () => {
  const mw = fs.readFileSync('src/middleware.js', 'utf8');
  assert.match(mw, /pathname === '\/api\/media\/b2-presign' && req\.method === 'POST'/);
  assert.match(mw, /pathname === '\/api\/guest-upload'/);
  assert.match(mw, /pathname\.startsWith\('\/api\/media\/progress\/'\)/);
});

test('guest upload API routes guard user allowlist, vault/sprites isolation, and B2 key prefixes', () => {
  const presign = fs.readFileSync('src/app/api/media/b2-presign/route.js', 'utf8');
  const guest = fs.readFileSync('src/app/api/guest-upload/route.js', 'utf8');
  const upload = fs.readFileSync('src/app/api/media/upload/route.js', 'utf8');

  assert.match(presign, /Object\.hasOwn\(USERS, as\)/);
  assert.match(presign, /const isVault = Boolean\(body\?\.vault\) && !isGuest && !reqAs && !isSprite;/);
  assert.match(presign, /if \(isSprite && \(isGuest \|\| reqAs \|\| !Object\.hasOwn\(USERS, sessionUser\)/);

  assert.match(guest, /Object\.hasOwn\(USERS, as\)/);
  assert.match(guest, /rawB2Key\.startsWith\(`media\/\$\{as\}\/`\)/);
  assert.match(guest, /rawB2ThumbKey\.startsWith\(`thumbs\/\$\{as\}\/`\)/);
  assert.match(guest, /isValidB2AccountId\(f\?\.b2Account\)/);

  assert.match(upload, /Object\.hasOwn\(USERS, as\)/);

  for (const who of ['pratik', 'ashish']) {
    const key = buildSafeB2Key({ scope: 'media', owner: who, id: 'u_abc', name: 'video.mkv' });
    assert.equal(isSafeB2Key(key), true);
    assert.equal(key.startsWith(`media/${who}/`), true);
    const thumbKey = buildSafeB2Key({ scope: 'thumbs', owner: who, id: 'u_abc_thumb', name: 'thumb.jpg' });
    assert.equal(isSafeB2Key(thumbKey), true);
    assert.equal(thumbKey.startsWith(`thumbs/${who}/`), true);
  }
});
