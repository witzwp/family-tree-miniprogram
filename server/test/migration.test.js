'use strict';

const { execFileSync } = require('node:child_process');
const Database = require('better-sqlite3');
const { migrate } = require('../src/db/migrate');

test('existing v2 database upgrades once and preserves prior rows', () => {
  const oldSchema = execFileSync('git', ['show', 'HEAD:server/src/db/schema.sql'], { encoding: 'utf8' });
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(oldSchema);
  const userId = db.prepare('INSERT INTO users(openid) VALUES (?)').run('existing-openid').lastInsertRowid;
  const familyId = db.prepare('INSERT INTO families(name) VALUES (?)').run('Existing family').lastInsertRowid;
  const memberId = db.prepare('INSERT INTO members(family_id, name, birth_date) VALUES (?, ?, ?)')
    .run(familyId, 'Existing member', '1990-01-15').lastInsertRowid;
  migrate(db);
  migrate(db);
  expect(db.prepare('SELECT openid FROM users WHERE id = ?').get(userId).openid).toBe('existing-openid');
  expect(db.prepare('SELECT name, birth_date FROM members WHERE id = ?').get(memberId))
    .toEqual({ name: 'Existing member', birth_date: '1990-01-15' });
  for (const table of ['user_reminder_settings', 'member_reminder_settings', 'subscription_grants', 'birthday_reminders', 'push_attempts', 'scheduler_leases']) {
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)).toEqual({ name: table });
  }
  expect(db.prepare('SELECT COUNT(*) n FROM schema_migrations WHERE version = 1').get().n).toBe(1);
  db.close();
});
