-- Issue #11 upgrade migration. Apply once inside BEGIN IMMEDIATE; do not rebuild existing tables.
-- Fresh databases execute src/db/schema.sql, which contains these definitions.
CREATE TABLE IF NOT EXISTS user_reminder_settings (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id       INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  enabled         INTEGER CHECK (enabled IN (0, 1) OR enabled IS NULL),
  offsets_json    TEXT,
  updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, family_id)
);

CREATE TABLE IF NOT EXISTS member_reminder_settings (
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id       INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  member_id       INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  enabled         INTEGER CHECK (enabled IN (0, 1) OR enabled IS NULL),
  offsets_json    TEXT,
  updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, member_id),
  UNIQUE (user_id, family_id, member_id)
);
CREATE INDEX IF NOT EXISTS idx_member_reminder_family ON member_reminder_settings(family_id, member_id);

CREATE TABLE IF NOT EXISTS subscription_grants (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id         INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  member_id         INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  offset_days       INTEGER NOT NULL CHECK (offset_days BETWEEN 0 AND 30),
  client_request_id TEXT NOT NULL,
  template_id       TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted', 'consumed', 'invalidated')),
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  consumed_at       TEXT,
  UNIQUE (user_id, client_request_id)
);
CREATE INDEX IF NOT EXISTS idx_subscription_grant_node ON subscription_grants(user_id, member_id, offset_days, status);

CREATE TABLE IF NOT EXISTS birthday_reminders (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id           INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id         INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  member_id         INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  occurrence_date   TEXT NOT NULL,
  offset_days       INTEGER NOT NULL CHECK (offset_days BETWEEN 0 AND 30),
  scheduled_for_utc TEXT NOT NULL,
  grant_id          INTEGER REFERENCES subscription_grants(id),
  status            TEXT NOT NULL CHECK (status IN ('pending_consent', 'scheduled', 'sending', 'sent', 'failed_retryable', 'failed_permanent', 'unknown', 'cancelled', 'skipped_ineligible')),
  last_error_code   TEXT,
  last_error_message TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, member_id, occurrence_date, offset_days),
  UNIQUE (grant_id)
);
CREATE INDEX IF NOT EXISTS idx_birthday_reminder_claim ON birthday_reminders(status, scheduled_for_utc);
CREATE INDEX IF NOT EXISTS idx_birthday_reminder_member ON birthday_reminders(user_id, family_id, member_id, occurrence_date);

CREATE TABLE IF NOT EXISTS push_attempts (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  reminder_id       INTEGER NOT NULL REFERENCES birthday_reminders(id) ON DELETE CASCADE,
  attempt_no        INTEGER NOT NULL CHECK (attempt_no > 0),
  status            TEXT NOT NULL CHECK (status IN ('sending', 'succeeded', 'failed_retryable', 'failed_permanent', 'unknown')),
  wx_errcode        INTEGER,
  wx_msgid          TEXT,
  http_status       INTEGER,
  started_at        TEXT NOT NULL,
  finished_at       TEXT,
  UNIQUE (reminder_id, attempt_no)
);
CREATE INDEX IF NOT EXISTS idx_push_attempt_reminder ON push_attempts(reminder_id, attempt_no);

CREATE TABLE IF NOT EXISTS scheduler_leases (
  name        TEXT PRIMARY KEY,
  owner_id    TEXT NOT NULL,
  acquired_at TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);
