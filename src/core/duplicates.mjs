/* Duplicate photo & video detection for Settings → Storage.
   Pure, deterministic, works directly on the already-loaded library (so Private Vault items are never included). */

const GENERIC_STEMS = new Set([
  'image', 'img', 'photo', 'pic', 'picture', 'video', 'vid', 'clip', 'movie', 'media', 'file', 'untitled', 'download',
]);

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

/* Union-Find helper to cleanly merge overlapping duplicate matches into disjoint groups. */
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

/* Finds duplicate photo and video groups across the library.
   Returns { groups, ignoredCount, summary: { totalGroups, totalExtraCopies, photoGroups, videoGroups, totalReclaimableBytes } }. */
export function findDuplicateGroups(photos = [], opts = {}) {
  const { albums = [], favPhotos = [], commentCount = null, canDelete = null, ignoredKeys = null } = opts;
  const list = Array.isArray(photos) ? photos : [];
  if (list.length < 2) {
    return {
      groups: [],
      ignoredCount: 0,
      summary: { totalGroups: 0, totalExtraCopies: 0, photoGroups: 0, videoGroups: 0, totalReclaimableBytes: 0 },
    };
  }

  const albumMap = opts.albumMap instanceof Map ? opts.albumMap : new Map(albums.map((a) => [a.id, a]));
  const favSet = favPhotos instanceof Set ? favPhotos : new Set(favPhotos || []);
  const ignored = ignoredKeys instanceof Set ? ignoredKeys : new Set(ignoredKeys || []);

  const uf = createUnionFind(list.length);
  const edgeMeta = new Map(); // pair key -> { tier: 'exact'|'likely', reason: string }

  const link = (i, j, tier, reason) => {
    uf.union(i, j);
    const k = i < j ? `${i}:${j}` : `${j}:${i}`;
    const cur = edgeMeta.get(k);
    if (!cur || (cur.tier !== 'exact' && tier === 'exact')) {
      edgeMeta.set(k, { tier, reason });
    }
  };

  // Index 1: Exact file size + dimensions (strongest signal — works even when renamed)
  const bySizeDims = new Map();
  // Index 2: Exact normalized filename + file size (handles missing dimensions or rotated copies)
  const byNameSize = new Map();
  // Index 3: Exact capture second + normalized filename (handles re-encoded/compressed copies)
  const byTimeName = new Map();
  // Index 4: Exact capture second + resolution (handles renamed re-encoded copies taken at identical second)
  const byTimeDims = new Map();

  const addBucket = (map, key, idx) => {
    let arr = map.get(key);
    if (!arr) { arr = []; map.set(key, arr); }
    arr.push(idx);
  };

  for (let i = 0; i < list.length; i += 1) {
    const p = list[i];
    const kind = p.kind === 'video' ? 'video' : 'image';
    const size = Number(p.size) || 0;
    const w = Number(p.w) || 0;
    const h = Number(p.h) || 0;
    const norm = normalizeMediaName(p.name);
    const stem = stemOf(norm);
    const sec = exactSecondOf(p.takenAt);

    if (size > 0 && w > 1 && h > 1) {
      addBucket(bySizeDims, `${kind}|${size}|${w}x${h}`, i);
    }
    if (size > 0 && norm) {
      addBucket(byNameSize, `${kind}|${norm}|${size}`, i);
    }
    if (sec && norm && stem.length >= 4 && !GENERIC_STEMS.has(stem)) {
      addBucket(byTimeName, `${kind}|${sec}|${norm}`, i);
    }
    if (sec && w > 1 && h > 1) {
      addBucket(byTimeDims, `${kind}|${sec}|${w}x${h}`, i);
    }
  }

  // Link buckets
  for (const idxs of bySizeDims.values()) {
    if (idxs.length < 2) continue;
    for (let a = 0; a < idxs.length; a += 1) {
      for (let b = a + 1; b < idxs.length; b += 1) {
        const pa = list[idxs[a]];
        const pb = list[idxs[b]];
        if (pa.kind === 'video' && !durationsCompatible(pa, pb, 1.5)) continue;
        const reason = pa.kind === 'video'
          ? 'Identical file size, resolution & length'
          : 'Identical file size and resolution';
        link(idxs[a], idxs[b], 'exact', reason);
      }
    }
  }

  for (const idxs of byNameSize.values()) {
    if (idxs.length < 2) continue;
    for (let a = 0; a < idxs.length; a += 1) {
      for (let b = a + 1; b < idxs.length; b += 1) {
        const pa = list[idxs[a]];
        const pb = list[idxs[b]];
        if (pa.kind === 'video' && !durationsCompatible(pa, pb, 1.5)) continue;
        link(idxs[a], idxs[b], 'exact', 'Same filename and exact file size');
      }
    }
  }

  for (const idxs of byTimeName.values()) {
    if (idxs.length < 2) continue;
    for (let a = 0; a < idxs.length; a += 1) {
      for (let b = a + 1; b < idxs.length; b += 1) {
        const pa = list[idxs[a]];
        const pb = list[idxs[b]];
        if (pa.kind === 'video' && !durationsCompatible(pa, pb, 1.5)) continue;
        link(idxs[a], idxs[b], 'likely', 'Same capture time and filename');
      }
    }
  }

  for (const idxs of byTimeDims.values()) {
    if (idxs.length < 2) continue;
    for (let a = 0; a < idxs.length; a += 1) {
      for (let b = a + 1; b < idxs.length; b += 1) {
        const pa = list[idxs[a]];
        const pb = list[idxs[b]];
        if (pa.kind === 'video' && !durationsCompatible(pa, pb, 1.0)) continue;
        link(idxs[a], idxs[b], 'likely', 'Same capture time and resolution');
      }
    }
  }

  // Collect components
  const compIndices = new Map();
  for (let i = 0; i < list.length; i += 1) {
    const r = uf.find(i);
    let arr = compIndices.get(r);
    if (!arr) { arr = []; compIndices.set(r, arr); }
    arr.push(i);
  }

  const groups = [];
  let ignoredCount = 0;

  for (const idxs of compIndices.values()) {
    if (idxs.length < 2) continue;
    const rawItems = idxs.map((i) => list[i]);

    // Check if the user can delete at least 1 item in this group
    const deletableCount = canDelete
      ? rawItems.filter((p) => Boolean(canDelete(p))).length
      : rawItems.length;
    if (deletableCount < 1) continue;

    // Group key based on sorted member IDs so adding a new copy re-surfaces an ignored group
    const key = `dup:${rawItems.map((p) => p.id).sort().join('|')}`;
    if (ignored.has(key)) {
      ignoredCount += 1;
      continue;
    }

    // Determine strongest match reason inside this component
    let matchType = 'likely';
    let reason = 'Same capture time and resolution';
    for (let a = 0; a < idxs.length; a += 1) {
      for (let b = a + 1; b < idxs.length; b += 1) {
        const i = idxs[a], j = idxs[b];
        const m = edgeMeta.get(i < j ? `${i}:${j}` : `${j}:${i}`);
        if (!m) continue;
        if (m.tier === 'exact') {
          matchType = 'exact';
          reason = m.reason;
          break;
        }
        reason = m.reason;
      }
      if (matchType === 'exact') break;
    }

    const recommendedId = pickRecommendedCopy(rawItems, { albumMap, favSet, commentCount, canDelete });
    // Put recommended copy first, then sort remaining by size desc / date asc / id
    const items = [...rawItems].sort((a, b) => {
      if (a.id === recommendedId) return -1;
      if (b.id === recommendedId) return 1;
      return (Number(b.size) || 0) - (Number(a.size) || 0) || String(a.id).localeCompare(String(b.id));
    });

    const removableDefault = items.filter((p) => p.id !== recommendedId && (!canDelete || canDelete(p)));
    const reclaimableBytes = removableDefault.reduce((sum, p) => sum + (Number(p.size) || 0), 0);
    const kind = items[0].kind === 'video' ? 'video' : 'image';

    groups.push({
      key,
      kind,
      matchType,
      reason,
      items,
      recommendedId,
      reclaimableBytes,
    });
  }

  // Sort groups: exact matches first, then largest reclaimable space first
  groups.sort((a, b) => {
    if (a.matchType !== b.matchType) return a.matchType === 'exact' ? -1 : 1;
    if (b.reclaimableBytes !== a.reclaimableBytes) return b.reclaimableBytes - a.reclaimableBytes;
    return b.items.length - a.items.length || a.key.localeCompare(b.key);
  });

  const summary = {
    totalGroups: groups.length,
    totalExtraCopies: groups.reduce((s, g) => s + (g.items.length - 1), 0),
    photoGroups: groups.filter((g) => g.kind === 'image').length,
    videoGroups: groups.filter((g) => g.kind === 'video').length,
    totalReclaimableBytes: groups.reduce((s, g) => s + g.reclaimableBytes, 0),
  };

  return { groups, ignoredCount, summary };
}
