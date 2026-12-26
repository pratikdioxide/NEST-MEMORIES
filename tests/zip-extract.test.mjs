import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  isZipFile,
  isMediaEntryName,
  safeEntryFilename,
  dosToTimestamp,
  readZipDirectory,
  extractZipEntry,
  expandMediaFiles,
  formatZipStatsNote,
} from '../src/core/zipExtract.mjs';

function makeDos(year, month, day, hour = 12, min = 30, sec = 0) {
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  const dosTime = (hour << 11) | (min << 5) | Math.floor(sec / 2);
  return { dosDate, dosTime };
}

function buildZip(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const en of entries) {
    const nameBytes = Buffer.from(en.name, 'utf8');
    const rawData = Buffer.isBuffer(en.data) ? en.data : Buffer.from(en.data || '');
    const method = en.method ?? 0;
    const compData = method === 8 ? deflateRawSync(rawData) : rawData;
    const flags = (en.encrypted ? 0x0001 : 0) | 0x0800; // UTF-8
    const { dosDate, dosTime } = en.dos || makeDos(2025, 6, 15, 14, 22, 10);

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flags, 6);
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(0, 14); // crc ignored by reader
    lfh.writeUInt32LE(compData.length, 18);
    lfh.writeUInt32LE(rawData.length, 22);
    lfh.writeUInt16LE(nameBytes.length, 26);
    lfh.writeUInt16LE(0, 28);

    localParts.push(lfh, nameBytes, compData);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(dosTime, 12);
    cd.writeUInt16LE(dosDate, 14);
    cd.writeUInt32LE(0, 16);
    cd.writeUInt32LE(compData.length, 20);
    cd.writeUInt32LE(rawData.length, 24);
    cd.writeUInt16LE(nameBytes.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);

    cdParts.push(cd, nameBytes);
    offset += lfh.length + nameBytes.length + compData.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

function asZipFile(buf, name = 'trip.zip') {
  return new File([buf], name, { type: 'application/zip' });
}

test('isZipFile detects extension and MIME types', () => {
  assert.equal(isZipFile({ name: 'album.ZIP', type: '' }), true);
  assert.equal(isZipFile({ name: 'archive', type: 'application/zip' }), true);
  assert.equal(isZipFile({ name: 'archive', type: 'application/x-zip-compressed' }), true);
  assert.equal(isZipFile({ name: 'photo.jpg', type: 'image/jpeg' }), false);
  assert.equal(isZipFile(null), false);
});

test('isMediaEntryName accepts media and skips OS junk and non-media', () => {
  assert.equal(isMediaEntryName('IMG_001.jpg'), true);
  assert.equal(isMediaEntryName('trip/day1/clip.mp4'), true);
  assert.equal(isMediaEntryName('shot.HEIC'), true);
  assert.equal(isMediaEntryName('__MACOSX/trip/._IMG_001.jpg'), false);
  assert.equal(isMediaEntryName('trip/._IMG_001.jpg'), false);
  assert.equal(isMediaEntryName('trip/.DS_Store'), false);
  assert.equal(isMediaEntryName('trip/Thumbs.db'), false);
  assert.equal(isMediaEntryName('trip/notes.txt'), false);
  assert.equal(isMediaEntryName('trip/'), false);
});

test('safeEntryFilename strips path traversal and deduplicates names', () => {
  const used = new Set();
  assert.equal(safeEntryFilename('../../etc/photo.jpg', used), 'photo.jpg');
  assert.equal(safeEntryFilename('folder\\photo.jpg', used), 'photo (2).jpg');
  assert.equal(safeEntryFilename('other/PHOTO.JPG', used), 'PHOTO (3).JPG');
});

test('dosToTimestamp converts valid DOS date/time accurately', () => {
  const { dosDate, dosTime } = makeDos(2025, 6, 15, 14, 22, 10);
  const d = new Date(dosToTimestamp(dosDate, dosTime));
  assert.equal(d.getFullYear(), 2025);
  assert.equal(d.getMonth(), 5);
  assert.equal(d.getDate(), 15);
  assert.equal(d.getHours(), 14);
  assert.equal(d.getMinutes(), 22);
  assert.equal(d.getSeconds(), 10);
});

