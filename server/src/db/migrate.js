'use strict';

const fs = require('fs');
const path = require('path');

/** Apply each checked-in upgrade once; schema.sql remains safe for new databases. */
function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  const directory = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(directory).filter((file) => /^\d+_.+\.sql$/.test(file)).sort();
  const applied = db.prepare('SELECT version FROM schema_migrations').all().map((row) => row.version);
  for (const file of files) {
    const version = Number(file.split('_')[0]);
    if (file.startsWith('002_')) {
      // Each 002 effect converges independently: existing columns must not hide missing
      // annual indexes or unbackfilled legacy grants. Never reset schema_migrations.
      const columns = db.prepare('PRAGMA table_info(subscription_grants)').all().map((column) => column.name);
      db.transaction(() => {
        if (!columns.includes('occurrence_date')) {
          db.prepare('ALTER TABLE subscription_grants ADD COLUMN occurrence_date TEXT').run();
        }
        db.exec(`CREATE INDEX IF NOT EXISTS idx_subscription_grant_occurrence
          ON subscription_grants(user_id, member_id, offset_days, occurrence_date, status)`);
        db.prepare(`UPDATE subscription_grants SET occurrence_date = (
          SELECT occurrence_date FROM birthday_reminders WHERE birthday_reminders.grant_id = subscription_grants.id
        ) WHERE occurrence_date IS NULL`).run();
        db.prepare('INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)')
          .run(version, new Date().toISOString());
      })();
      continue;
    }
    if (applied.includes(version)) continue;
    const sql = fs.readFileSync(path.join(directory, file), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)')
        .run(version, new Date().toISOString());
    })();
  }
}

if (require.main === module) {
  const db = require('./connection');
  migrate(db);
  db.close();
  console.log('Birthday reminder migrations applied');
}

module.exports = { migrate };
