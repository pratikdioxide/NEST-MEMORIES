/* Server-side Private Vault store & signed unlock cookie (Node runtime).
   Enforces:
   - Per-user PIN hashed with PBKDF2-SHA256 (100k iterations, random salt, timing-safe check)
   - Short-lived HttpOnly HMAC-SHA256 unlock cookie (nest_vault) bound strictly to (userId, sessionId)
   - Complete per-user isolation: even an admin cannot read or unlock another user's Private Vault */
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { USERS } from '../core/users';
import { validateVaultPin } from '../core/sessionRules.mjs';
import { canMoveVaultFolder, normalizeFolderName } from '../core/vaultFolders.mjs';
import { hashPassword, verifyPasswordHash } from './credentials';
import { query, tx } from './db';
import { repairCovers } from './covers';
import { bumpVersion, clearAccessCache } from './library';
import { SPRITE_MAX_BYTES, wakeSpriteWorkerForNew } from './spriteWorker';
import { THUMB_MAX_BYTES, wakeThumbWorkerForNew } from './thumbWorker';
import { notifyRemoteWorker, wakeSyncWorker } from './syncWorker';
import { isSafeB2Key, shouldRunWorkers } from '../core/mediaPolicy.mjs';
import { isValidB2AccountId } from './b2';

export const VAULT_COOKIE = 'nest_vault';
export const VAULT_UNLOCK_TTL_SEC = 15 * 60; // 15 minutes auto-lock window

const g = globalThis;
const str = (v, max) => String(v ?? '').slice(0, max);
const int = (v, d = 0) => (Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : d);
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v);

function getVaultSigningKey() {
  const envSecret = process.env.AUTH_SECRET;
  if (envSecret && envSecret.length >= 16) return `vault:${envSecret}`;
  if (!g.__nestEphemeralVaultSecret) {
    g.__nestEphemeralVaultSecret = randomBytes(32).toString('base64url');
  }
  return `vault:${g.__nestEphemeralVaultSecret}`;
}

function signB64(payloadB64) {
  return createHmac('sha256', getVaultSigningKey()).update(payloadB64).digest('base64url');
}

export function createVaultToken(userId, sid, ttlSec = VAULT_UNLOCK_TTL_SEC) {
  if (!USERS[userId] || !sid) return null;
  const now = Date.now();
  const body = { v: 1, u: userId, sid, iat: now, exp: now + ttlSec * 1000 };
  const payloadB64 = Buffer.from(JSON.stringify(body), 'utf8').toString('base64url');
  const sig = signB64(payloadB64);
  return `${payloadB64}.${sig}`;
}

export function verifyVaultToken(token, expectedUserId, expectedSid) {
  try {
    if (!token || typeof token !== 'string' || !expectedUserId || !expectedSid) return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payloadB64, sig] = parts;
    if (!payloadB64 || !sig) return null;
    const expectedSig = signB64(payloadB64);
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    const data = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!data || data.v !== 1 || data.u !== expectedUserId || data.sid !== expectedSid) return null;
    if (typeof data.exp !== 'number' || data.exp < Date.now()) return null;
    return { userId: data.u, sid: data.sid, exp: data.exp };
  } catch {
    return null;
  }
}

const mapVaultPhoto = (r) => {
  const o = {
    id: r.id,
    albumId: r.album_id,
    kind: r.kind,
    mime: r.mime,
    name: r.name,
    size: Number(r.size),
    w: r.w,
    h: r.h,
    duration: r.duration,
    takenAt: r.taken_at,
    caption: r.caption,
    owner: r.owner,
    vaultOwner: r.vault_owner,
    vaultFolderId: r.vault_folder_id || null,
  };
  const webTgOff = !shouldRunWorkers(process.env.APP_ROLE);
  if (r.thumb_msg_id || r.b2_thumb_key) o.th = 1;
  if (r.b2_key) o.b2 = 1;
  if (r.b2_thumb_key) o.b2Th = 1;
  if (webTgOff && !r.b2_key) o.tgOnly = 1;
  if (r.edited_v) o.ev = Number(r.edited_v);
  return o;
};

const mapVaultFolder = (r) => ({
  id: r.id,
  parentId: r.parent_id || null,
  name: r.name,
  createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at || ''),
});

