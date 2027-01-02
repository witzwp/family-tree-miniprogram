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
      const columns = db.prepare('PRAGMA table_info(subscription_grants)').all().map((column) => column.name);
      if (columns.includes('occurrence_date')) {
        db.prepare('INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)')
          .run(version, new Date().toISOString());
        continue;
      }
      // A version row alone must not suppress repair of an interrupted/incomplete upgrade.
    } else if (applied.includes(version)) {
      continue;
    }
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
