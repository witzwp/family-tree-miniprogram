'use strict';

const Database = require('better-sqlite3');
const schema = require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/db/schema.sql'), 'utf8');

function memoryDb() {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(schema);
  return db;
}

function addUser(db, openid = 'test-openid') {
  return Number(db.prepare('INSERT INTO users(openid) VALUES (?)').run(openid).lastInsertRowid);
}

function addFamily(db, name = 'Test family') {
  return Number(db.prepare('INSERT INTO families(name) VALUES (?)').run(name).lastInsertRowid);
}

function joinFamily(db, familyId, userId) {
  db.prepare("INSERT INTO family_members(family_id, user_id, role) VALUES (?, ?, 'member')").run(familyId, userId);
}

function addMember(db, familyId, name = 'Member', birthDate = '1990-01-15', deathDate = null) {
  return Number(db.prepare('INSERT INTO members(family_id, name, birth_date, death_date) VALUES (?, ?, ?, ?)')
    .run(familyId, name, birthDate, deathDate).lastInsertRowid);
}

function setup(db) {
  const userId = addUser(db);
  const familyId = addFamily(db);
  joinFamily(db, familyId, userId);
  const memberId = addMember(db, familyId);
  return { userId, familyId, memberId };
}

module.exports = { memoryDb, addUser, addFamily, joinFamily, addMember, setup };