test('reads and extracts Store (0) and Deflate (8) entries with preserved timestamp', async () => {
  const jpgData = Buffer.from('FAKE_JPEG_BYTES_12345');
  const pngData = Buffer.from('FAKE_PNG_'.repeat(50));
  const dos = makeDos(2024, 12, 25, 9, 15, 0);
  const zip = asZipFile(buildZip([
    { name: 'trip/beach.jpg', data: jpgData, method: 0, dos },
    { name: 'trip/sunset.png', data: pngData, method: 8, dos },
  ]));

  const dir = await readZipDirectory(zip);
  assert.equal(dir.length, 2);

  const used = new Set();
  const f1 = await extractZipEntry(zip, dir[0], { usedNames: used });
  assert.equal(f1.name, 'beach.jpg');
  assert.equal(f1.type, 'image/jpeg');
  assert.equal(Buffer.from(await f1.arrayBuffer()).toString(), jpgData.toString());
  assert.equal(f1.lastModified, dosToTimestamp(dos.dosDate, dos.dosTime));

  const f2 = await extractZipEntry(zip, dir[1], { usedNames: used });
  assert.equal(f2.name, 'sunset.png');
  assert.equal(f2.type, 'image/png');
  assert.equal(Buffer.from(await f2.arrayBuffer()).toString(), pngData.toString());
});

test('rejects deflate zip-bomb exceeding maxBytes', async () => {
  const huge = Buffer.alloc(64 * 1024, 0x41);
  const zip = asZipFile(buildZip([
    { name: 'bomb.png', data: huge, method: 8 },
  ]));
  const [entry] = await readZipDirectory(zip);
  await assert.rejects(
    () => extractZipEntry(zip, entry, { maxBytes: 1024 }),
    (err) => err?.code === 'too-big',
  );
});

test('expandMediaFiles streams live, skips encrypted/junk/unsupported, caps maxFiles, and supports abort', async () => {
  const direct = new File([Buffer.from('direct')], 'direct.jpg', { type: 'image/jpeg' });
  const zip = asZipFile(buildZip([
    { name: '__MACOSX/._a.jpg', data: 'x', method: 0 },
    { name: 'readme.txt', data: 'hello', method: 0 },
    { name: 'secret.jpg', data: 'enc', method: 0, encrypted: true },
    { name: 'a/one.jpg', data: '111', method: 0 },
    { name: 'b/one.jpg', data: '222', method: 8 },
    { name: 'b/two.mp4', data: '333', method: 0 },
  ]), 'holiday.zip');

  const received = [];
  const progress = [];
  const stats = await expandMediaFiles([direct, zip], {
    maxFiles: 3,
    existingCount: 0,
    onProgress: (p) => progress.push({ ...p }),
    onFile: (f, meta) => received.push({ name: f.name, fromZip: meta.fromZip }),
  });

  assert.deepEqual(received, [
    { name: 'direct.jpg', fromZip: null },
    { name: 'one.jpg', fromZip: 'holiday.zip' },
    { name: 'one (2).jpg', fromZip: 'holiday.zip' },
  ]);
  assert.equal(stats.direct, 1);
  assert.equal(stats.extracted, 2);
  assert.equal(stats.skippedUnsupported, 1);
  assert.equal(stats.skippedEncrypted, 1);
  assert.equal(stats.skippedOverLimit, 1);
  assert.equal(progress[progress.length - 1].done, 2);
  assert.match(formatZipStatsNote(stats, 3), /1 skipped \(max 3 per upload\)/);
  assert.match(formatZipStatsNote(stats, 3), /1 password-protected skipped/);
  assert.match(formatZipStatsNote(stats, 3), /1 non-media file skipped/);

  // Abort test
  const ac = new AbortController();
  const abortedFiles = [];
  const abortedStats = await expandMediaFiles([zip], {
    maxFiles: 60,
    signal: ac.signal,
    onFile: (f) => {
      abortedFiles.push(f.name);
      ac.abort();
    },
  });
  assert.equal(abortedFiles.length, 1);
  assert.equal(abortedStats.cancelled, true);
});
