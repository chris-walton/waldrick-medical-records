-- App users (invited Google accounts) and their login sessions.
-- Sign-in happens through Supabase (Google); the Worker only lets in emails listed here,
-- plus OWNER_EMAIL, which is created as the first admin on its first sign-in.

CREATE TABLE users (
  id                TEXT PRIMARY KEY,
  email             TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role              TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  family_member_id  TEXT REFERENCES family_members(id) ON DELETE SET NULL,
  invited_by        TEXT,
  last_login_at     TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

-- id is the SHA-256 hex of the cookie token, so a leaked table can't be replayed.
CREATE TABLE sessions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);

CREATE INDEX idx_sessions_user ON sessions(user_id);
