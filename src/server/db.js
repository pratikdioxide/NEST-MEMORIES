/* Neon (Postgres) in production; seamless embedded PGlite fallback when DATABASE_URL is not configured locally. */
import { Pool } from 'pg';
import path from 'path';

const g = globalThis;

const PLACEHOLDER_DB = /ep-xxxx|your[_-]|placeholder|example\.com|<[^>]+>/i;

export const hasRemoteDb = () => {
  const url = (process.env.DATABASE_URL || '').trim();
  return Boolean(url && !PLACEHOLDER_DB.test(url));
};
export const backupConfigured = () => {
  const url = (process.env.DATABASE_URL_BACKUP || '').trim();
  const primary = (process.env.DATABASE_URL || '').trim();
  return Boolean(url && !PLACEHOLDER_DB.test(url) && url !== primary);
};
export const dbConfigured = () => true;

async function getPglite() {
  if (!g.__nestPglitePromise) {
    g.__nestPglitePromise = (async () => {
      const { PGlite } = await import('@electric-sql/pglite');
      try {
        const dir = path.join(process.cwd(), '.nest-local-pg');
        const db = new PGlite(dir);
        await db.waitReady;
        return db;
      } catch (e) {
        const db = new PGlite();
        await db.waitReady;
        return db;
      }
    })().catch((e) => {
      g.__nestPglitePromise = null;
      throw e;
    });
  }
  return g.__nestPglitePromise;
}

export function pool() {
  if (!g.__nestPool) {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
    g.__nestPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? undefined : { rejectUnauthorized: false },
      max: 5,
      idleTimeoutMillis: 20000,
      connectionTimeoutMillis: 15000, // Neon can take a few seconds to wake up
    });
    g.__nestPool.on('error', (e) => console.error('pg pool error:', e.message));
  }
  return g.__nestPool;
}

export function backupPool() {
  if (!g.__nestBackupPool) {
    const url = (process.env.DATABASE_URL_BACKUP || '').trim();
    if (!url || PLACEHOLDER_DB.test(url)) throw new Error('DATABASE_URL_BACKUP is not set');
    g.__nestBackupPool = new Pool({
      connectionString: url,
      ssl: /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false },
      max: 3,
      idleTimeoutMillis: 20000,
      connectionTimeoutMillis: 25000,
    });
    g.__nestBackupPool.on('error', (e) => console.error('pg backup pool error:', e.message));
  }
  return g.__nestBackupPool;
}

