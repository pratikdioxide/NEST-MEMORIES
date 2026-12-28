/* Background server-side face detection worker (runs on Render / worker role or all-in-one server).
   Automatically detects & groups faces for newly added photos (and videos with thumbnails)
   for every user who has Auto face detection turned ON in Settings.
   Tracks live status in globalThis.__nestFaces so /api/worker/status & Circles page show progress. */
import { dbConfigured } from './db.js';
import { listAutoFaceUsers } from './faceSetting.js';
import { findNextUnscannedPhoto, scanPhotoRowOnServer } from './faceEngineServer.js';

const g = globalThis;
const ST = (g.__nestFaces = g.__nestFaces || {
  started: false,
  timer: null,
  busy: false,
  current: null,
  lastError: null,
  failed: {}, // `${userId}:${photoId}` -> count
});

const GAP_MS = 1200;
const IDLE_MS = 35000;
const WATCH_MS = 15000;
const MAX_FAILS = 2;

function schedule(ms) {
  if (ST.timer) clearTimeout(ST.timer);
  ST.timer = setTimeout(tick, ms);
  ST.timer.unref?.();
}

function wake(ms = 1200) {
  if (ST.timer) { clearTimeout(ST.timer); ST.timer = null; }
  schedule(ms);
}

async function tick() {
  ST.timer = null;
  if (ST.busy) return schedule(IDLE_MS);
  let delay = IDLE_MS;
  try {
    if (!dbConfigured()) return schedule(IDLE_MS);
    if (Date.now() - (globalThis.__nestLastStream || 0) < WATCH_MS) return schedule(WATCH_MS);
    // Let heavy ffmpeg video encoding finish first
    if (globalThis.__nestSprites?.busy || globalThis.__nestThumbs?.busy) return schedule(5000);

    const activeUsers = await listAutoFaceUsers();
    if (!activeUsers.length) return schedule(IDLE_MS);

    let chosenUser = null;
    let chosenRow = null;
    for (const u of activeUsers) {
      const candidate = await findNextUnscannedPhoto(u);
      if (!candidate) continue;
      const failKey = `${u}:${candidate.id}`;
      if ((ST.failed[failKey] || 0) >= MAX_FAILS) continue;
      chosenUser = u;
      chosenRow = candidate;
      break;
    }
    if (!chosenRow || !chosenUser) return schedule(IDLE_MS);

    ST.busy = true;
    ST.current = {
      userId: chosenUser,
      id: chosenRow.id,
      name: chosenRow.name || chosenRow.id,
      stage: 'detecting',
      startedAt: Date.now(),
    };
    const failKey = `${chosenUser}:${chosenRow.id}`;
    try {
      const res = await scanPhotoRowOnServer(chosenUser, chosenRow);
      if (res?.ok) {
        delete ST.failed[failKey];
        ST.lastError = null;
        delay = GAP_MS;
      } else {
        ST.failed[failKey] = (ST.failed[failKey] || 0) + 1;
        delay = GAP_MS * 2;
      }
    } catch (e) {
      ST.failed[failKey] = (ST.failed[failKey] || 0) + 1;
      ST.lastError = `${chosenRow.name || chosenRow.id}: ${String(e?.message || e).slice(0, 160)}`;
      console.warn('[faceWorker] scan failed:', ST.lastError);
      delay = GAP_MS * 3;
    }
  } catch (e) {
    ST.lastError = String(e?.message || e).slice(0, 160);
    delay = IDLE_MS;
  } finally {
    ST.busy = false;
    ST.current = null;
  }
  schedule(delay);
}

export function wakeFaceWorkerForNew() {
  if (!ST.started) ST.started = true;
  if (!ST.busy) wake(1500);
}

export function startFaceWorker() {
  if (ST.started) return;
  ST.started = true;
  schedule(18000);
}

export function faceWorkerStatus() {
  return {
    started: Boolean(ST.started),
    busy: Boolean(ST.busy),
    current: ST.busy && ST.current ? { ...ST.current } : null,
    lastError: ST.lastError || null,
  };
}
