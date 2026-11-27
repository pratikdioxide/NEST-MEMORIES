import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import exifr from 'exifr';
import { metadataTool, readLocationFromDisk } from '../src/server/locationMetadata.mjs';
import { locationFromTags } from '../src/core/location.mjs';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nest-location-test-'));
after(async () => { await metadataTool().end(); await fs.rm(dir, { recursive: true, force: true }); });
// Minimal synthetic image, no personal media or remote fixtures.
const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCwAB//2Q==', 'base64');

test('real JPEG: signed EXIF GPS survives browser and server extraction; file date bytes stay unchanged', async () => {
  const file = path.join(dir, 'original.jpg');
  await fs.writeFile(file, jpeg);
  await metadataTool().write(file, { GPSLatitude: -33.86, GPSLongitude: -151.21, DateTimeOriginal: '2024:03:15 14:25:30' }, ['-overwrite_original']);
  const before = await fs.readFile(file);
  const server = await readLocationFromDisk(file);
  assert.equal(server.source, 'exif');
  assert.ok(Math.abs(server.latitude + 33.86) < 1e-6); assert.ok(Math.abs(server.longitude + 151.21) < 1e-6);
  const browser = locationFromTags(await exifr.parse(before, { tiff: true, exif: true, gps: true, xmp: true, iptc: true, translateValues: false }));
  assert.ok(Math.abs(browser.latitude + 33.86) < 1e-6); assert.ok(Math.abs(browser.longitude + 151.21) < 1e-6);
  assert.deepEqual(await fs.readFile(file), before, 'reading location must not modify the original or its dates');
});

test('real XMP GPS and IPTC city/state/country fallbacks', async () => {
  const file = path.join(dir, 'gps.xmp');
  await fs.writeFile(file, '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="33,51.6S" exif:GPSLongitude="151,12.6E"/></rdf:RDF></x:xmpmeta>');
  const l = await readLocationFromDisk(file);
  assert.equal(l.source, 'xmp'); assert.ok(Math.abs(l.latitude + 33.86) < 1e-6);
  const image = path.join(dir, 'place.jpg');
  await fs.writeFile(image, jpeg);
  await metadataTool().write(image, { 'IPTC:City': 'New Delhi', 'IPTC:Province-State': 'Delhi', 'IPTC:Country-PrimaryLocationName': 'India' }, ['-overwrite_original']);
  const place = await readLocationFromDisk(image);
  assert.equal(place.source, 'iptc'); assert.equal(place.name, 'New Delhi, Delhi, India');
});

test('real QuickTime GPS atom from an iPhone/Android-style MOV container', async () => {
  const atom = (type, data) => { const b = Buffer.alloc(8); b.writeUInt32BE(data.length + 8); b.write(type, 4, 4, 'latin1'); return Buffer.concat([b, data]); };
  const loc = Buffer.from('-33.8600+151.2100/');
  const length = Buffer.alloc(4); length.writeUInt16BE(loc.length);
  const movie = Buffer.concat([atom('ftyp', Buffer.from('qt  \0\0\0\0qt  ', 'latin1')), atom('moov', atom('udta', atom('©xyz', Buffer.concat([length, loc]))))]);
  const file = path.join(dir, 'location.mov'); await fs.writeFile(file, movie);
  const l = await readLocationFromDisk(file);
  assert.equal(l.source, 'video'); assert.ok(Math.abs(l.latitude + 33.86) < 1e-6); assert.ok(Math.abs(l.longitude - 151.21) < 1e-6);
});

test('stripped original stays unknown, not a made-up place', async () => {
  const file = path.join(dir, 'Delhi-20240315.jpg'); await fs.writeFile(file, jpeg);
  assert.equal(await readLocationFromDisk(file), null);
});
