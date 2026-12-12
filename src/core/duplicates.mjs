/* Duplicate photo & video detection for Settings → Storage.
   Pure, deterministic, works directly on the already-loaded library (so Private Vault items are never included).

   Three strict tiers, and a copy is never in more than one group:
     exact   – byte-for-byte the same file: identical size + resolution (+ length for videos), or same filename + identical size.
     likely  – same capture second AND same filename (a re-encoded / re-sized copy).
     similar – (optional "deep scan") the pictures LOOK the same, by visual fingerprint.
   Groups are never chained: every member of an exact group shares the very same file size, and a likely / similar group is only formed
   from copies that are all close to each other. Same capture time or same resolution alone is NOT a duplicate — batch uploads share both. */
import { hammingFine, hammingParsed, isInformative, parseFine, parseHash } from './similarity.mjs';

const GENERIC_STEMS = new Set([
  'image', 'img', 'photo', 'pic', 'picture', 'video', 'vid', 'clip', 'movie', 'media', 'file', 'untitled', 'download',
]);

/* "Similar" is deliberately strict: it needs the fine 256-bit fingerprint, and photos with the very same pixel size
   (a burst of shots from one phone) must be almost bit-for-bit alike, because they are far more likely different shots than copies. */
export const SIMILAR_SAME_SIZE = { coarse: 1, fine: 3 }; // max differing bits (of 64 / of 256) when both have the same pixel size
export const SIMILAR_RESIZED = { coarse: 3, fine: 10 }; // when the pixel sizes differ (a resized copy)
export const SIMILAR_MAX_TIME_GAP_S = 2; // copies keep their capture time; shots taken further apart are different photos
const VETO_EXACT_BITS = 14; // if two "exact" candidates were fingerprinted and look clearly different, they are not duplicates
const VETO_LIKELY_BITS = 18;

/* Normalizes a filename so copies like "IMG_1234 (1).JPG" and "img_1234 - copy.jpeg" produce the same stem+ext. */
export function normalizeMediaName(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  const dot = s.lastIndexOf('.');
  let stem = dot > 0 ? s.slice(0, dot) : s;
  let ext = dot > 0 ? s.slice(dot + 1) : '';
  if (ext === 'jpeg') ext = 'jpg';
  if (ext === 'tiff') ext = 'tif';

  // Strip common duplicate/copy suffixes repeatedly from the end of the stem:
  // " (1)", " (2)", " - copy", " copy", " copy 2", "_copy", "-copy"
  let prev = '';
  while (stem !== prev) {
    prev = stem;
    stem = stem
      .replace(/\s*\(\d{1,3}\)\s*$/i, '')
      .replace(/[\s_-]+copy(?:\s*\d{1,3})?\s*$/i, '')
      .trim();
  }
  return ext ? `${stem}.${ext}` : stem;
}

function stemOf(normName) {
  if (!normName) return '';
  const dot = normName.lastIndexOf('.');
  return dot > 0 ? normName.slice(0, dot) : normName;
}

/* Full timestamp to the second (ignoring midnight/noon placeholder times used for date-only entries). */
function exactSecondOf(iso) {
  const s = String(iso || '').trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})/);
  if (!m) return '';
  const sec = m[1];
  const time = sec.slice(11);
  if (time === '00:00:00' || time === '12:00:00') return '';
  return sec;
}

function durationsCompatible(a, b, tol = 1.5) {
  const da = Number(a.duration) || 0;
  const db = Number(b.duration) || 0;
  if (da <= 0 || db <= 0) return true;
  return Math.abs(da - db) <= tol;
}

function aspectCompatible(a, b, tol = 0.06) {
  const ra = (Number(a.w) || 0) / (Number(a.h) || 1);
  const rb = (Number(b.w) || 0) / (Number(b.h) || 1);
  if (!(ra > 0) || !(rb > 0)) return true;
  return Math.abs(ra - rb) / Math.max(ra, rb) <= tol;
}

