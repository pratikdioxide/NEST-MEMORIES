/* Pure helpers for Private Vault nested folders (folders, subfolders, Lobby partitioning, breadcrumbs & cycle checks).
   Shared safely by both server API routes and React client components. */

export const MAX_FOLDER_NAME = 80;

export function normalizeFolderName(raw) {
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_FOLDER_NAME);
}

/* Sort folders alphabetically (case-insensitive), falling back to createdAt/id. */
export function sortVaultFolders(folders) {
  return [...(Array.isArray(folders) ? folders : [])].sort((a, b) => {
    const cmp = String(a?.name || '').localeCompare(String(b?.name || ''), undefined, { sensitivity: 'base', numeric: true });
    if (cmp !== 0) return cmp;
    return String(a?.createdAt || a?.id || '').localeCompare(String(b?.createdAt || b?.id || ''));
  });
}

/* Returns true if moving `folderId` under `targetParentId` (null = Vault root) is valid and cycle-free. */
export function canMoveVaultFolder(folders, folderId, targetParentId) {
  const list = Array.isArray(folders) ? folders : [];
  const byId = new Map(list.map((f) => [f.id, f]));
  if (!folderId || !byId.has(folderId)) return false;
  const target = targetParentId || null;
  if (target === null) return true;
  if (target === folderId) return false;
  if (!byId.has(target)) return false;

  // Walk upward from target to ensure we never pass through folderId (which would create a cycle).
  const seen = new Set([folderId]);
  let cur = target;
  while (cur) {
    if (seen.has(cur)) return false;
    seen.add(cur);
    cur = byId.get(cur)?.parentId || null;
  }
  return true;
}

/* Returns a Set of `folderId` plus all its descendant folder IDs (cycle-safe). */
export function getDescendantIds(folders, folderId) {
  const list = Array.isArray(folders) ? folders : [];
  const childrenOf = new Map();
  for (const f of list) {
    const pid = f.parentId || null;
    if (!childrenOf.has(pid)) childrenOf.set(pid, []);
    childrenOf.get(pid).push(f.id);
  }
  const out = new Set();
  if (!folderId) return out;
  const stack = [folderId];
  while (stack.length) {
    const id = stack.pop();
    if (out.has(id)) continue;
    out.add(id);
    for (const childId of childrenOf.get(id) || []) {
      if (!out.has(childId)) stack.push(childId);
    }
  }
  return out;
}

/* Builds ordered breadcrumb array from Vault root down to `currentFolderId` (empty at Vault root). */
export function getBreadcrumbs(folders, currentFolderId) {
  if (!currentFolderId) return [];
  const byId = new Map((Array.isArray(folders) ? folders : []).map((f) => [f.id, f]));
  const chain = [];
  const seen = new Set();
  let cur = currentFolderId;
  while (cur && byId.has(cur) && !seen.has(cur)) {
    seen.add(cur);
    const f = byId.get(cur);
    chain.push(f);
    cur = f.parentId && byId.has(f.parentId) ? f.parentId : null;
  }
  chain.reverse();
  return chain;
}

/* Builds rich folder metadata (direct/recursive photo & subfolder counts and up to 4 cover previews per folder). */
export function buildVaultTree(folders, photos) {
  const list = sortVaultFolders(folders);
  const byId = new Map(list.map((f) => [f.id, f]));
  const childrenOf = new Map();
  const photosIn = new Map();

  for (const f of list) {
    const pid = f.parentId && byId.has(f.parentId) && f.parentId !== f.id ? f.parentId : null;
    if (!childrenOf.has(pid)) childrenOf.set(pid, []);
    childrenOf.get(pid).push(f);
  }

  for (const p of Array.isArray(photos) ? photos : []) {
    const fid = p.vaultFolderId && byId.has(p.vaultFolderId) ? p.vaultFolderId : null;
    if (!photosIn.has(fid)) photosIn.set(fid, []);
    photosIn.get(fid).push(p);
  }

  const statsCache = new Map();
  const computeStats = (folderId, visiting = new Set()) => {
    if (statsCache.has(folderId)) return statsCache.get(folderId);
    if (visiting.has(folderId)) {
      return { directPhotos: 0, totalPhotos: 0, directFolders: 0, totalFolders: 0, covers: [] };
    }
    visiting.add(folderId);
    const directItems = photosIn.get(folderId) || [];
    const directChildren = childrenOf.get(folderId) || [];
    let totalPhotos = directItems.length;
    let totalFolders = directChildren.length;
    const covers = directItems.slice(0, 4);

    for (const child of directChildren) {
      const cs = computeStats(child.id, visiting);
      totalPhotos += cs.totalPhotos;
      totalFolders += cs.totalFolders;
      if (covers.length < 4 && cs.covers.length) {
        for (const c of cs.covers) {
          if (covers.length >= 4) break;
          covers.push(c);
        }
      }
    }
    visiting.delete(folderId);

    const out = {
      directPhotos: directItems.length,
      totalPhotos,
      directFolders: directChildren.length,
      totalFolders,
      covers,
    };
    statsCache.set(folderId, out);
    return out;
  };

  for (const f of list) computeStats(f.id);

  return {
    byId,
    childrenOf,
    photosIn,
    statsOf: (id) => statsCache.get(id) || { directPhotos: 0, totalPhotos: 0, directFolders: 0, totalFolders: 0, covers: [] },
  };
}

/* Computes what to display at `currentFolderId` (null = Vault root: top-level folders + Lobby photos). */
export function getFolderView(folders, photos, currentFolderId = null) {
  const tree = buildVaultTree(folders, photos);
  const validId = currentFolderId && tree.byId.has(currentFolderId) ? currentFolderId : null;
  const currentFolder = validId ? tree.byId.get(validId) : null;
  const breadcrumbs = getBreadcrumbs(folders, validId);
  const childFolders = (tree.childrenOf.get(validId) || []).map((f) => ({
    ...f,
    stats: tree.statsOf(f.id),
  }));
  const items = tree.photosIn.get(validId) || [];
  return {
    currentFolder,
    currentFolderId: validId,
    breadcrumbs,
    childFolders,
    items,
    tree,
  };
}

/* Flattens folder hierarchy with indentation depth for the Move-to dialog.
   When moving a folder, pass `excludeSubtreeOf: folderId` so itself & its descendants are marked disabled. */
export function flattenVaultFolders(folders, photos = [], { excludeSubtreeOf = null } = {}) {
  const tree = buildVaultTree(folders, photos);
  const blocked = excludeSubtreeOf ? getDescendantIds(folders, excludeSubtreeOf) : new Set();
  const rows = [];
  const seen = new Set();

  const walk = (parentId, depth) => {
    for (const f of tree.childrenOf.get(parentId) || []) {
      if (seen.has(f.id)) continue;
      seen.add(f.id);
      rows.push({
        folder: f,
        depth,
        disabled: blocked.has(f.id),
        stats: tree.statsOf(f.id),
      });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return rows;
}
