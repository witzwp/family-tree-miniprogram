#!/usr/bin/env node
'use strict';

/**
 * Real DevTools page driver for the Issue #11 birthday list. Uses a temporary SQLite DB,
 * explicit mock wx.login and DEV_AUTH, never a real WeChat subscription/delivery request.
 * Requires the documented miniprogram-automator installation and a logged-in DevTools.
 */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../../../..');
const port = Number(process.env.FACTORY_VERIFY_PORT || 43872);
const autoPort = Number(process.env.FACTORY_VERIFY_AUTO_PORT || 9422);
const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
const evidence = process.env.FACTORY_EVIDENCE_DIR || path.join(root, 'factory/artifacts/verify-birthday', timestamp);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'family-tree-birthday-'));
const dbPath = path.join(temp, 'family-tree.db');
const cli = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli';
const steps = [];
let backend;
let miniProgram;
let failure;

function record(name, data) {
  steps.push({ name, ...data });
  fs.writeFileSync(path.join(evidence, 'steps.json'), JSON.stringify(steps, null, 2));
}
function api(method, route, body, token) {
  return new Promise((resolve, reject) => {
    const req = http.request(`http://127.0.0.1:${port}${route}`, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => {
        const parsed = JSON.parse(text);
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.setTimeout(5000, () => req.destroy(new Error('request timeout')));
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}
function sanitize(value) {
  return JSON.parse(JSON.stringify(value, (key, item) => ['token', 'openid', 'phone', 'wechatId'].includes(key) ? '[REDACTED]' : item));
}
async function main() {
  fs.mkdirSync(evidence, { recursive: true });
  const occupied = await api('GET', '/api/health').catch(() => null);
  assert.equal(occupied, null, `port ${port} is occupied`);
  backend = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(root, 'server'),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port), DATABASE_PATH: dbPath,
      DEV_AUTH: '1', WX_APPSECRET: '', BIRTHDAY_REMINDERS_ENABLED: 'false', WX_BIRTHDAY_TEMPLATE_ID: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = fs.openSync(path.join(evidence, 'backend.log'), 'w');
  backend.stdout.on('data', (chunk) => fs.writeSync(log, chunk));
  backend.stderr.on('data', (chunk) => fs.writeSync(log, chunk));
  let ready;
  for (let i = 0; i < 40; i += 1) {
    ready = await api('GET', '/api/health').catch(() => null);
    if (ready && ready.status === 200) break;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.equal(ready && ready.status, 200);
  const login = await api('POST', '/api/auth/login', { code: 'dev-birthday-driver', nickName: 'Birthday driver' });
  assert.equal(login.status, 200);
  const token = login.body.data.token;
  const user = await api('GET', '/api/auth/status', null, token);
  const family = await api('POST', '/api/families', { name: 'Birthday UI family' }, token);
  assert.equal(family.status, 201);
  const familyId = family.body.data.id;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const Database = require(path.join(root, 'server/node_modules/better-sqlite3'));
  const db = new Database(dbPath);
  const memberId = db.prepare('INSERT INTO members(family_id,user_id,name,birth_date) VALUES (?,?,?,?)')
    .run(familyId, user.body.data.userInfo.id, '生日页面成员', `1990-${today.slice(5)}`).lastInsertRowid;
  db.prepare('INSERT INTO members(family_id,name,birth_date,death_date) VALUES (?,?,?,?)')
    .run(familyId, '已故展示成员', `1950-${today.slice(5)}`, '2020-01-01');
  db.prepare('INSERT INTO members(family_id,name,birth_date) VALUES (?,?,?)').run(familyId, '无效生日成员', '2023-02-29');
  db.close();
  const birthdays = await api('GET', `/api/birthdays?familyId=${familyId}`, null, token);
  assert.equal(birthdays.status, 200);
  assert.equal(birthdays.body.data.members.length, 2);
  assert.equal(birthdays.body.data.members[0].countdownDays, 0);
  assert.equal(birthdays.body.data.members[1].isDeceased, true);
  fs.writeFileSync(path.join(evidence, 'birthdays-response.json'), JSON.stringify(sanitize(birthdays), null, 2));
  record('real-backend', { familyId, memberId, status: birthdays.status, countdown: 0, deceasedMarked: true, invalidExcluded: true });
  const automator = createRequire('/Users/wizhang/factory/verification-tools/package.json')('miniprogram-automator');
  const cliResult = spawnSync(cli, ['auto', '--project', root, '--auto-port', String(autoPort), '--trust-project'], { encoding: 'utf8', timeout: 45000 });
  fs.writeFileSync(path.join(evidence, 'devtools-cli.log'), `${cliResult.stdout || ''}\n${cliResult.stderr || ''}`);
  assert.equal(cliResult.status, 0);
  const output = `${cliResult.stdout || ''}\n${cliResult.stderr || ''}`;
  const portReport = output.match(/"autoPort"\s*:\s*(\d+)/);
  const actualAutoPort = portReport ? Number(portReport[1]) : autoPort;
  record('devtools-auto', { requestedAutoPort: autoPort, actualAutoPort });
  miniProgram = await automator.connect({ wsEndpoint: `ws://127.0.0.1:${actualAutoPort}` });
  await miniProgram.mockWxMethod('login', { code: 'dev-birthday-driver' });
  await miniProgram.evaluate((authToken, currentFamilyId) => {
    wx.setStorageSync('authToken', authToken);
    wx.setStorageSync('currentFamilyId', currentFamilyId);
    const app = getApp();
    app.globalData.isLoggedIn = true;
    app.globalData.currentFamilyId = currentFamilyId;
    app.globalData.familyInfo = { id: currentFamilyId, name: 'Birthday UI family' };
  }, token, familyId);
  await miniProgram.evaluate((apiBaseUrl) => {
    const originalWxRequest = wx.request;
    wx.request = (requestOptions) => originalWxRequest({
      ...requestOptions,
      url: requestOptions.url.replace(/^http:\/\/127\.0\.0\.1:3000/, apiBaseUrl),
    });
  }, `http://127.0.0.1:${port}`);
  miniProgram.on('console', (event) => record('page-console', { event: sanitize(event) }));
  miniProgram.on('exception', (event) => record('page-exception', { event }));
  const page = await miniProgram.reLaunch(`/pages/birthday/index?familyId=${familyId}`);
  await page.waitFor(1500);
  const data = await page.data();
  assert.equal(page.path, 'pages/birthday/index');
  assert.equal(data.members.length, 2, `birthday page error=${data.error}`);
  assert.equal(data.members[0].countdownText, '今天');
  assert.equal(data.members[1].isDeceased, true);
  assert.equal(data.templateConfigured, false);
  assert.equal(data.pushEnabled, false);
  const cards = await page.$$('.birthday-card');
  assert.equal(cards.length, 2);
  await miniProgram.screenshot({ path: path.join(evidence, 'birthday-list.png') });
  fs.writeFileSync(path.join(evidence, 'birthday-page.json'), JSON.stringify(sanitize(data), null, 2));
  record('real-page', { path: page.path, cards: cards.length, noAuthorizationOnLoad: true, mockBoundary: 'wx.login and DEV_AUTH only' });
  await (await page.$('.birthday-card .member-heading')).trigger('tap');
  await page.waitFor(1000);
  const detail = await miniProgram.currentPage();
  assert.equal(detail.path, 'pages/member/detail');
  const detailData = await detail.data();
  assert.equal(Number(detailData.memberId), Number(memberId));
  await miniProgram.screenshot({ path: path.join(evidence, 'member-detail.png') });
  record('member-deep-link', { path: detail.path, memberId, backendAuthorization: true });
}

main().catch((error) => { failure = error; }).finally(async () => {
  if (miniProgram) await miniProgram.disconnect().catch(() => {});
  if (backend && backend.exitCode === null) {
    backend.kill('SIGTERM');
    await Promise.race([new Promise((resolve) => backend.once('exit', resolve)), new Promise((resolve) => setTimeout(resolve, 3000))]);
  }
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(dbPath + suffix, { force: true });
  fs.rmSync(temp, { recursive: true, force: true });
  const summary = { conclusion: failure ? 'BLOCKED' : 'LOCAL_PAGE_PASS', mockLogin: true, realWechatConsent: 'BLOCKED', realDelivery: 'BLOCKED', persistentTimer: 'NOT_STARTED', temporaryDatabaseRemoved: !fs.existsSync(dbPath), error: failure && String(failure.stack || failure) };
  fs.writeFileSync(path.join(evidence, 'summary.json'), JSON.stringify(summary, null, 2));
  for (const file of fs.readdirSync(evidence)) {
    if (file === 'manifest.sha256' || !fs.statSync(path.join(evidence, file)).isFile()) continue;
    fs.appendFileSync(path.join(evidence, 'manifest.sha256'), `${crypto.createHash('sha256').update(fs.readFileSync(path.join(evidence, file))).digest('hex')}  ${file}\n`);
  }
  console.log(JSON.stringify({ ...summary, evidence }, null, 2));
  process.exitCode = failure ? 1 : 0;
});
