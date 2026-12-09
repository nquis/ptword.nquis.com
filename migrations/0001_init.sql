-- Passaporte dos Verbos (ptword.nquis.com)
-- Cloudflare D1 SQLite schema for Google-authenticated user progress

CREATE TABLE IF NOT EXISTS user_progress (
  user_id      TEXT PRIMARY KEY,
  email        TEXT NOT NULL,
  name         TEXT,
  avatar_url   TEXT,
  learned_mask TEXT NOT NULL DEFAULT '',
  chapter      INTEGER NOT NULL DEFAULT 0,
  shuffle      INTEGER NOT NULL DEFAULT 0,
  updated_at   INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_user_progress_updated ON user_progress(updated_at);
