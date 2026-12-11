/* Bounded in-memory LRU chunk cache for non-vaulted media streaming.
   Keeps hot MP4 headers (moov atoms) and recently watched 512 KB segments in RAM
   with strict memory caps and in-flight request deduplication so server load stays low. */

const g = globalThis;

const MAX_CACHE_BYTES = 64 * 1024 * 1024; // 64 MB hard cap across the process
const MAX_SINGLE_CHUNK = 1024 * 1024;     // never cache individual buffers > 1 MB
const CHUNK_TTL_MS = 10 * 60 * 1000;      // 10 minutes

const state = (g.__nestMediaCache = g.__nestMediaCache || {
  map: new Map(),      // key -> { buf: Buffer, ts: number, size: number }
  bytes: 0,
  inflight: new Map(), // key -> Promise<Buffer>
});

function makeKey(msgId, offset) {
  return `${msgId}:${offset}`;
}

function evictIfNeeded(incomingSize) {
  const now = Date.now();
  for (const [k, v] of state.map) {
    if (now - v.ts > CHUNK_TTL_MS) {
      state.map.delete(k);
      state.bytes = Math.max(0, state.bytes - v.size);
    } else {
      break; // insertion/LRU order
    }
  }
  while (state.bytes + incomingSize > MAX_CACHE_BYTES && state.map.size > 0) {
    const oldestKey = state.map.keys().next().value;
    const oldest = state.map.get(oldestKey);
    state.map.delete(oldestKey);
    state.bytes = Math.max(0, state.bytes - (oldest?.size || 0));
  }
}

export function getCachedChunk(msgId, offset) {
  const key = makeKey(msgId, offset);
  const hit = state.map.get(key);
  if (!hit) return null;
  if (Date.now() - hit.ts > CHUNK_TTL_MS) {
    state.map.delete(key);
    state.bytes = Math.max(0, state.bytes - hit.size);
    return null;
  }
  // Refresh LRU recency
  state.map.delete(key);
  hit.ts = Date.now();
  state.map.set(key, hit);
  return hit.buf;
}

export function setCachedChunk(msgId, offset, buf) {
  if (!buf || !buf.length || buf.length > MAX_SINGLE_CHUNK) return;
  const key = makeKey(msgId, offset);
  const existing = state.map.get(key);
  if (existing) {
    state.map.delete(key);
    state.bytes = Math.max(0, state.bytes - existing.size);
  }
  evictIfNeeded(buf.length);
  const copy = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  state.map.set(key, { buf: copy, ts: Date.now(), size: copy.length });
  state.bytes += copy.length;
}

/**
 * Deduplicate concurrent fetches for the exact same single aligned chunk.
 */
export async function getOrFetchChunk(msgId, offset, fetcher, { cacheable = true } = {}) {
  if (cacheable) {
    const hit = getCachedChunk(msgId, offset);
    if (hit) return hit;
  }
  const key = makeKey(msgId, offset);
  if (cacheable && state.inflight.has(key)) {
    return state.inflight.get(key);
  }
  const promise = Promise.resolve()
    .then(() => fetcher())
    .then((buf) => {
      if (cacheable && buf && buf.length) setCachedChunk(msgId, offset, buf);
      return buf;
    })
    .finally(() => {
      if (state.inflight.get(key) === promise) state.inflight.delete(key);
    });
  if (cacheable) state.inflight.set(key, promise);
  return promise;
}

export function clearMediaCache() {
  state.map.clear();
  state.inflight.clear();
  state.bytes = 0;
}

export function getMediaCacheStats() {
  return { entries: state.map.size, bytes: state.bytes, maxBytes: MAX_CACHE_BYTES };
}