const SCHEMA = `
create table if not exists albums (
  id text primary key,
  type text not null default 'event',
  title text not null default '',
  date text not null,
  end_date text,
  description text not null default '',
  cover text,
  tint int not null default 0,
  owner text not null default 'pratik',
  created_at timestamptz not null default now()
);
create table if not exists photos (
  id text primary key,
  album_id text,
  kind text not null default 'image',
  mime text not null default 'image/jpeg',
  name text not null default '',
  size bigint not null default 0,
  w int not null default 1,
  h int not null default 1,
  duration real,
  tg_msg_id bigint not null,
  thumb_msg_id bigint,
  taken_at text not null,
  caption text not null default '',
  owner text not null default 'pratik',
  created_at timestamptz not null default now()
);
alter table photos add column if not exists shared_with jsonb not null default '[]'::jsonb;
alter table photos add column if not exists shared_from text;
alter table photos add column if not exists edited_v bigint;
alter table albums add column if not exists created_by text;
update photos set shared_from = owner, owner = 'ashish', shared_with = '[]'::jsonb where shared_with @> '["ashish"]'::jsonb and owner <> 'ashish';
update photos set shared_with = '[]'::jsonb where shared_with @> '["ashish"]'::jsonb;
alter table photos add column if not exists circle_ids jsonb not null default '[]'::jsonb;
/* Recently deleted: nothing is removed at once. A deleted item keeps its row with a deleted_at time and is wiped for good after 30 days (server/trash.js).
   The Telegram messages are NEVER deleted, not even then. */
alter table photos add column if not exists deleted_at timestamptz;
alter table photos add column if not exists deleted_via text;
alter table photos add column if not exists deleted_by text;
alter table photos add column if not exists sprite_meta jsonb;
alter table photos add column if not exists sprite_tries int not null default 0; -- server sprite job: attempts so far (3 = given up)
alter table photos add column if not exists sprite_error text; -- server sprite job: why the last attempt failed
alter table photos add column if not exists sprite_auto boolean not null default false; -- true for newly uploaded videos <= 500 MB so worker wakes automatically
alter table photos add column if not exists thumb_ver int not null default 0; -- server thumbnail job: 2 = the sharp 960 px thumbnail is made
alter table photos add column if not exists thumb_tries int not null default 0; -- server thumbnail job: attempts so far (3 = given up)
alter table photos add column if not exists thumb_error text; -- server thumbnail job: why the last attempt failed
alter table albums add column if not exists deleted_at timestamptz;
alter table albums add column if not exists deleted_keep jsonb not null default '[]'::jsonb;
create table if not exists tg_ignored (msg_id bigint primary key);
create index if not exists photos_album_idx on photos (album_id);
create index if not exists photos_owner_idx on photos (owner);
create table if not exists comments (
  id text primary key,
  target_type text not null,
  target_id text not null,
  author text not null default '',
  author_id text not null default 'pratik',
  text text not null default '',
  at text not null
);
create index if not exists comments_target_idx on comments (target_type, target_id);
create table if not exists circles (
  id text not null,
  owner text not null,
  name text not null default '',
  tint int not null default 0,
  album_ids jsonb not null default '[]'::jsonb,
  primary key (owner, id)
);
alter table circles add column if not exists icon text not null default '';
alter table circles add column if not exists color text not null default '';
alter table circles add column if not exists kind text not null default 'other';
alter table circles add column if not exists deleted_at timestamptz; -- Recently deleted
create table if not exists profiles (
  user_id text primary key,
  name text,
  email text,
  image text
);
create table if not exists tg_sync (
  key text primary key,
  value text not null
);
alter table profiles add column if not exists theme text;
create table if not exists favourites (
  owner text not null,
  kind text not null,
  target_id text not null,
  primary key (owner, kind, target_id)
);
create table if not exists passwords (
  user_id text primary key,
  hash text not null
);
create table if not exists people (
  id text not null,
  owner text not null,
  name text not null default '',
  circle_id text,
  cover_face text,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (owner, id)
);
create table if not exists faces (
  id text primary key,
  owner text not null,
  photo_id text not null,
  box jsonb not null,
  emb text not null,
  person_id text,
  status text not null default 'auto',
  rej jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists faces_owner_idx on faces (owner);
create index if not exists faces_photo_idx on faces (photo_id);
create table if not exists face_scans (
  owner text not null,
  photo_id text not null,
  n int not null default 0,
  at timestamptz not null default now(),
  primary key (owner, photo_id)
);
/* Device login sessions & history: strictly capped to the latest 10 rows in DB; auto-expires after 1h unless marked permanent by admin. */
create table if not exists login_sessions (
  id text primary key,
  user_id text not null,
  device_name text not null default '',
  device_type text not null default 'desktop',
  browser text not null default '',
  os text not null default '',
  device_model text not null default '',
  ip_address text not null default '',
  user_agent text not null default '',
  logged_in_at timestamptz not null default now(),
  last_active_at timestamptz not null default now(),
  expires_at timestamptz,
  is_permanent boolean not null default false,
  logged_out_at timestamptz,
  logout_reason text not null default ''
);
create index if not exists login_sessions_user_idx on login_sessions (user_id, logged_in_at desc);
create index if not exists login_sessions_time_idx on login_sessions (logged_in_at desc);
alter table login_sessions add column if not exists device_fingerprint text not null default '';
alter table login_sessions add column if not exists is_new_device boolean not null default false;
alter table login_sessions add column if not exists alert_dismissed_at timestamptz;
/* Private Vault: per-user PIN-locked hidden folder. Vaulted photos are completely excluded from the main library and blocked from media routes unless unlocked by vault_owner. */
alter table photos add column if not exists vault_owner text;
create index if not exists photos_vault_owner_idx on photos (vault_owner) where vault_owner is not null;
alter table photos add column if not exists vault_folder_id text;
create index if not exists photos_vault_folder_idx on photos (vault_owner, vault_folder_id) where vault_owner is not null;
create table if not exists vault_folders (
  id text primary key,
  owner text not null,
  parent_id text,
  name text not null,
  created_at timestamptz not null default now()
);
create index if not exists vault_folders_owner_idx on vault_folders (owner, parent_id);
create table if not exists vault_pins (
  user_id text primary key,
  pin_hash text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
/* Hybrid storage: Backblaze B2 object keys & two-way Telegram <-> B2 sync state (zero wasted Render/Vercel bandwidth). */
alter table photos add column if not exists b2_key text;
alter table photos add column if not exists b2_account text not null default 'b2_1';
alter table photos add column if not exists b2_thumb_key text;
alter table photos add column if not exists b2_sprite_keys jsonb not null default '[]'::jsonb;
alter table photos add column if not exists b2_synced_at timestamptz;
alter table photos add column if not exists tg_sync_status text not null default 'synced';
alter table photos add column if not exists b2_sync_status text not null default 'pending';
alter table photos add column if not exists sync_error text;
alter table photos add column if not exists sync_tries int not null default 0;
create index if not exists photos_b2_sync_idx on photos (tg_sync_status, b2_sync_status) where deleted_at is null;
/* Multi-server Render worker registry (admin-managed failover pool + optional Render service IDs for real bandwidth metrics). */
create table if not exists render_workers (
  id text primary key,
  label text not null default '',
  url text not null unique,
  service_id text not null default '',
  api_key_env text not null default '',
  priority int not null default 100,
  enabled boolean not null default true,
  bytes_in bigint not null default 0,
  bytes_out bigint not null default 0,
  created_at timestamptz not null default now()
);
alter table render_workers add column if not exists api_key_env text not null default '';
`;

