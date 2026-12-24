/* Dual Neon DB mirror helper (Primary DATABASE_URL -> Backup DATABASE_URL_BACKUP).
   Keeps a full duplicate copy of all Nest tables so if the primary Neon DB is down/throttled,
   reads fall back automatically to Neon #2 with zero interruption.
   Strictly parameterized SQL; never throws into user requests. */
import { backupConfigured, backupPool, ensureBackupSchema, hasRemoteDb, pool, ready } from './db';

const g = globalThis;
const ST = (g.__nestDbMirror = g.__nestDbMirror || { running: false, lastSyncAt: 0, lastError: null, lastCounts: null });

/* Tables mirrored in safe foreign-key/dependency order. */
const MIRROR_TABLES = [
  { name: 'albums', pk: ['id'], cols: ['id', 'type', 'title', 'date', 'end_date', 'description', 'cover', 'tint', 'owner', 'created_by', 'deleted_at', 'deleted_keep', 'created_at'] },
  {
    name: 'photos',
    pk: ['id'],
    cols: [
      'id', 'album_id', 'kind', 'mime', 'name', 'size', 'w', 'h', 'duration', 'tg_msg_id', 'thumb_msg_id',
      'taken_at', 'caption', 'owner', 'shared_with', 'shared_from', 'edited_v', 'circle_ids',
      'deleted_at', 'deleted_via', 'deleted_by', 'sprite_meta', 'sprite_tries', 'sprite_error', 'sprite_auto',
      'thumb_ver', 'thumb_tries', 'thumb_error', 'vault_owner', 'vault_folder_id',
      'b2_key', 'b2_account', 'b2_thumb_key', 'b2_sprite_keys', 'b2_synced_at', 'tg_sync_status', 'b2_sync_status',
      'sync_error', 'sync_tries', 'created_at',
    ],
  },
  { name: 'comments', pk: ['id'], cols: ['id', 'target_type', 'target_id', 'author', 'author_id', 'text', 'at'] },
  { name: 'circles', pk: ['owner', 'id'], cols: ['id', 'owner', 'name', 'tint', 'album_ids', 'icon', 'color', 'kind', 'deleted_at'] },
  { name: 'profiles', pk: ['user_id'], cols: ['user_id', 'name', 'email', 'image', 'theme'] },
  { name: 'favourites', pk: ['owner', 'kind', 'target_id'], cols: ['owner', 'kind', 'target_id'] },
  { name: 'passwords', pk: ['user_id'], cols: ['user_id', 'hash'] },
  { name: 'people', pk: ['owner', 'id'], cols: ['id', 'owner', 'name', 'circle_id', 'cover_face', 'hidden', 'created_at'] },
  { name: 'faces', pk: ['id'], cols: ['id', 'owner', 'photo_id', 'box', 'emb', 'person_id', 'status', 'rej', 'created_at'] },
  { name: 'face_scans', pk: ['owner', 'photo_id'], cols: ['owner', 'photo_id', 'n', 'at'] },
  { name: 'vault_folders', pk: ['id'], cols: ['id', 'owner', 'parent_id', 'name', 'created_at'] },
  { name: 'vault_pins', pk: ['user_id'], cols: ['user_id', 'pin_hash', 'created_at', 'updated_at'] },
  { name: 'tg_sync', pk: ['key'], cols: ['key', 'value'] },
  { name: 'tg_ignored', pk: ['msg_id'], cols: ['msg_id'] },
];

const JSON_COLS = new Set(['shared_with', 'circle_ids', 'deleted_keep', 'sprite_meta', 'album_ids', 'box', 'rej', 'b2_sprite_keys']);

function serializeVal(col, val) {
  if (val === undefined) return null;
  if (val !== null && JSON_COLS.has(col) && typeof val === 'object') return JSON.stringify(val);
  return val;
}

async function upsertBatch(dst, spec, rows) {
  if (!rows.length) return 0;
  const cols = spec.cols;
  const pkSet = new Set(spec.pk);
  const updateCols = cols.filter((c) => !pkSet.has(c));
  const colList = cols.join(', ');
  const pkList = spec.pk.join(', ');
  const onConflict = updateCols.length
    ? `do update set ${updateCols.map((c) => `${c} = excluded.${c}`).join(', ')}`
    : 'do nothing';

  const CHUNK = 50;
  let total = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK);
    const params = [];
    const tuples = slice.map((row) => {
      const ph = cols.map((c) => {
        params.push(serializeVal(c, row[c]));
        return `$${params.length}`;
      });
      return `(${ph.join(', ')})`;
    });
    await dst.query(`insert into ${spec.name} (${colList}) values ${tuples.join(', ')} on conflict (${pkList}) ${onConflict}`, params);
    total += slice.length;
  }
  return total;
}

/* Prunes rows in Neon #2 that were permanently removed from Neon #1 for exact mirror parity. */
async function pruneDeletedRows(dst, spec, rows) {
  if (spec.pk.length !== 1) return;
  const pk = spec.pk[0];
  const ids = rows.map((r) => r[pk]).filter((v) => v !== null && v !== undefined);
  if (!ids.length) {
    await dst.query(`delete from ${spec.name}`);
    return;
  }
  const typeCast = pk === 'msg_id' ? 'bigint[]' : 'text[]';
  await dst.query(`delete from ${spec.name} where not (${pk} = any($1::${typeCast}))`, [ids]);
}

export async function syncBackupDb() {
  if (!hasRemoteDb() || !backupConfigured()) return { ok: false, skipped: true, reason: 'backup-not-configured' };
  if (ST.running) return { ok: true, skipped: true, reason: 'already-running' };
  ST.running = true;
  try {
    await ready();
    const schemaOk = await ensureBackupSchema();
    if (!schemaOk) throw new Error('Could not initialize tables on DATABASE_URL_BACKUP.');
    const src = pool();
    const dst = backupPool();
    const counts = {};
    for (const spec of MIRROR_TABLES) {
      const { rows } = await src.query(`select ${spec.cols.join(', ')} from ${spec.name}`);
      counts[spec.name] = await upsertBatch(dst, spec, rows);
      if (['comments', 'vault_folders', 'vault_pins', 'faces', 'people', 'albums', 'photos', 'circles'].includes(spec.name)) {
        await pruneDeletedRows(dst, spec, rows);
      }
    }
    ST.lastSyncAt = Date.now();
    ST.lastError = null;
    ST.lastCounts = counts;
    return { ok: true, counts, at: ST.lastSyncAt };
  } catch (e) {
    ST.lastError = String(e?.message || e).slice(0, 200);
    console.error('[db-backup] mirror failed:', ST.lastError);
    return { ok: false, error: ST.lastError };
  } finally {
    ST.running = false;
  }
}

export function scheduleBackupMirror() {
  if (!hasRemoteDb() || !backupConfigured()) return;
  if (ST.debounceTimer) return;
  ST.debounceTimer = setTimeout(() => {
    ST.debounceTimer = null;
    syncBackupDb().catch(() => {});
  }, 5000);
  ST.debounceTimer.unref?.();
}

export function backupDbStatus() {
  return {
    configured: backupConfigured(),
    running: ST.running,
    lastSyncAt: ST.lastSyncAt || null,
    lastError: ST.lastError,
    lastCounts: ST.lastCounts,
    readingFallback: Boolean(g.__nestDbFallback),
  };
}
