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
  if (r.thumb_msg_id) o.th = 1;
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
    for (const p of list) {
      const tg = int(p?.tgMsgId);
      if (tg <= 0) continue;
      const id = str(p.id, 80) || `v_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
      const isVid = p.kind === 'video';
      const sz = Math.max(0, int(p.size));
      const taken = isDate(p.takenAt) ? str(p.takenAt, 40) : new Date().toISOString();
      const autoSprite = isVid && sz <= SPRITE_MAX_BYTES;
      const res = await c.query(
        `insert into photos (id, album_id, kind, mime, name, size, w, h, duration, tg_msg_id, thumb_msg_id, taken_at, caption, owner, circle_ids, sprite_auto, vault_owner, vault_folder_id)
         values ($1, null, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, '[]'::jsonb, $14, $13, $15)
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
        ],
      );
      if (res.rows.length) {
        inserted.push(mapVaultPhoto(res.rows[0]));
        if (autoSprite) wakeSprites = true;
        if (isVid && sz <= THUMB_MAX_BYTES) wakeThumbs = true;
      }
    }
    return { ok: true, photos: inserted, folderId: target.id };
  });

  if (created?.ok && created.photos?.length) {
    clearAccessCache();
    if (wakeSprites) wakeSpriteWorkerForNew();
    if (wakeThumbs) wakeThumbWorkerForNew();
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
