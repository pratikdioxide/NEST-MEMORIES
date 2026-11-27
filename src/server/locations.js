/* Shared, persistent queue for old media, browser/guest uploads and Telegram imports.
   Only location columns are updated here. Dates, captions and album membership are never touched. */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { Readable, Writable } from 'stream';
import { pipeline } from 'stream/promises';
import { query, tx, dbConfigured } from './db';
import { streamRange, getDocInfo, telegramConfigured } from './telegram';
import { bumpVersion } from './library';
import { normalizeLocation } from '../core/location.mjs';
import { claimLocationJob, saveLocationJob } from './locationQueue.mjs';
import { readLocationFromDisk } from './locationMetadata.mjs';

const g = globalThis;
const state = (g.__nestLocations ||= { running: null, timer: null });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function timed(promise, ms) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Telegram metadata request timed out')), ms); })]); }
  finally { clearTimeout(timer); }
}
export const geocodingEnabled = () => process.env.LOCATION_GEOCODING !== 'off';
export const landmarksEnabled = () => process.env.LOCATION_LANDMARKS === 'on' && Boolean(process.env.GOOGLE_VISION_API_KEY);

export async function reverseGeocode(location) {
  if (!geocodingEnabled() || location.latitude == null || location.name) return location;
  const key = `${location.latitude.toFixed(5)},${location.longitude.toFixed(5)}`;
  // A transaction-scoped lock serializes ALL Nominatim requests, even across instances.
  const name = await tx(async (c) => {
    await c.query('select pg_advisory_xact_lock(62819421)');
    const cached = await c.query("select name from location_cache where key = $1 and updated_at > now() - interval '180 days'", [key]);
    if (cached.rows[0]) return cached.rows[0].name;
    const last = await c.query("select value from tg_sync where key = 'location_geocode_last'");
    await sleep(Math.max(0, 1100 - (Date.now() - Number(last.rows[0]?.value || 0))));
    // Record before requesting, including failures, to respect the global request limit.
    await c.query("insert into tg_sync (key,value) values ('location_geocode_last',$1) on conflict (key) do update set value = excluded.value", [String(Date.now())]);
    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.search = new URLSearchParams({ format: 'jsonv2', lat: String(location.latitude), lon: String(location.longitude), zoom: '14', 'accept-language': 'en' }).toString();
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': process.env.LOCATION_USER_AGENT || 'NestMemories/2.0 (https://github.com/pratikdioxide/NEST-MEMORIES)' },
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) {
        // Commit the rate-limit timestamp even when the provider rejects the request.
        return { error: `Geocoding HTTP ${response.status}` };
      }
      const result = await response.json();
      const label = typeof result.display_name === 'string' ? result.display_name.slice(0, 500) : '';
      await c.query('insert into location_cache (key,name) values ($1,$2) on conflict (key) do update set name = excluded.name, updated_at = now()', [key, label]);
      return label;
    } catch (_) { return { error: 'Reverse geocoding service is unavailable' }; }
  });
  if (name?.error) throw new Error(name.error);
  return name ? { ...location, name } : location;
}

async function downloadOriginal(row, destination) {
  const info = await timed(getDocInfo(Number(row.tg_msg_id)), 30000);
  if (!info?.size) throw new Error('Original is unavailable');
  const max = Math.min(2 * 1024 ** 3, Number(process.env.LOCATION_MAX_BYTES) || 2 * 1024 ** 3);
  if (info.size > max) throw new Error('Original exceeds LOCATION_MAX_BYTES');
  const signal = AbortSignal.timeout(180000);
  let received = 0;
  async function* chunks() {
    for await (const chunk of streamRange(Number(row.tg_msg_id), 0, info.size - 1)) {
      signal.throwIfAborted();
      received += chunk.length;
      if (received > max) throw new Error('Original exceeds limit');
      yield chunk;
    }
  }
  await pipeline(Readable.from(chunks()), fs.createWriteStream(destination), { signal });
  if (received !== info.size) throw new Error('Incomplete original');
}

/* Opt-in only: a small preview, never the whole original, goes to Google Vision.
   Recognized landmarks are SUGGESTIONS, never evidence or a confirmed capture location. */