/* Score each copy in a duplicate group to recommend the best single copy to keep. */
export function pickRecommendedCopy(items, ctx = {}) {
  const { albumMap, favSet, commentCount, canDelete } = ctx;
  const maxSize = Math.max(0, ...items.map((p) => Number(p.size) || 0));
  const maxPixels = Math.max(0, ...items.map((p) => (Number(p.w) || 0) * (Number(p.h) || 0)));

  const score = (p) => {
    let sc = 0;
    const deletable = canDelete ? Boolean(canDelete(p)) : true;
    if (!deletable) sc += 1000; // Must keep if current user cannot delete this copy

    const al = p.albumId ? albumMap?.get(p.albumId) : null;
    if (al?.type === 'event') sc += 32;
    else if (al?.type === 'day') sc += 18;

    const px = (Number(p.w) || 0) * (Number(p.h) || 0);
    if (maxPixels > 0 && px === maxPixels) sc += 24;
    else if (maxPixels > 0) sc += Math.round((px / maxPixels) * 18);

    const sz = Number(p.size) || 0;
    if (maxSize > 0 && sz === maxSize) sc += 16;
    else if (maxSize > 0) sc += Math.round((sz / maxSize) * 12);

    if (favSet?.has(p.id)) sc += 20;
    if (String(p.caption || '').trim()) sc += 14;
    if ((commentCount?.get(`photo:${p.id}`) || 0) > 0) sc += 12;
    if (p.th || p.thumb) sc += 4;
    return sc;
  };

  const ranked = [...items].sort((a, b) => {
    const diff = score(b) - score(a);
    if (diff !== 0) return diff;
    // Prefer cleaner filename (without copy suffix)
    const aHasCopy = normalizeMediaName(a.name) !== String(a.name || '').trim().toLowerCase() ? 1 : 0;
    const bHasCopy = normalizeMediaName(b.name) !== String(b.name || '').trim().toLowerCase() ? 1 : 0;
    if (aHasCopy !== bHasCopy) return aHasCopy - bHasCopy;
    // Deterministic oldest / id tie-breaker
    return String(a.id).localeCompare(String(b.id));
  });
  return ranked[0]?.id || null;
}

function createUnionFind(n) {
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x) => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let c = x;
    while (parent[c] !== r) {
      const next = parent[c];
      parent[c] = r;
      c = next;
    }
    return r;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };
  return { find, union };
}

const EMPTY = () => ({
  groups: [],
  ignoredCount: 0,
  summary: {
    totalGroups: 0, totalExtraCopies: 0, photoGroups: 0, videoGroups: 0, totalReclaimableBytes: 0,
    exactGroups: 0, likelyGroups: 0, similarGroups: 0,
  },
});

/* Finds duplicate photo and video groups across the library.
   opts.visualHashes: optional Map(photoId -> 16-hex fingerprint) from the deep scan. Used to (a) reject metadata matches whose pictures look
   clearly different and (b) find "similar" copies that metadata cannot see.
   Returns { groups, ignoredCount, summary }. Each group: { key, kind, matchType: 'exact'|'likely'|'similar', reason, items, recommendedId, reclaimableBytes }. */
