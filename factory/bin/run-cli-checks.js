#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {intake} = require('../lib/intake');

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'family-tree-factory-cli-'));
const config = JSON.parse(fs.readFileSync(path.join(__dirname, '../config/factory.json'), 'utf8'));
const bin = path.join(__dirname, 'intake.js');
const fixture = path.join(__dirname, '../tests/fixtures/issues.json');
const env = {...process.env, PATH: '/usr/bin:/bin', FACTORY_STATE_DIR: temp};
try {
  const args = ['--input', fixture];
  const first = execFileSync(process.execPath, [bin, ...args], {encoding: 'utf8', env});
  const report = JSON.parse(first);
  const queueFile = path.join(temp, 'queue.json');
  const queue = JSON.parse(fs.readFileSync(queueFile, 'utf8'));
  const hashes = Object.fromEntries(['queue.json', 'issue-7.md'].map((name) => {
    const file = path.join(temp, name);
    return [name, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')];
  }));
  const second = execFileSync(process.execPath, [bin, ...args], {encoding: 'utf8', env});
  for (const [name, hash] of Object.entries(hashes)) {
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(temp, name))).digest('hex'), hash, `${name} 不幂等`);
  }
  assert.equal(queue.issues.length, 3);
  assert.ok(queue.issues.every((issue) => issue.number !== 10));
  assert.ok(queue.issues.every((issue) => issue.number !== 12));
  assert.equal(queue.issues.find((issue) => issue.number === 11).status, 'needs_info');
  assert.equal(JSON.parse(second).results.filter((result) => result.action === 'unchanged').length, 3);
  console.log(JSON.stringify({ok: true, first: report.results, queueEntries: queue.issues.length, secondActions: JSON.parse(second).results.map((result) => result.action)}, null, 2));
} finally {
  fs.rmSync(temp, {recursive: true, force: true});
}