export async function getVaultStatus(me, unlocked = false, expiresAt = null) {
  if (!USERS[me]) return { hasPin: false, unlocked: false, count: 0, expiresAt: null };
  const [pinRes, countRes] = await Promise.all([
    query('select user_id from vault_pins where user_id = $1', [me]),
    query('select count(*)::int as n from photos where vault_owner = $1 and deleted_at is null', [me]),
  ]);
  const hasPin = pinRes.rows.length > 0;
  return {
    hasPin,
    unlocked: Boolean(hasPin && unlocked),
    count: Number(countRes.rows[0]?.n || 0),
    expiresAt: hasPin && unlocked ? expiresAt : null,
  };
}

export async function setupVaultPin(me, pin) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const check = validateVaultPin(pin);
  if (!check.ok) return { error: check.error, status: 400 };
  const existing = await query('select user_id from vault_pins where user_id = $1', [me]);
  if (existing.rows.length > 0) {
    return { error: 'A Vault PIN is already set. Use Unlock or Change PIN instead.', status: 409 };
  }
  const hash = await hashPassword(check.pin);
  await query(
    'insert into vault_pins (user_id, pin_hash) values ($1, $2) on conflict (user_id) do nothing',
    [me, hash],
  );
  return { ok: true };
}

export async function verifyVaultPinForUser(me, pin) {
  if (!USERS[me]) return { ok: false, error: 'Not signed in.', status: 401 };
  const check = validateVaultPin(pin);
  if (!check.ok) return { ok: false, error: check.error, status: 400 };
  const { rows } = await query('select pin_hash from vault_pins where user_id = $1', [me]);
  if (!rows.length) return { ok: false, error: 'Set up your Vault PIN first.', status: 404 };
  const valid = await verifyPasswordHash(rows[0].pin_hash, check.pin);
  if (!valid) {
    await new Promise((r) => setTimeout(r, 700)); // brute-force slowdown
    return { ok: false, error: 'Incorrect PIN.', status: 401 };
  }
  return { ok: true };
}

export async function changeVaultPin(me, currentPin, nextPin) {
  const verify = await verifyVaultPinForUser(me, currentPin);
  if (!verify.ok) return verify;
  const check = validateVaultPin(nextPin);
  if (!check.ok) return { ok: false, error: check.error, status: 400 };
  const hash = await hashPassword(check.pin);
  await query('update vault_pins set pin_hash = $2, updated_at = now() where user_id = $1', [me, hash]);
  return { ok: true };
}

export async function listVaultPhotos(me) {
  const { rows } = await query(
    'select * from photos where vault_owner = $1 and deleted_at is null order by taken_at desc, created_at desc',
    [me],
  );
  return rows.map(mapVaultPhoto);
}

export async function listVaultFolders(me) {
  if (!USERS[me]) return [];
  const { rows } = await query(
    'select id, parent_id, name, created_at from vault_folders where owner = $1 order by lower(name) asc, created_at asc',
    [me],
  );
  return rows.map(mapVaultFolder);
}

async function resolveOwnedFolderId(c, me, folderId) {
  const clean = folderId ? str(folderId, 80) : '';
  if (!clean) return { ok: true, id: null };
  const res = await c.query('select id from vault_folders where id = $1 and owner = $2', [clean, me]);
  if (!res.rows.length) return { ok: false, error: 'Folder not found.', status: 404 };
  return { ok: true, id: res.rows[0].id };
}

export async function createVaultFolder(me, { name, parentId = null } = {}) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const cleanName = normalizeFolderName(name);
  if (!cleanName) return { error: 'Enter a folder name.', status: 400 };

  return tx(async (c) => {
    const parent = await resolveOwnedFolderId(c, me, parentId);
    if (!parent.ok) return parent;
    const id = `vf_${randomBytes(6).toString('hex')}`;
    const { rows } = await c.query(
      'insert into vault_folders (id, owner, parent_id, name) values ($1, $2, $3, $4) returning id, parent_id, name, created_at',
      [id, me, parent.id, cleanName],
    );
    return { ok: true, folder: mapVaultFolder(rows[0]) };
  });
}