export function findDuplicateGroups(photos = [], opts = {}) {
  const { albums = [], favPhotos = [], commentCount = null, canDelete = null, ignoredKeys = null } = opts;
  const list = Array.isArray(photos) ? photos : [];
  if (list.length < 2) return EMPTY();

  const albumMap = opts.albumMap instanceof Map ? opts.albumMap : new Map(albums.map((a) => [a.id, a]));
  const favSet = favPhotos instanceof Set ? favPhotos : new Set(favPhotos || []);
  const ignored = ignoredKeys instanceof Set ? ignoredKeys : new Set(ignoredKeys || []);
  const hashMap = opts.visualHashes instanceof Map ? opts.visualHashes : null;

  // Parsed fingerprints, by list index
  const fp = new Array(list.length).fill(null);
  if (hashMap) {
    for (let i = 0; i < list.length; i += 1) fp[i] = parseHash(hashMap.get(list[i].id));
  }
  const fine = new Array(list.length).fill(null);
  if (hashMap) for (let i = 0; i < list.length; i += 1) fine[i] = parseFine(hashMap.get(list[i].id));
  const looksDifferent = (i, j, limit) => Boolean(fp[i] && fp[j] && hammingParsed(fp[i], fp[j]) > limit);

  const addBucket = (map, key, idx) => {
    let arr = map.get(key);
    if (!arr) { arr = []; map.set(key, arr); }
    arr.push(idx);
  };

  const taken = new Set(); // list indexes already placed in a group
  const rawGroups = []; // { idxs, matchType, reason }

  /* Turns buckets of mutually-matching items into groups. Every bucket member shares the same key, so nothing is chained. */
  const flushBuckets = (buckets, matchType, reasonFor, veto, durTol) => {
    for (const idxsAll of buckets.values()) {
      if (idxsAll.length < 2) continue;
      const uf = createUnionFind(list.length);
      let any = false;
      for (let a = 0; a < idxsAll.length; a += 1) {
        for (let b = a + 1; b < idxsAll.length; b += 1) {
          const i = idxsAll[a];
          const j = idxsAll[b];
          if (taken.has(i) || taken.has(j)) continue;
          if (list[i].kind === 'video' && !durationsCompatible(list[i], list[j], durTol)) continue;
          if (looksDifferent(i, j, veto)) continue;
          uf.union(i, j);
          any = true;
        }
      }
      if (!any) continue;
      const comps = new Map();
      for (const i of idxsAll) {
        if (taken.has(i)) continue;
        const r = uf.find(i);
        let arr = comps.get(r);
        if (!arr) { arr = []; comps.set(r, arr); }
        arr.push(i);
      }
      for (const idxs of comps.values()) {
        if (idxs.length < 2) continue;
        idxs.forEach((i) => taken.add(i));
        rawGroups.push({ idxs, matchType, reason: reasonFor(list[idxs[0]]) });
      }
    }
  };

  /* ---- Tier 1: exact ---- */
  const bySizeDims = new Map();
  const byNameSize = new Map();
  for (let i = 0; i < list.length; i += 1) {
    const p = list[i];
    const kind = p.kind === 'video' ? 'video' : 'image';
    const size = Number(p.size) || 0;
    const w = Number(p.w) || 0;
    const h = Number(p.h) || 0;
    const norm = normalizeMediaName(p.name);
    if (size > 0 && w > 1 && h > 1) addBucket(bySizeDims, `${kind}|${size}|${w}x${h}`, i);
    if (size > 0 && norm) addBucket(byNameSize, `${kind}|${norm}|${size}`, i);
  }
  flushBuckets(
    bySizeDims, 'exact',
    (p) => (p.kind === 'video' ? 'Identical file size, resolution & length' : 'Identical file size and resolution'),
    VETO_EXACT_BITS, 1.5,
  );
  flushBuckets(byNameSize, 'exact', () => 'Same filename and exact file size', VETO_EXACT_BITS, 1.5);

  /* ---- Tier 2: likely (same capture second + same filename) ---- */
  const byTimeName = new Map();
  for (let i = 0; i < list.length; i += 1) {
    if (taken.has(i)) continue;
    const p = list[i];
    const kind = p.kind === 'video' ? 'video' : 'image';
    const norm = normalizeMediaName(p.name);
    const stem = stemOf(norm);
    const sec = exactSecondOf(p.takenAt);
    if (sec && norm && stem.length >= 4 && !GENERIC_STEMS.has(stem)) addBucket(byTimeName, `${kind}|${sec}|${norm}`, i);
  }
  flushBuckets(byTimeName, 'likely', () => 'Same capture time and filename', VETO_LIKELY_BITS, 1.5);

  const similarPair = (p, q, i, j) => {
    if (!aspectCompatible(p, q, 0.02)) return false;
    if (p.kind === 'video' && !durationsCompatible(p, q, 1.5)) return false;
    const ta = Date.parse(p.takenAt);
    const tb = Date.parse(q.takenAt);
    if (Number.isFinite(ta) && Number.isFinite(tb) && Math.abs(ta - tb) / 1000 > SIMILAR_MAX_TIME_GAP_S) return false;
    const sameSize = Number(p.w) === Number(q.w) && Number(p.h) === Number(q.h);
    const lim = sameSize ? SIMILAR_SAME_SIZE : SIMILAR_RESIZED;
    return hammingParsed(fp[i], fp[j]) <= lim.coarse && hammingFine(fine[i], fine[j]) <= lim.fine;
  };

  /* ---- Tier 3: similar (deep scan; complete-linkage so one odd member can never drag in unrelated pictures) ---- */
  if (hashMap) {
    const clusters = []; // { idxs, kind }
    const order = [];
    for (let i = 0; i < list.length; i += 1) {
      if (taken.has(i) || !fp[i] || !fine[i] || !isInformative(hashMap.get(list[i].id))) continue;
      order.push(i);
    }
    order.sort((a, b) => String(list[a].id).localeCompare(String(list[b].id)));
    for (const i of order) {
      const p = list[i];
      const kind = p.kind === 'video' ? 'video' : 'image';
      let placed = false;
      for (const c of clusters) {
        if (c.kind !== kind) continue;
        let ok = true;
        for (const j of c.idxs) {
          const q = list[j];
          if (!similarPair(p, q, i, j)) {
            ok = false;
            break;
          }
        }
        if (ok) { c.idxs.push(i); placed = true; break; }
      }
      if (!placed) clusters.push({ idxs: [i], kind });
    }
    for (const c of clusters) {
      if (c.idxs.length < 2) continue;
      c.idxs.forEach((i) => taken.add(i));
      rawGroups.push({ idxs: c.idxs, matchType: 'similar', reason: 'Pictures look the same (re-saved or resized copy)' });
    }
  }

  /* ---- Build the result ---- */
  const groups = [];
  let ignoredCount = 0;

  for (const rg of rawGroups) {
    const rawItems = rg.idxs.map((i) => list[i]);

    // The user must be able to delete at least 1 item in this group
    const deletableCount = canDelete ? rawItems.filter((p) => Boolean(canDelete(p))).length : rawItems.length;
    if (deletableCount < 1) continue;

    // Group key based on sorted member IDs so adding a new copy re-surfaces an ignored group
    const key = `dup:${rawItems.map((p) => p.id).sort().join('|')}`;
    if (ignored.has(key)) {
      ignoredCount += 1;
      continue;
    }

    const recommendedId = pickRecommendedCopy(rawItems, { albumMap, favSet, commentCount, canDelete });
    // Recommended copy first, then remaining by size desc / id
    const items = [...rawItems].sort((a, b) => {
      if (a.id === recommendedId) return -1;
      if (b.id === recommendedId) return 1;
      return (Number(b.size) || 0) - (Number(a.size) || 0) || String(a.id).localeCompare(String(b.id));
    });

    const removableDefault = items.filter((p) => p.id !== recommendedId && (!canDelete || canDelete(p)));
    const reclaimableBytes = removableDefault.reduce((sum, p) => sum + (Number(p.size) || 0), 0);

    groups.push({
      key,
      kind: items[0].kind === 'video' ? 'video' : 'image',
      matchType: rg.matchType,
      reason: rg.reason,
      items,
      recommendedId,
      reclaimableBytes,
    });
  }

  const rank = { exact: 0, likely: 1, similar: 2 };
  groups.sort((a, b) => {
    if (a.matchType !== b.matchType) return rank[a.matchType] - rank[b.matchType];
    if (b.reclaimableBytes !== a.reclaimableBytes) return b.reclaimableBytes - a.reclaimableBytes;
    return b.items.length - a.items.length || a.key.localeCompare(b.key);
  });

  const summary = {
    totalGroups: groups.length,
    totalExtraCopies: groups.reduce((s, g) => s + (g.items.length - 1), 0),
    photoGroups: groups.filter((g) => g.kind === 'image').length,
    videoGroups: groups.filter((g) => g.kind === 'video').length,
    totalReclaimableBytes: groups.reduce((s, g) => s + g.reclaimableBytes, 0),
    exactGroups: groups.filter((g) => g.matchType === 'exact').length,
    likelyGroups: groups.filter((g) => g.matchType === 'likely').length,
    similarGroups: groups.filter((g) => g.matchType === 'similar').length,
  };

  return { groups, ignoredCount, summary };
}
