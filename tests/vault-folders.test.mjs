import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVaultTree,
  canMoveVaultFolder,
  flattenVaultFolders,
  getBreadcrumbs,
  getDescendantIds,
  getFolderView,
  normalizeFolderName,
} from '../src/core/vaultFolders.mjs';

const FOLDERS = [
  { id: 'f-trips', parentId: null, name: 'Trips', createdAt: '2026-01-01T00:00:00Z' },
  { id: 'f-docs', parentId: null, name: 'Documents', createdAt: '2026-01-02T00:00:00Z' },
  { id: 'f-goa', parentId: 'f-trips', name: 'Goa', createdAt: '2026-01-03T00:00:00Z' },
  { id: 'f-beach', parentId: 'f-goa', name: 'Beach', createdAt: '2026-01-04T00:00:00Z' },
];

const PHOTOS = [
  { id: 'p1', vaultFolderId: null, name: 'loose1.jpg' },
  { id: 'p2', vaultFolderId: null, name: 'loose2.jpg' },
  { id: 'p3', vaultFolderId: 'f-trips', name: 'trip1.jpg' },
  { id: 'p4', vaultFolderId: 'f-goa', name: 'goa1.jpg' },
  { id: 'p5', vaultFolderId: 'f-beach', name: 'beach1.jpg' },
  { id: 'p6', vaultFolderId: 'f-deleted-missing', name: 'orphan.jpg' },
];

test('normalizeFolderName trims, collapses spaces, and caps length', () => {
  assert.equal(normalizeFolderName('  Summer   Trip  '), 'Summer Trip');
  assert.equal(normalizeFolderName('   '), '');
  assert.equal(normalizeFolderName('a'.repeat(120)).length, 80);
});

test('getFolderView at root separates top-level Folders above Lobby (including orphaned items)', () => {
  const root = getFolderView(FOLDERS, PHOTOS, null);
  assert.equal(root.currentFolder, null);
  assert.deepEqual(root.breadcrumbs, []);
  assert.deepEqual(root.childFolders.map((f) => f.name), ['Documents', 'Trips']);
  // Lobby contains items without a folder (p1, p2) + item referencing a missing folder (p6)
  assert.deepEqual(root.items.map((p) => p.id), ['p1', 'p2', 'p6']);

  // Trips aggregates direct + nested photos and direct + nested subfolders
  const trips = root.childFolders.find((f) => f.id === 'f-trips');
  assert.equal(trips.stats.directFolders, 1);
  assert.equal(trips.stats.totalFolders, 2);
  assert.equal(trips.stats.directPhotos, 1);
  assert.equal(trips.stats.totalPhotos, 3);
  assert.deepEqual(trips.stats.covers.map((p) => p.id), ['p3', 'p4', 'p5']);
});

test('getFolderView inside nested subfolder builds accurate breadcrumbs and scopes items', () => {
  const goa = getFolderView(FOLDERS, PHOTOS, 'f-goa');
  assert.equal(goa.currentFolder.id, 'f-goa');
  assert.deepEqual(goa.breadcrumbs.map((b) => b.name), ['Trips', 'Goa']);
  assert.deepEqual(goa.childFolders.map((f) => f.id), ['f-beach']);
  assert.deepEqual(goa.items.map((p) => p.id), ['p4']);

  const beach = getFolderView(FOLDERS, PHOTOS, 'f-beach');
  assert.deepEqual(beach.breadcrumbs.map((b) => b.name), ['Trips', 'Goa', 'Beach']);
  assert.deepEqual(beach.childFolders, []);
  assert.deepEqual(beach.items.map((p) => p.id), ['p5']);
});

test('canMoveVaultFolder rejects self, direct child, deep descendant, and unknown targets', () => {
  assert.equal(canMoveVaultFolder(FOLDERS, 'f-trips', 'f-trips'), false);
  assert.equal(canMoveVaultFolder(FOLDERS, 'f-trips', 'f-goa'), false);
  assert.equal(canMoveVaultFolder(FOLDERS, 'f-trips', 'f-beach'), false);
  assert.equal(canMoveVaultFolder(FOLDERS, 'f-trips', 'f-nonexistent'), false);

  assert.equal(canMoveVaultFolder(FOLDERS, 'f-trips', 'f-docs'), true);
  assert.equal(canMoveVaultFolder(FOLDERS, 'f-beach', null), true);
  assert.equal(canMoveVaultFolder(FOLDERS, 'f-beach', 'f-docs'), true);
});

test('flattenVaultFolders produces sorted depth-indented rows and disables moved subtree', () => {
  const rows = flattenVaultFolders(FOLDERS, PHOTOS, { excludeSubtreeOf: 'f-trips' });
  assert.deepEqual(
    rows.map((r) => ({ id: r.folder.id, depth: r.depth, disabled: r.disabled })),
    [
      { id: 'f-docs', depth: 0, disabled: false },
      { id: 'f-trips', depth: 0, disabled: true },
      { id: 'f-goa', depth: 1, disabled: true },
      { id: 'f-beach', depth: 2, disabled: true },
    ],
  );
});

test('getDescendantIds and getBreadcrumbs stay cycle-safe even on corrupt input', () => {
  const cyclic = [
    { id: 'a', parentId: 'b', name: 'A' },
    { id: 'b', parentId: 'a', name: 'B' },
  ];
  assert.deepEqual([...getDescendantIds(cyclic, 'a')].sort(), ['a', 'b']);
  assert.equal(getBreadcrumbs(cyclic, 'a').length, 2);
  const tree = buildVaultTree(cyclic, []);
  assert.equal(tree.statsOf('a').totalPhotos, 0);
});