export async function renameVaultFolder(me, { id, name } = {}) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const fid = str(id, 80);
  const cleanName = normalizeFolderName(name);
  if (!fid) return { error: 'Folder not found.', status: 404 };
  if (!cleanName) return { error: 'Enter a folder name.', status: 400 };

  const { rows } = await query(
    'update vault_folders set name = $3 where id = $1 and owner = $2 returning id, parent_id, name, created_at',
    [fid, me, cleanName],
  );
  if (!rows.length) return { error: 'Folder not found.', status: 404 };
  return { ok: true, folder: mapVaultFolder(rows[0]) };
}

export async function moveVaultFolder(me, { id, parentId = null } = {}) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const fid = str(id, 80);
  const targetParentId = parentId ? str(parentId, 80) : null;
  if (!fid) return { error: 'Folder not found.', status: 404 };

  return tx(async (c) => {
    const { rows } = await c.query(
      'select id, parent_id, name, created_at from vault_folders where owner = $1',
      [me],
    );
    const folders = rows.map(mapVaultFolder);
    if (!folders.some((f) => f.id === fid)) return { error: 'Folder not found.', status: 404 };
    if (!canMoveVaultFolder(folders, fid, targetParentId)) {
      return { error: 'Cannot move a folder into itself or one of its subfolders.', status: 400 };
    }
    const upd = await c.query(
      'update vault_folders set parent_id = $3 where id = $1 and owner = $2 returning id, parent_id, name, created_at',
      [fid, me, targetParentId],
    );
    return { ok: true, folder: mapVaultFolder(upd.rows[0]) };
  });
}

/* Safely deletes a vault folder: any subfolders and vaulted items inside it move up to the deleted folder's parent (or Vault Lobby if top-level). */
export async function deleteVaultFolder(me, { id } = {}) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const fid = str(id, 80);
  if (!fid) return { error: 'Folder not found.', status: 404 };

  return tx(async (c) => {
    const { rows } = await c.query('select id, parent_id from vault_folders where id = $1 and owner = $2', [fid, me]);
    if (!rows.length) return { error: 'Folder not found.', status: 404 };
    const nextParent = rows[0].parent_id || null;
    await c.query('update vault_folders set parent_id = $3 where parent_id = $1 and owner = $2', [fid, me, nextParent]);
    await c.query('update photos set vault_folder_id = $3 where vault_folder_id = $1 and vault_owner = $2', [fid, me, nextParent]);
    await c.query('delete from vault_folders where id = $1 and owner = $2', [fid, me]);
    return { ok: true, id: fid, movedToParentId: nextParent };
  });
}

/* Moves vaulted photos/videos into a vault folder (or null = Vault Lobby). */
export async function moveVaultPhotos(me, { ids, folderId = null } = {}) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const cleanIds = [...new Set((Array.isArray(ids) ? ids : []).map((x) => str(x, 80)).filter(Boolean))].slice(0, 500);
  if (!cleanIds.length) return { error: 'No items selected.', status: 400 };

  return tx(async (c) => {
    const target = await resolveOwnedFolderId(c, me, folderId);
    if (!target.ok) return target;
    const res = await c.query(
      `update photos
       set vault_folder_id = $3
       where id = any($1) and vault_owner = $2 and deleted_at is null
       returning id`,
      [cleanIds, me, target.id],
    );
    return { ok: true, count: res.rows.length, ids: res.rows.map((r) => r.id), folderId: target.id };
  });
}

