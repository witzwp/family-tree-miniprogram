/** Real TCP regression: an active slow archive response must not outlive TTL. */
const os = require('os');
const path = require('path');
const fs = require('fs');
process.env.DATABASE_PATH = path.join(os.tmpdir(), `family-tree-expiry-node-${process.pid}.db`);
process.env.EXPORT_DIR = path.join(os.tmpdir(), `family-tree-expiry-node-files-${process.pid}`);
process.env.DEV_AUTH = '1';
process.env.NODE_ENV = 'test';
delete process.env.WX_APPSECRET;

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { once } = require('events');
const request = require('supertest');
const app = require('../src/app');
const db = require('../src/db/connection');
const exportService = require('../src/services/exportService');

test('TTL cleanup aborts a genuine active HTTP download and is idempotent', async t => {
  t.after(() => {
    exportService.stopCleanup();
    db.close();
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(process.env.DATABASE_PATH + suffix, { force: true });
    fs.rmSync(process.env.EXPORT_DIR, { recursive: true, force: true });
  });
  const login = await request(app).post('/api/auth/login').send({ code: 'dev-expiry-node' });
  const token = login.body.data.token;
  const family = await request(app).post('/api/families').set('Authorization', `Bearer ${token}`)
    .send({ name: '虚构过期家族' });
  const familyId = family.body.data.id;
  const created = await request(app).post('/api/exports').set('Authorization', `Bearer ${token}`)
    .send({ familyId, format: 'xlsx' });
  let task;
  for (let i = 0; i < 100; i += 1) {
    const polled = await request(app).get(`/api/exports/${created.body.data.id}`).set('Authorization', `Bearer ${token}`);
    task = polled.body.data;
    if (task.status !== 'generating') break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(task.status, 'ready');
  const issued = await request(app).post(`/api/exports/${task.id}/download-url`).set('Authorization', `Bearer ${token}`);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const client = http.get({
    host: '127.0.0.1', port: server.address().port,
    path: issued.body.data.downloadUrl,
    headers: { Authorization: `Bearer ${token}`, 'x-export-test-slow': '1' },
  });
  client.on('error', () => {});
  const response = await once(client, 'response').then(([res]) => res);
  response.on('error', () => {});
  t.after(async () => {
    response.destroy();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.complete, false);
  db.prepare("UPDATE export_tasks SET expires_at = '2000-01-01T00:00:00Z' WHERE id = ?").run(task.id);
  const aborted = once(response, 'aborted').then(() => true, () => false);
  exportService.cleanupExpired(db);
  exportService.cleanupExpired(db);
  assert.equal(await aborted, true);
  assert.equal(response.complete, false);
  assert.equal(response.readableEnded, false);
  for (let i = 0; i < 100; i += 1) {
    if (!db.prepare('SELECT * FROM export_tasks WHERE id = ?').get(task.id)) break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(db.prepare('SELECT * FROM export_tasks WHERE id = ?').get(task.id), undefined);
  assert.equal(fs.existsSync(path.join(process.env.EXPORT_DIR, `${task.id}.xlsx`)), false);
});
