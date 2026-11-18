// Same tables as db/schema.sql. The app runs these automatically if a table is missing.
export const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS albums (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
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
  `CREATE INDEX IF NOT EXISTS media_album_idx ON media (album_id)`,
  `CREATE TABLE IF NOT EXISTS tributes (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    key TEXT PRIMARY KEY,
    count INT NOT NULL,
    reset_at TIMESTAMPTZ NOT NULL
  )`,
];