/* Records freshly uploaded files directly inside the owner's Private Vault (never exposed in the main library). */
export async function addUploadedVaultPhotos(me, { items, folderId = null } = {}) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const list = Array.isArray(items) ? items.slice(0, 60) : [];
  if (!list.length) return { error: 'No files to add.', status: 400 };

  let wakeSprites = false;
  let wakeThumbs = false;

  const created = await tx(async (c) => {
    const target = await resolveOwnedFolderId(c, me, folderId);
    if (!target.ok) return target;

    const inserted = [];
    let wakeSync = false;
    for (const p of list) {
      const tg = Math.max(0, int(p?.tgMsgId));
      const b2Key = isSafeB2Key(p?.b2Key) ? p.b2Key : null;
      const b2Account = isValidB2AccountId(p?.b2Account) ? p.b2Account : 'b2_1';
      const b2ThumbKey = isSafeB2Key(p?.b2ThumbKey) ? p.b2ThumbKey : null;
      if (tg <= 0 && !b2Key) continue;
      const id = str(p.id, 80) || `v_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
      const isVid = p.kind === 'video';
      const sz = Math.max(0, int(p.size));
      const taken = isDate(p.takenAt) ? str(p.takenAt, 40) : new Date().toISOString();
      const autoSprite = isVid && sz <= SPRITE_MAX_BYTES;
      const tgSyncStatus = tg > 0 ? 'synced' : 'pending';
      const b2SyncStatus = b2Key ? 'synced' : 'pending';
      const res = await c.query(
        `insert into photos (id, album_id, kind, mime, name, size, w, h, duration, tg_msg_id, thumb_msg_id, taken_at, caption, owner, circle_ids, sprite_auto, vault_owner, vault_folder_id,
                             b2_key, b2_account, b2_thumb_key, b2_synced_at, tg_sync_status, b2_sync_status)
         values ($1, null, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, '[]'::jsonb, $14, $13, $15, $16, $17, $18, $19, $20, $21)
         on conflict (id) do nothing
         returning *`,
        [
          id,
          isVid ? 'video' : 'image',
          str(p.mime, 100),
          str(p.name, 300),
          sz,
          Math.max(1, int(p.w, 1)),
          Math.max(1, int(p.h, 1)),
          Number.isFinite(Number(p.duration)) ? Number(p.duration) : null,
          tg,
          int(p.thumbMsgId) > 0 ? int(p.thumbMsgId) : null,
          taken,
          str(p.caption, 2000),
          me,
          autoSprite,
          target.id,
          b2Key,
          b2Account,
          b2ThumbKey,
          b2Key ? new Date().toISOString() : null,
          tgSyncStatus,
          b2SyncStatus,
        ],
      );
      if (res.rows.length) {
        inserted.push(mapVaultPhoto(res.rows[0]));
        if (autoSprite) wakeSprites = true;
        if (isVid && sz <= THUMB_MAX_BYTES) wakeThumbs = true;
        if (tgSyncStatus === 'pending' || b2SyncStatus === 'pending') wakeSync = true;
      }
    }
    return { ok: true, photos: inserted, folderId: target.id, wakeSync };
  });

  if (created?.ok && created.photos?.length) {
    clearAccessCache();
    if (shouldRunWorkers(process.env.APP_ROLE)) {
      if (wakeSprites) wakeSpriteWorkerForNew();
      if (wakeThumbs) wakeThumbWorkerForNew();
      if (created.wakeSync) wakeSyncWorker();
    } else if (created.wakeSync || wakeSprites || wakeThumbs) {
      notifyRemoteWorker('vault-sync');
    }
  }
  return created;
}

/* Moves photos into the signed-in user's Private Vault.
   Admin may move any non-vaulted photo they can manage; members may only move their own photos. */
export async function movePhotosToVault(me, ids, folderId = null) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const cleanIds = [...new Set((Array.isArray(ids) ? ids : []).map((x) => str(x, 80)).filter(Boolean))].slice(0, 500);
  if (!cleanIds.length) return { error: 'No items selected.', status: 400 };

  const admin = USERS[me]?.role === 'admin';
  const moved = await tx(async (c) => {
    const target = await resolveOwnedFolderId(c, me, folderId);
    const validFolderId = target.ok ? target.id : null;
    const res = admin
      ? await c.query(
        `update photos
         set vault_owner = $2, vault_folder_id = $3
         where id = any($1) and deleted_at is null and vault_owner is null
         returning id, album_id`,
        [cleanIds, me, validFolderId],
      )
      : await c.query(
        `update photos
         set vault_owner = $2, vault_folder_id = $3
         where id = any($1) and deleted_at is null and vault_owner is null and owner = $2
         returning id, album_id`,
        [cleanIds, me, validFolderId],
      );
    const affectedAlbums = [...new Set(res.rows.map((r) => r.album_id).filter(Boolean))];
    if (affectedAlbums.length) await repairCovers(c, affectedAlbums);
    return res.rows;
  });

  if (moved.length) {
    clearAccessCache();
    bumpVersion().catch(() => {});
  }
  return { ok: true, count: moved.length, ids: moved.map((r) => r.id) };
}

/* Removes photos from the signed-in user's Private Vault, restoring them back to the library. */
export async function removePhotosFromVault(me, ids) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const cleanIds = [...new Set((Array.isArray(ids) ? ids : []).map((x) => str(x, 80)).filter(Boolean))].slice(0, 500);
  if (!cleanIds.length) return { error: 'No items selected.', status: 400 };

  const restored = await tx(async (c) => {
    const res = await c.query(
      `update photos
       set vault_owner = null, vault_folder_id = null
       where id = any($1) and vault_owner = $2 and deleted_at is null
       returning id, album_id`,
      [cleanIds, me],
    );
    const affectedAlbums = [...new Set(res.rows.map((r) => r.album_id).filter(Boolean))];
    if (affectedAlbums.length) await repairCovers(c, affectedAlbums);
    return res.rows;
  });

  if (restored.length) {
    clearAccessCache();
    bumpVersion().catch(() => {});
  }
  return { ok: true, count: restored.length, ids: restored.map((r) => r.id) };
}

/* Moves vaulted photos to Recently Deleted (clearing vault_owner and vault_folder_id so bin handles them cleanly). */
export async function deleteVaultPhotos(me, ids) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const cleanIds = [...new Set((Array.isArray(ids) ? ids : []).map((x) => str(x, 80)).filter(Boolean))].slice(0, 500);
  if (!cleanIds.length) return { error: 'No items selected.', status: 400 };

  const deleted = await tx(async (c) => {
    const res = await c.query(
      `update photos
       set deleted_at = now(), deleted_by = $2, deleted_via = null, vault_owner = null, vault_folder_id = null
       where id = any($1) and vault_owner = $2 and deleted_at is null
       returning id, album_id`,
      [cleanIds, me],
    );
    return res.rows;
  });

  if (deleted.length) {
    clearAccessCache();
    bumpVersion().catch(() => {});
  }
  return { ok: true, count: deleted.length, ids: deleted.map((r) => r.id) };
}

export async function listVaultComments(me) {
  if (!USERS[me]) return [];
  const { rows } = await query(
    `select c.id, c.target_type, c.target_id, c.author, c.author_id, c.text, c.at
     from comments c
     join photos p on p.id = c.target_id
     where c.target_type = 'photo' and p.vault_owner = $1 and p.deleted_at is null
     order by c.at asc`,
    [me],
  );
  return rows.map((r) => ({
    id: r.id,
    targetType: r.target_type,
    targetId: r.target_id,
    author: r.author,
    authorId: r.author_id,
    text: r.text,
    at: r.at,
  }));
}

export async function addVaultComment(me, { photoId, text } = {}) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const pid = str(photoId, 80);
  const cleanText = str(text, 2000).trim();
  if (!pid) return { error: 'Photo not found.', status: 404 };
  if (!cleanText) return { error: 'Enter a note.', status: 400 };

  const owns = await query(
    'select id from photos where id = $1 and vault_owner = $2 and deleted_at is null limit 1',
    [pid, me],
  );
  if (!owns.rows.length) return { error: 'Photo not found.', status: 404 };

  const prof = await query('select name from profiles where id = $1 limit 1', [me]).catch(() => ({ rows: [] }));
  const author = str(prof.rows[0]?.name || USERS[me]?.name || me, 80);
  const id = `vc_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
  const at = new Date().toISOString();

  await query(
    `insert into comments (id, target_type, target_id, author, author_id, text, at)
     values ($1, 'photo', $2, $3, $4, $5, $6)`,
    [id, pid, author, me, cleanText, at],
  );
  return {
    ok: true,
    comment: { id, targetType: 'photo', targetId: pid, author, authorId: me, text: cleanText, at },
  };
}

export async function updateVaultComment(me, { id, text } = {}) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const cid = str(id, 80);
  const cleanText = str(text, 2000).trim();
  if (!cid) return { error: 'Note not found.', status: 404 };
  if (!cleanText) return { error: 'Enter a note.', status: 400 };

  const res = await query(
    `update comments c
     set text = $3
     from photos p
     where c.id = $1 and c.target_type = 'photo' and p.id = c.target_id and p.vault_owner = $2
     returning c.id, c.target_type, c.target_id, c.author, c.author_id, c.text, c.at`,
    [cid, me, cleanText],
  );
  if (!res.rows.length) return { error: 'Note not found.', status: 404 };
  const r = res.rows[0];
  return {
    ok: true,
    comment: {
      id: r.id,
      targetType: r.target_type,
      targetId: r.target_id,
      author: r.author,
      authorId: r.author_id,
      text: r.text,
      at: r.at,
    },
  };
}

export async function deleteVaultComment(me, { id } = {}) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const cid = str(id, 80);
  if (!cid) return { error: 'Note not found.', status: 404 };

  const res = await query(
    `delete from comments c
     using photos p
     where c.id = $1 and c.target_type = 'photo' and p.id = c.target_id and p.vault_owner = $2
     returning c.id`,
    [cid, me],
  );
  if (!res.rows.length) return { error: 'Note not found.', status: 404 };
  return { ok: true, id: cid };
}

