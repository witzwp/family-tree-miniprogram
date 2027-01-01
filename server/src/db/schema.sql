-- 家族树 SQLite 数据库结构 v2.0
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  openid        TEXT UNIQUE NOT NULL,
  unionid       TEXT,
  avatar_url    TEXT,
  nickname      TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  token      TEXT UNIQUE NOT NULL,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token);

CREATE TABLE IF NOT EXISTS families (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  name           TEXT NOT NULL,
  description    TEXT,
  root_member_id INTEGER,
  created_by     INTEGER REFERENCES users(id),
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS members (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  family_id        INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  user_id          INTEGER REFERENCES users(id),
  name             TEXT NOT NULL,
  gender           TEXT CHECK (gender IN ('male', 'female') OR gender IS NULL),
  birth_date       TEXT,
  death_date       TEXT,
  birthplace       TEXT,
  current_location TEXT,
  phone            TEXT,
  wechat_id        TEXT,
  avatar           TEXT,
  bio              TEXT,
  father_id        INTEGER REFERENCES members(id),
  mother_id        INTEGER REFERENCES members(id),
  spouse_id        INTEGER REFERENCES members(id),
  generation       INTEGER NOT NULL DEFAULT 1,
  created_by       INTEGER REFERENCES users(id),
  updated_by       INTEGER REFERENCES users(id),
  is_verified      INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at       TEXT
);
CREATE INDEX IF NOT EXISTS idx_members_family ON members(family_id);
CREATE INDEX IF NOT EXISTS idx_members_father ON members(father_id);
CREATE INDEX IF NOT EXISTS idx_members_mother ON members(mother_id);
CREATE INDEX IF NOT EXISTS idx_members_spouse ON members(spouse_id);

CREATE TABLE IF NOT EXISTS family_members (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  member_id INTEGER REFERENCES members(id) ON DELETE CASCADE,
  user_id   INTEGER REFERENCES users(id) ON DELETE CASCADE,
  role      TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (family_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_family_members_user ON family_members(user_id);

-- 档案导出任务：下载原令牌只返回给创建者，数据库仅存 SHA-256 摘要。
CREATE TABLE IF NOT EXISTS export_tasks (
  id                TEXT PRIMARY KEY,
  family_id         INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  user_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  format            TEXT NOT NULL CHECK (format IN ('xlsx', 'pdf')),
  include_contacts  INTEGER NOT NULL DEFAULT 0,
  status            TEXT NOT NULL CHECK (status IN ('generating', 'ready', 'failed', 'revoked')),
  file_path         TEXT,
  file_name         TEXT,
  download_token_hash TEXT UNIQUE,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at        TEXT NOT NULL,
  revoked_at        TEXT,
  last_downloaded_at TEXT,
  error_message     TEXT
);
CREATE INDEX IF NOT EXISTS idx_export_tasks_user ON export_tasks(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_export_tasks_expiry ON export_tasks(status, expires_at);