async function landmarkSuggestion(row) {
  if (!landmarksEnabled() || !row.thumb_msg_id) return null;
  const id = Number(row.thumb_msg_id);
  const info = await timed(getDocInfo(id), 30000);
  if (!info?.size || info.size > 2 * 1024 ** 2) return null;
  const parts = [];
  let received = 0;
  await pipeline(Readable.from(streamRange(id, 0, info.size - 1)), new Writable({ write(chunk, _, done) {
    received += chunk.length;
    if (received > 2 * 1024 ** 2) { done(new Error('Preview too large')); return; }
    parts.push(Buffer.from(chunk)); done();
  } }), { signal: AbortSignal.timeout(45000) });
  if (received !== info.size) throw new Error('Incomplete preview');
  const response = await fetch(`https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(process.env.GOOGLE_VISION_API_KEY)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ requests: [{ image: { content: Buffer.concat(parts).toString('base64') }, features: [{ type: 'LANDMARK_DETECTION', maxResults: 3 }] }] }),
  });
  if (!response.ok) throw new Error(`Landmark service HTTP ${response.status}`);
  const result = await response.json();
  if (result.responses?.[0]?.error) throw new Error('Landmark service rejected the preview');
  for (const hit of result.responses?.[0]?.landmarkAnnotations || []) {
    if (hit.score < 0.8) continue;
    const point = hit.locations?.[0]?.latLng;
    const loc = normalizeLocation({ latitude: point?.latitude, longitude: point?.longitude, name: hit.description, source: 'landmark' });
    if (loc) return loc;
  }
  return null;
}

async function processOne() {
  if (!dbConfigured() || !telegramConfigured() || process.env.LOCATION_WORKER === 'off') return;
  const paused = await query("select value from tg_sync where key = 'location_paused'");
  if (paused.rows[0]?.value === 'yes') { state.nextPollAt = Date.now() + 60000; return; }
  const lease = randomUUID();
  const row = await claimLocationJob(query, lease);
  if (!row) { state.nextPollAt = Date.now() + 60000; return; }
  let folder;
  const save = (sql, args = []) => saveLocationJob(query, row.id, lease, sql, args);
  try {
    let location = normalizeLocation(row.location);
    if (!location) {
      folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'nest-location-'));
      const ext = path.extname(row.name || '').replace(/[^.a-z0-9]/gi, '').slice(0, 12);
      const original = path.join(folder, `original${ext}`);
      await downloadOriginal(row, original);
      location = await readLocationFromDisk(original);
    }
    // Keep extracted coordinates even if an external service temporarily fails.
    if (location) await save('location = $3::jsonb', [JSON.stringify(location)]);
    if (!location) location = await landmarkSuggestion(row);
    if (location) {
      await save('location = $3::jsonb', [JSON.stringify(location)]);
      location = await reverseGeocode(location);
    }
    const result = await save('location = $3::jsonb, location_status = $4, location_checked_at = now(), location_error = null, location_retry_at = null, location_lease = null', [JSON.stringify(location), location ? (location.source === 'manual' ? 'manual' : 'found') : 'unknown']);
    if (result.rowCount) await bumpVersion();
  } catch (e) {
    console.warn('[location] item', row.id, 'failed:', e.message);
    await save("location_status = 'error', location_checked_at = now(), location_error = $3, location_retry_at = now() + interval '15 minutes', location_lease = null", ['Could not finish reading metadata or contacting a location service. Retry after checking server logs.']);
    await bumpVersion();
  } finally {
    if (folder) await fs.promises.rm(folder, { recursive: true, force: true });
  }
}

export function locationTick() {
  if (Date.now() < (state.nextPollAt || 0)) return state.running;
  if (!state.running) state.running = processOne().catch((e) => console.warn('[location] worker:', e.message)).finally(() => { state.running = null; });
  return state.running;
}
export function startLocationWorker() {
  if (!dbConfigured() || !telegramConfigured() || process.env.LOCATION_WORKER === 'off') return;
  state.nextPollAt = 0;
  locationTick();
  if (state.timer) return;
  state.timer = setInterval(locationTick, 5000);
  state.timer.unref?.();
}
export async function locationStats() {
  const [counts, paused] = await Promise.all([
    query('select location_status as status, count(*)::int as count from photos group by location_status'),
    query("select value from tg_sync where key = 'location_paused'"),
  ]);
  return {
    counts: Object.fromEntries(counts.rows.map((r) => [r.status, r.count])), paused: paused.rows[0]?.value === 'yes',
    workerEnabled: process.env.LOCATION_WORKER !== 'off', configured: telegramConfigured(),
    geocoding: geocodingEnabled(), landmarks: landmarksEnabled(),
  };
}