export async function updateVaultPhoto(me, { id, caption, takenAt } = {}) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const pid = str(id, 80);
  if (!pid) return { error: 'Item not found.', status: 404 };

  const hasCaption = caption !== undefined;
  const hasDate = takenAt !== undefined && isDate(takenAt);
  if (!hasCaption && !hasDate) return { error: 'Nothing to update.', status: 400 };

  const { rows } = await query(
    `update photos
     set caption = case when $3::boolean then $4 else caption end,
         taken_at = case when $5::boolean then $6 else taken_at end
     where id = $1 and vault_owner = $2 and deleted_at is null
     returning *`,
    [pid, me, hasCaption, hasCaption ? str(caption, 2000) : '', hasDate, hasDate ? str(takenAt, 40) : ''],
  );
  if (!rows.length) return { error: 'Item not found.', status: 404 };
  return { ok: true, photo: mapVaultPhoto(rows[0]) };
}

export async function updateVaultPhotosDate(me, { ids, date, time } = {}) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const cleanIds = [...new Set((Array.isArray(ids) ? ids : []).map((x) => str(x, 80)).filter(Boolean))].slice(0, 500);
  const cleanDate = str(date, 10);
  if (!cleanIds.length) return { error: 'No items selected.', status: 400 };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return { error: 'Enter a valid date.', status: 400 };
  const cleanTime = typeof time === 'string' && /^\d{2}:\d{2}/.test(time) ? time.slice(0, 5) : null;

  const updated = await tx(async (c) => {
    const { rows } = await c.query(
      'select id, taken_at from photos where id = any($1) and vault_owner = $2 and deleted_at is null',
      [cleanIds, me],
    );
    const out = [];
    for (const r of rows) {
      let nextTaken = `${cleanDate}T${cleanTime || '12:00'}:00`;
      if (!cleanTime && typeof r.taken_at === 'string') {
        const m = r.taken_at.match(/T(\d{2}:\d{2}(?::\d{2})?)/);
        if (m) nextTaken = `${cleanDate}T${m[1]}`;
      }
      const res = await c.query(
        'update photos set taken_at = $3 where id = $1 and vault_owner = $2 returning *',
        [r.id, me, nextTaken],
      );
      if (res.rows[0]) out.push(mapVaultPhoto(res.rows[0]));
    }
    return out;
  });

  return { ok: true, photos: updated };
}

export async function replaceVaultImage(me, { id, tgMsgId, thumbMsgId, mime, size, w, h } = {}) {
  if (!USERS[me]) return { error: 'Not signed in.', status: 401 };
  const pid = str(id, 80);
  const tg = int(tgMsgId);
  if (!pid || tg <= 0) return { error: 'Invalid image replacement.', status: 400 };

  const ev = Date.now();
  const { rows } = await query(
    `update photos
     set tg_msg_id = $3,
         thumb_msg_id = $4,
         mime = $5,
         size = $6,
         w = $7,
         h = $8,
         edited_v = $9
     where id = $1 and vault_owner = $2 and kind = 'image' and deleted_at is null
     returning *`,
    [
      pid,
      me,
      tg,
      int(thumbMsgId) > 0 ? int(thumbMsgId) : null,
      str(mime || 'image/jpeg', 100),
      Math.max(0, int(size)),
      Math.max(1, int(w, 1)),
      Math.max(1, int(h, 1)),
      ev,
    ],
  );
  if (!rows.length) return { error: 'Photo not found.', status: 404 };
  clearAccessCache();
  return { ok: true, photo: mapVaultPhoto(rows[0]) };
}

