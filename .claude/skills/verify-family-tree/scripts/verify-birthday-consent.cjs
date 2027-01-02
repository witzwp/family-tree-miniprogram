#!/usr/bin/env node
'use strict';

/** DevTools local configured-template journey. Public template ID only; all WeChat calls are mocks. */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../../../..');
const port = Number(process.env.FACTORY_VERIFY_PORT || 43877);
const requestedAutoPort = Number(process.env.FACTORY_VERIFY_AUTO_PORT || 9428);
const publicTemplateId = process.env.FACTORY_TEST_TEMPLATE_ID || 'local-public-birthday-template';
const localConfig = path.join(root, 'miniprogram/config.reminder.local.js');
const evidence = process.env.FACTORY_EVIDENCE_DIR || path.join(root, 'factory/artifacts/verify-birthday-consent', new Date().toISOString().replace(/[:.]/g, '-'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'birthday-consent-'));
const dbPath = path.join(temp, 'journey.db');
const cli = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli';
let backend;
let miniProgram;
let failure;
let wroteConfig = false;
const steps = [];
function record(name, data) {
  steps.push({ name, ...data });
  fs.mkdirSync(evidence, { recursive: true });
  fs.writeFileSync(path.join(evidence, 'steps.json'), JSON.stringify(steps, null, 2));
}
function api(method, route, body, token) {
  return new Promise((resolve, reject) => {
    const req = http.request(`http://127.0.0.1:${port}${route}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(text) }); } catch (error) { reject(error); } });
    });
    req.setTimeout(5000, () => req.destroy(new Error('request timeout')));
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}
async function main() {
  fs.mkdirSync(evidence, { recursive: true });
  assert.equal(await api('GET', '/api/health').catch(() => null), null, `port ${port} occupied`);
  assert.ok(!fs.existsSync(localConfig), 'refusing to overwrite existing local reminder config');
  fs.writeFileSync(localConfig, `'use strict';\nmodule.exports = { birthdayTemplateId: ${JSON.stringify(publicTemplateId)} };\n`);
  wroteConfig = true;
  backend = spawn(process.execPath, ['src/index.js'], { cwd: path.join(root, 'server'), env: {
    PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port), DATABASE_PATH: dbPath,
    DEV_AUTH: '0', WX_APPID: 'local-mock-appid', WX_APPSECRET: 'local-not-a-real-secret',
    WX_BIRTHDAY_TEMPLATE_ID: publicTemplateId, BIRTHDAY_REMINDERS_ENABLED: 'true',
  }, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = fs.openSync(path.join(evidence, 'backend.log'), 'w');
  backend.stdout.on('data', (chunk) => fs.writeSync(log, chunk));
  backend.stderr.on('data', (chunk) => fs.writeSync(log, chunk));
  let ready;
  for (let i = 0; i < 50; i += 1) { ready = await api('GET', '/api/health').catch(() => null); if (ready && ready.status === 200) break; await new Promise((r) => setTimeout(r, 200)); }
  assert.equal(ready && ready.status, 200);
  const Database = require(path.join(root, 'server/node_modules/better-sqlite3'));
  const db = new Database(dbPath);
  const userId = Number(db.prepare('INSERT INTO users(openid) VALUES (?)').run('local-mock-openid').lastInsertRowid);
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token,user_id,expires_at) VALUES (?,?,?)').run(token, userId, new Date(Date.now() + 3600000).toISOString());
  const familyId = Number(db.prepare('INSERT INTO families(name) VALUES (?)').run('Local consent family').lastInsertRowid);
  db.prepare('INSERT INTO family_members(family_id,user_id) VALUES (?,?)').run(familyId, userId);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const memberId = Number(db.prepare('INSERT INTO members(family_id,name,birth_date) VALUES (?,?,?)').run(familyId, '公开模板配置成员', `1990-${today.slice(5)}`).lastInsertRowid);
  db.close();
  await api('PUT', '/api/reminders/settings', { familyId, enabled: true, offsets: [0] }, token);
  const flags = await api('GET', '/api/reminders/capability', null, token);
  assert.deepEqual(flags.body.data, { templateConfigured: true, appConfigured: true, pushEnabled: true });
  const automator = createRequire('/Users/wizhang/factory/verification-tools/package.json')('miniprogram-automator');
  const result = spawnSync(cli, ['auto', '--project', root, '--auto-port', String(requestedAutoPort), '--trust-project'], { encoding: 'utf8', timeout: 45000 });
  fs.writeFileSync(path.join(evidence, 'devtools-cli.log'), `${result.stdout || ''}\n${result.stderr || ''}`);
  assert.equal(result.status, 0);
  const output = `${result.stdout || ''}\n${result.stderr || ''}`;
  const actualAutoPort = Number((output.match(/"autoPort"\s*:\s*(\d+)/) || [0, requestedAutoPort])[1]);
  miniProgram = await automator.connect({ wsEndpoint: `ws://127.0.0.1:${actualAutoPort}` });
  await miniProgram.mockWxMethod('login', { code: 'local-mock-login' });
  await miniProgram.evaluate((authToken, currentFamilyId, apiBaseUrl) => {
    wx.setStorageSync('authToken', authToken); wx.setStorageSync('currentFamilyId', currentFamilyId);
    Object.assign(getApp().globalData, { isLoggedIn: true, currentFamilyId, familyInfo: { id: currentFamilyId, name: 'Local consent family' }, localConsentCalls: [] });
    const original = wx.request;
    wx.request = (options) => original({ ...options, url: options.url.replace(/^http:\/\/127\.0\.0\.1:3000/, apiBaseUrl) });
    wx.requestSubscribeMessage = (options) => {
      getApp().globalData.localConsentCalls.push([...options.tmplIds]);
      const response = {}; response[options.tmplIds[0]] = 'accept'; setTimeout(() => options.success(response), 0);
    };
  }, token, familyId, `http://127.0.0.1:${port}`);
  const page = await miniProgram.reLaunch(`/pages/birthday/index?familyId=${familyId}`);
  await page.waitFor(2000);
  const before = await page.data();
  assert.equal(before.templateConfigured, true); assert.equal(before.appConfigured, true); assert.equal(before.pushEnabled, true);
  assert.equal(before.members[0].enabled, true);
  assert.equal(await miniProgram.evaluate(() => getApp().globalData.localConsentCalls.length), 0);
  await (await page.$('.authorize-btn')).trigger('tap');
  await page.waitFor(1500);
  const after = await page.data();
  const calls = await miniProgram.evaluate(() => getApp().globalData.localConsentCalls);
  assert.deepEqual(calls, [[publicTemplateId]]);
  assert.equal(after.members[0].nodes[0].latestDeliveryStatus, 'subscribed-awaiting-schedule');
  const audit = new Database(dbPath);
  const grant = audit.prepare('SELECT occurrence_date,offset_days,status FROM subscription_grants WHERE member_id = ?').get(memberId);
  const reminder = audit.prepare('SELECT occurrence_date,offset_days,status,grant_id FROM birthday_reminders WHERE member_id = ?').get(memberId);
  audit.close();
  assert.equal(grant.occurrence_date, reminder.occurrence_date); assert.equal(grant.status, 'accepted'); assert.ok(reminder.grant_id);
  await miniProgram.screenshot({ path: path.join(evidence, 'configured-consent.png') });
  fs.writeFileSync(path.join(evidence, 'page.json'), JSON.stringify(after, null, 2));
  fs.writeFileSync(path.join(evidence, 'ledger.json'), JSON.stringify({ grant, reminder }, null, 2));
  record('configured-public-template', { flags: flags.body.data, subscribeMockCalls: calls, grant, reminder, runtimeTemplateInjection: false });
}

main().catch((error) => { failure = error; }).finally(async () => {
  if (miniProgram) await miniProgram.disconnect().catch(() => {});
  if (backend && backend.exitCode === null) { backend.kill('SIGTERM'); await Promise.race([new Promise((r) => backend.once('exit', r)), new Promise((r) => setTimeout(r, 3000))]); }
  if (wroteConfig) fs.rmSync(localConfig, { force: true });
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(dbPath + suffix, { force: true });
  fs.rmSync(temp, { recursive: true, force: true });
  const summary = { conclusion: failure ? 'BLOCKED' : 'LOCAL_CONFIGURED_CONSENT_PASS', publicTemplateConfigured: wroteConfig, runtimeTemplateInjection: false, realWechatConsent: 'BLOCKED', realDelivery: 'BLOCKED', realDevice: 'BLOCKED', localConfigRemoved: !fs.existsSync(localConfig), temporaryDatabaseRemoved: !fs.existsSync(dbPath), error: failure && String(failure.stack || failure) };
  fs.mkdirSync(evidence, { recursive: true });
  fs.writeFileSync(path.join(evidence, 'summary.json'), JSON.stringify(summary, null, 2));
  for (const file of fs.readdirSync(evidence)) { if (file === 'manifest.sha256' || !fs.statSync(path.join(evidence, file)).isFile()) continue; fs.appendFileSync(path.join(evidence, 'manifest.sha256'), `${crypto.createHash('sha256').update(fs.readFileSync(path.join(evidence, file))).digest('hex')}  ${file}\n`); }
  console.log(JSON.stringify({ ...summary, evidence }, null, 2)); process.exitCode = failure ? 1 : 0;
});