export function ensureBackupSchema() {
  if (!hasRemoteDb() || !backupConfigured()) return Promise.resolve(false);
  if (!g.__nestBackupSchema) {
    g.__nestBackupSchema = backupPool()
      .query(SCHEMA)
      .then(() => true)
      .catch((e) => {
        g.__nestBackupSchema = null;
        console.error('backup schema init skipped:', e?.message || e);
        return false;
      });
  }
  return g.__nestBackupSchema;
}

function isReadQuery(text) {
  return /^\s*(select|with)\b/i.test(String(text || ''));
}

export function ready() {
  if (!g.__nestSchema) {
    g.__nestSchema = (hasRemoteDb()
      ? pool().query(SCHEMA)
      : getPglite().then((db) => db.exec(SCHEMA))
    ).catch((e) => { g.__nestSchema = null; throw e; });
  }
  return g.__nestSchema;
}

export async function query(text, params) {
  if (hasRemoteDb()) {
    try {
      await ready();
      const res = await pool().query(text, params);
      g.__nestDbFallback = false;
      return res;
    } catch (primaryErr) {
      if (backupConfigured() && isReadQuery(text)) {
        try {
          if (!g.__nestBackupSchema) await ensureBackupSchema();
          const res = await backupPool().query(text, params);
          g.__nestDbFallback = true;
          console.warn('[db] serving read from DATABASE_URL_BACKUP:', primaryErr?.message || primaryErr);
          return res;
        } catch (_) {
          // Throw original error if backup also fails
        }
      }
      throw primaryErr;
    }
  }
  await ready();
  const db = await getPglite();
  return db.query(text, params);
}

export async function tx(fn) {
  await ready();
  if (hasRemoteDb()) {
    const c = await pool().connect();
    try {
      await c.query('begin');
      const out = await fn(c);
      await c.query('commit');
      return out;
    } catch (e) {
      try { await c.query('rollback'); } catch (_) {}
      throw e;
    } finally {
      c.release();
    }
  }
  const db = await getPglite();
  return db.transaction(async (t) => fn(t));
}