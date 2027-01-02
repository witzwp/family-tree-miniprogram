'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');
const { migrate } = require('../src/db/migrate');

test('annual grant migration preserves linked occurrence and runs idempotently', () => {
  // a8836ed introduced subscription_grants before occurrence binding existed.
  // Read the checked-in pre-002 upgrade directly; exported source trees need no .git directory.
  const baseline = fs.readFileSync(path.join(__dirname, '../src/db/schema.sql'), 'utf8');
  const upgrade = fs.readFileSync(path.join(__dirname, '../src/db/migrations/001_birthday_reminders.sql'), 'utf8');
  const oldSchema = baseline.slice(0, baseline.indexOf('-- 生日提醒：')) + upgrade;
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(oldSchema);
  migrate(db);
  const userId = db.prepare('INSERT INTO users(openid) VALUES (?)').run('legacy-linked-user').lastInsertRowid;
  const familyId = db.prepare('INSERT INTO families(name) VALUES (?)').run('Legacy family').lastInsertRowid;
  const memberId = db.prepare('INSERT INTO members(family_id,name,birth_date) VALUES (?,?,?)').run(familyId, 'Legacy member', '1990-01-15').lastInsertRowid;
  const grantId = db.prepare('INSERT INTO subscription_grants(user_id,family_id,member_id,offset_days,client_request_id,template_id) VALUES (?,?,?,?,?,?)')
    .run(userId, familyId, memberId, 0, 'legacy-linked-grant', 'template').lastInsertRowid;
  db.prepare('INSERT INTO birthday_reminders(user_id,family_id,member_id,occurrence_date,offset_days,scheduled_for_utc,grant_id,status) VALUES (?,?,?,?,?,?,?,?)')
    .run(userId, familyId, memberId, '2027-01-15', 0, '2027-01-15T01:00:00.000Z', grantId, 'pending_consent');
  // Simulate an interrupted upgrade: version metadata exists, required column does not.
  db.prepare('DROP INDEX idx_subscription_grant_occurrence').run();
  db.prepare('ALTER TABLE subscription_grants DROP COLUMN occurrence_date').run();
  migrate(db);
  migrate(db);
  expect(db.prepare('SELECT occurrence_date FROM subscription_grants WHERE id = ?').get(grantId).occurrence_date).toBe('2027-01-15');
  expect(db.prepare('SELECT COUNT(*) n FROM schema_migrations WHERE version = 2').get().n).toBe(1);
  db.close();
});

test('existing v2 database upgrades once and preserves prior rows', () => {
  const oldSchema = fs.readFileSync(path.join(__dirname, '../src/db/schema.sql'), 'utf8')
    .split('-- 生日提醒：')[0];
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
