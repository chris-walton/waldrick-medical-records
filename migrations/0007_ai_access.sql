-- AI access: lets a family member connect ChatGPT, Claude or Gemini to CorgiCare
-- through the MCP server at /mcp. Permissions are resolved on every MCP call, so a
-- change here (or an admin switching AI off) applies to the next tool call.

-- An admin decides who may use AI at all. ai_setup_at is set once the user saves
-- their AI settings for the first time; until then the AI page shows the intro.
ALTER TABLE users ADD COLUMN ai_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN ai_setup_at TEXT;

-- Guardians manage a family member's AI sharing, e.g. parents for a child with no
-- login. The user linked to a member (users.family_member_id) always manages it too.
-- Admins assign guardians in Settings -> Family access.
CREATE TABLE member_guardians (
  family_member_id  TEXT NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at        TEXT NOT NULL,
  PRIMARY KEY (family_member_id, user_id)
);
CREATE INDEX idx_member_guardians_user ON member_guardians(user_id);

-- What the user's own AI connection may do, per data area. No row = no access.
-- bucket: emergency | profile | records | vitals | schedule | documents
CREATE TABLE ai_scopes (
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bucket      TEXT NOT NULL,
  access      TEXT NOT NULL CHECK (access IN ('read', 'write')),
  updated_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, bucket)
);

-- What another user's AI may do with a family member's data. Set by whoever manages
-- that member (linked user or guardian). No row = no access.
CREATE TABLE ai_shares (
  family_member_id  TEXT NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
  grantee_user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bucket            TEXT NOT NULL,
  access            TEXT NOT NULL CHECK (access IN ('read', 'write')),
  updated_by        TEXT,
  updated_at        TEXT NOT NULL,
  PRIMARY KEY (family_member_id, grantee_user_id, bucket)
);
CREATE INDEX idx_ai_shares_grantee ON ai_shares(grantee_user_id);

-- Personal access tokens for clients that take a pasted bearer token (Claude Code,
-- Claude Desktop config, Gemini CLI). ChatGPT and claude.ai use OAuth instead, whose
-- grants live in the OAUTH_KV namespace. Only the SHA-256 of the token is stored.
CREATE TABLE ai_tokens (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label         TEXT NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,
  hint          TEXT NOT NULL,          -- last 4 characters, to tell tokens apart
  created_at    TEXT NOT NULL,
  last_used_at  TEXT
);
CREATE INDEX idx_ai_tokens_user ON ai_tokens(user_id);

-- One row per MCP tool call, shown on the AI page.
CREATE TABLE ai_activity (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client            TEXT,               -- OAuth client name or token label
  tool              TEXT NOT NULL,
  family_member_id  TEXT REFERENCES family_members(id) ON DELETE SET NULL,
  access            TEXT NOT NULL CHECK (access IN ('read', 'write')),
  target_id         TEXT,               -- id of the row read or written, when there is one
  ok                INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL
);
CREATE INDEX idx_ai_activity_user ON ai_activity(user_id, created_at);
CREATE INDEX idx_ai_activity_member ON ai_activity(family_member_id, created_at);
