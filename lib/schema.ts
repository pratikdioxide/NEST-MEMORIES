// Same tables as db/schema.sql. The app runs these automatically when a table or column is missing,
// so an existing database is upgraded the first time the site needs the new part.
export const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS albums (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    event_date DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `ALTER TABLE albums ADD COLUMN IF NOT EXISTS event_date DATE`,
  `UPDATE albums SET event_date = created_at::date WHERE event_date IS NULL`,
  `ALTER TABLE albums ALTER COLUMN event_date SET DEFAULT CURRENT_DATE`,
  `ALTER TABLE albums ALTER COLUMN event_date SET NOT NULL`,
  `CREATE TABLE IF NOT EXISTS media (
    id BIGSERIAL PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('photo','video')),
    file_id TEXT NOT NULL,
    thumb_id TEXT,
    file_unique_id TEXT NOT NULL UNIQUE,
    message_id BIGINT,
    name TEXT,
    mime TEXT,
    size BIGINT,
    width INT,
    height INT,
    duration INT,
    caption TEXT,
    taken_at TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'lobby' CHECK (status IN ('lobby','timeline')),
    album_id INT REFERENCES albums(id) ON DELETE SET NULL,
    media_group_id TEXT,
    source TEXT NOT NULL DEFAULT 'web' CHECK (source IN ('web','telegram')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS media_status_taken_idx ON media (status, taken_at DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS media_album_idx ON media (album_id, taken_at DESC, id DESC)`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    count INT NOT NULL,
    reset_at TIMESTAMPTZ NOT NULL
  )`,
];
