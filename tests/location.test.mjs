import test from 'node:test';
import assert from 'node:assert/strict';
import { coordinates, iso6709, locationFromTags, locationFromSidecar, normalizeLocation, locationLabel, locationKey } from '../src/core/location.mjs';

test('coordinates accept zero, hemispheres and boundaries without treating missing fields as zero', () => {
  assert.deepEqual(coordinates(0, 0), { latitude: 0, longitude: 0 });
  assert.deepEqual(coordinates('-90', '180'), { latitude: -90, longitude: 180 });
  for (const pair of [[null,null], ['', ''], [undefined, 5], [91, 0], [0, -181], [NaN, 0], [Infinity, 0], [true, false], [' ', 0], [[], []]]) assert.equal(coordinates(...pair), null);
});

test('EXIF GPS respects S/W and takes priority over XMP / IPTC text', () => {
  const l = locationFromTags({ 'EXIF:GPSLatitude': 33.86, 'EXIF:GPSLatitudeRef': 'S', 'EXIF:GPSLongitude': 151.21, 'EXIF:GPSLongitudeRef': 'W', 'XMP:GPSLatitude': 1, 'XMP:GPSLongitude': 2, 'IPTC:City': 'Paris' });
  assert.equal(l.latitude, -33.86); assert.equal(l.longitude, -151.21); assert.equal(l.source, 'exif');
});

test('browser DMS, signed decimal coordinates and XMP degrees/minutes are read', () => {
  assert.deepEqual(locationFromTags({ GPSLatitude: [28, 30, 0], GPSLongitude: [77, 15, 0], GPSLongitudeRef: 'W' }), { latitude: 28.5, longitude: -77.25, source: 'exif', confidence: 'metadata' });
  const l = locationFromTags({ 'XMP:GPSLatitude': '33,51.6S', 'XMP:GPSLongitude': '151,12.6E' });
  assert.ok(Math.abs(l.latitude + 33.86) < 1e-6); assert.ok(Math.abs(l.longitude - 151.21) < 1e-6);
  assert.equal(l.source, 'xmp');
  assert.equal(locationFromTags({ GPSLatitude: -33.86, GPSLongitude: 151.21 }).latitude, -33.86);
});

test('video ISO 6709 handles iPhone decimal, altitude, DDMM and DDMMSS', () => {
  assert.deepEqual(iso6709('+28.6139+077.2090/'), { latitude: 28.6139, longitude: 77.209 });
  assert.deepEqual(iso6709('-33.8600+151.2100+005.5/'), { latitude: -33.86, longitude: 151.21 });
  assert.deepEqual(iso6709('+2830.00+07715.00/'), { latitude: 28.5, longitude: 77.25 });
  assert.deepEqual(iso6709('+283000.00-0771500.00/'), { latitude: 28.5, longitude: -77.25 });
  for (const bad of ['hello', '+91.0+077.0/', '+2860.0+07715.0/', '28.6,77.2', '+28.6/']) assert.equal(iso6709(bad), null);
  for (const key of ['QuickTime:GPSCoordinates', 'Keys:GPSCoordinates', 'UserData:LocationISO6709']) assert.equal(locationFromTags({ [key]: '+28.6139+077.2090/' }).source, 'video');
  const p = locationFromTags({ 'QuickTime:GPSCoordinates': '-33.86 151.21' });
  assert.equal(p.latitude, -33.86); assert.equal(p.longitude, 151.21);
});

test('IPTC textual locations are retained without inventing coordinates', () => {
  const l = locationFromTags({ 'IPTC:City': 'New Delhi', 'IPTC:Province-State': 'Delhi', 'IPTC:Country-PrimaryLocationName': 'India' });
  assert.equal(l.name, 'New Delhi, Delhi, India'); assert.equal(l.latitude, undefined); assert.equal(l.source, 'iptc');
});

test('no dates, filenames, IPs or unrelated numbers are mistaken for location', () => {
  assert.equal(locationFromTags({ DateTimeOriginal: '2024:03:15 12:00:00', FileName: 'Delhi_20240315.jpg', IP: '1.2.3.4' }), null);
  assert.equal(locationFromTags({ GPSLatitude: 28 }), null);
  assert.equal(locationFromTags({ GPSLatitude: 1000, GPSLongitude: 77 }), null);
});

test('sidecar prioritizes original GPS and ignores Google zero placeholder objects', () => {
  const l = locationFromSidecar({ geoDataExif: { latitude: 0, longitude: 0 }, geoData: { latitude: 28.6, longitude: 77.2 }, photoTakenTime: { timestamp: '0' } });
  assert.equal(l.source, 'sidecar'); assert.equal(l.latitude, 28.6);
  assert.equal(locationFromSidecar({ geoData: { latitude: 0, longitude: 0 } }), null);
  assert.equal(locationFromSidecar({ geoData: { latitude: null, longitude: null } }), null);
});

test('normalization bounds input, marks AI as suggested, and supports manual text or clearing', () => {
  assert.equal(normalizeLocation(null), null);
  assert.equal(normalizeLocation({}), null);
  assert.equal(normalizeLocation({ name: '  New Delhi  ', source: 'fake' }).source, 'manual');
  assert.equal(normalizeLocation({ name: 'Eiffel Tower', source: 'landmark', confidence: 'confirmed' }).confidence, 'suggested');
  assert.equal(normalizeLocation({ name: 'x'.repeat(600) }).name.length, 500);
  assert.equal(locationLabel({ latitude: 0, longitude: 0 }), '0.00000, 0.00000');
  assert.equal(locationKey({ name: 'Delhi' }), locationKey({ name: 'delhi' }));
});
