#!/usr/bin/env node
'use strict';

/**
 * 本地独立验证：真实 Express/SQLite + 微信 DevTools 页面。
 * 默认要求真实 UI；只有显式 --allow-mock-login 才允许 mock wx.login 和头像回调。
 * 只杀本脚本启动的后端；临时 DB 和 DevTools 自动化会话在本轮结束时清理。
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
const args = process.argv.slice(2);
const allowMock = args.includes('--allow-mock-login');
const port = Number(process.env.FACTORY_VERIFY_PORT || 3100);
const autoPort = Number(process.env.FACTORY_VERIFY_AUTO_PORT || 9421);
const cli = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli';
const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
const evidence = process.env.FACTORY_EVIDENCE_DIR || path.join(root, 'factory/artifacts/verify-local', timestamp);
fs.mkdirSync(evidence, { recursive: true });
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'family-tree-verify-'));
const dbPath = path.join(temp, 'family-tree.db');
const logs = [];
const consoleLines = [];
const exceptionLines = [];
let child;
let miniProgram;
let backendPid;
let backendLog;

function record(name, value) {
  logs.push({ name, ...value });
  fs.writeFileSync(path.join(evidence, 'steps.json'), JSON.stringify(logs, null, 2));
}
function writeJson(name, value) {
  fs.writeFileSync(path.join(evidence, name), JSON.stringify(value, null, 2));
}
function request(url, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: options.method || 'GET', headers: { 'Content-Type': 'application/json', ...options.headers } }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        let parsed;
        try { parsed = JSON.parse(body); } catch { parsed = body; }
        if (options.includeToken !== false && parsed && parsed.data && parsed.data.token) {
          parsed = { ...parsed, data: { ...parsed.data, token: '[REDACTED]' } };
        }
        resolve({ status: res.statusCode, body: parsed, raw: body });
      });
    });
    req.setTimeout(5000, () => req.destroy(new Error('HTTP timeout')));
    req.on('error', reject);
    if (options.body) req.write(JSON.stringify(options.body));
    req.end();
  });
}
function runCli() {
  const result = spawnSync(cli, ['auto', '--project', root, '--auto-port', String(autoPort), '--trust-project'], {
    encoding: 'utf8', timeout: 45000,
  });
  fs.writeFileSync(path.join(evidence, 'devtools-cli.log'), `${result.stdout || ''}\n${result.stderr || ''}`);
  record('devtools-auto', { exitCode: result.status, signal: result.signal, autoPort });
  if (result.status !== 0) throw new Error('DevTools auto CLI failed');
}
async function screenshot(name) {
  const file = path.join(evidence, `${name}.png`);
  await miniProgram.screenshot({ path: file });
  record('screenshot', { file });
}
async function currentPage(name) {
  const page = await miniProgram.currentPage();
  const result = { path: page.path, query: page.query, data: page ? await page.data() : null };
  writeJson(`${name}.json`, result);
  return page;
}
async function stopBackend() {
  if (!child) return;
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
    await Promise.race([
      new Promise(resolve => child.once('exit', resolve)),
      new Promise(resolve => setTimeout(resolve, 5000)),
    ]);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
  if (child.stdout) child.stdout.destroy();
  if (child.stderr) child.stderr.destroy();
  fs.closeSync(backendLog);
  record('backend-cleanup', { pid: backendPid, stopped: child.exitCode !== null || child.signalCode !== null });
}
function finishEvidence(conclusion, error) {
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(dbPath + suffix, { force: true });
  fs.rmSync(temp, { recursive: true, force: true });
  record('temp-database-cleanup', { removed: !fs.existsSync(dbPath) });
  const summary = {
    conclusion,
    project: root,
    backend: { port, databasePath: '[temporary]', pid: backendPid },
    ui: { autoPort, mockLogin: allowMock, realWechatLogin: !allowMock },
    steps: logs,
    tempDatabaseRemoved: !fs.existsSync(dbPath),
    error: error ? String(error.stack || error) : null,
  };
  writeJson('summary.json', summary);
  writeJson('console.json', consoleLines);
  writeJson('exceptions.json', exceptionLines);
  fs.writeFileSync(path.join(evidence, 'steps.json'), JSON.stringify(logs, null, 2));
  for (const name of fs.readdirSync(evidence)) {
    if (name === 'manifest.sha256') continue;
    const file = path.join(evidence, name);
    if (!fs.statSync(file).isFile()) continue;
    const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    fs.appendFileSync(path.join(evidence, 'manifest.sha256'), `${hash}  ${name}\n`);
  }
  console.log(JSON.stringify({ conclusion, evidence, mockLogin: allowMock, error: error && error.message }, null, 2));
}

async function main() {
  if (!Number.isInteger(port) || port < 1024) throw new Error('请指定独立高端口');
  const occupied = await request(`http://127.0.0.1:${port}/api/health`).catch(() => null);
  if (occupied) throw new Error(`端口 ${port} 已有 HTTP 服务，拒绝当作本次验证实例`);
  const requireFromTools = createRequire('/Users/wizhang/factory/verification-tools/package.json');
  const automator = requireFromTools('miniprogram-automator');
  if (requireFromTools('miniprogram-automator/package.json').version !== '0.13.0') throw new Error('automator 版本未固定');
  backendLog = fs.openSync(path.join(evidence, 'backend.log'), 'w');
  child = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(root, 'server'),
    detached: true,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      PORT: String(port),
      DATABASE_PATH: dbPath,
      DEV_AUTH: '1',
      WX_APPSECRET: '',
      WX_APPID: '',
      INVITATION_SECRET: '',
      SESSION_TTL_DAYS: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  backendPid = child.pid;
  child.stdout.on('data', chunk => { fs.writeSync(backendLog, chunk); });
  child.stderr.on('data', chunk => { fs.writeSync(backendLog, chunk); });
  child.on('error', error => { failure = error; });
  record('backend-launch', { argv: [process.execPath, 'src/index.js'], port, pid: backendPid });
  let ready;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`后端提前退出 ${child.exitCode}`);
    try { ready = await request(`http://127.0.0.1:${port}/api/health`); if (ready.status === 200) break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.equal(ready && ready.status, 200, '独立后端 health 非 200');
  assert.equal(ready.body.code, 0);
  record('doctor', { health: ready });
  const unauthenticated = await request(`http://127.0.0.1:${port}/api/auth/status`);
  assert.equal(unauthenticated.status, 401, '未认证接口应 401');
  record('doctor-auth-boundary', unauthenticated);
  runCli();
  miniProgram = await automator.connect({ wsEndpoint: `ws://127.0.0.1:${autoPort}` });
  miniProgram.on('console', event => consoleLines.push(event));
  miniProgram.on('exception', event => exceptionLines.push(event));
  await miniProgram.evaluate(apiBaseUrl => {
    wx.setStorageSync('apiBaseUrl', apiBaseUrl);
  }, `http://127.0.0.1:${port}`);
  record('api-base-override', { url: `http://127.0.0.1:${port}`, credentialsIncluded: false, scope: 'simulator storage' });
  await miniProgram.reLaunch('/pages/welcome/index');
  await miniProgram.callWxMethod('removeStorageSync', 'authToken');
  await miniProgram.callWxMethod('removeStorageSync', 'currentFamilyId');
  await miniProgram.callWxMethod('removeStorageSync', 'pendingInvitationScene');
  await miniProgram.evaluate(apiBaseUrl => {
    wx.setStorageSync('apiBaseUrl', apiBaseUrl);
  }, `http://127.0.0.1:${port}`);
  await miniProgram.evaluate(() => {
    const app = getApp();
    app.globalData.userInfo = null;
    app.globalData.memberInfo = null;
    app.globalData.familyInfo = null;
    app.globalData.currentFamilyId = null;
    app.globalData.isLoggedIn = false;
    app.globalData.isRegistered = false;
  });
  record('simulator-test-state-reset', { keys: ['authToken', 'currentFamilyId', 'pendingInvitationScene'], apiBaseUrl: `http://127.0.0.1:${port}`, appGlobalData: 'logged-out', scope: 'this mini-program simulator only' });
  let page = await miniProgram.reLaunch('/pages/login/index');
  await page.waitFor(1000);
  page = await miniProgram.currentPage();
  assert.equal(page.path, 'pages/login/index', '清理本项目模拟器登录态后仍不在登录页');
  await screenshot('01-login');
  const nickname = await page.$('.nickname-input');
  assert.ok(nickname, '缺少 .nickname-input');
  await nickname.input(`工厂验收-${Date.now() % 100000}`);
  const avatar = await page.$('.avatar-btn');
  assert.ok(avatar, '缺少 .avatar-btn');
  if (allowMock) {
    await miniProgram.mockWxMethod('login', { code: 'dev-factory-verifier' });
    await avatar.trigger('chooseavatar', { avatarUrl: '/images/default-avatar.png' });
    record('mock-boundary', { wxLogin: true, chooseAvatar: true });
  }
  await page.waitFor(async () => (await page.data()).canSubmit === true);
  const login = await page.$('.login-btn');
  await login.tap();
  await page.waitFor(2000);
  page = await currentPage('02-after-login');
  assert.equal(page.path, 'pages/welcome/index', '真实登录后未进入欢迎页');
  await screenshot('02-welcome');
  const start = await page.$('.action-section .btn-primary');
  assert.ok(start, '缺少欢迎页开始登记按钮');
  await start.tap();
  await page.waitFor(1000);
  page = await currentPage('03-register-profile');
  assert.equal(page.path, 'pages/register/profile');
  const name = await page.$('.form-input');
  assert.ok(name, '登记页缺少 .form-input');
  await name.input('工厂验收成员');
  await screenshot('03-register-profile');
  record('mapped-feature', { feature: 'onboarding', observed: ['登录页', '欢迎页', '基本信息页'], assertedNameInput: true });
  await verifyInvitationPoster();
  if (exceptionLines.length > 0) throw new Error('页面有运行时 exception，请查看 exceptions.json');
}

/** Drives the real family page and its credential-unavailable poster state. */
async function verifyInvitationPoster() {
  const login = await request(`http://127.0.0.1:${port}/api/auth/login`, {
    method: 'POST', body: { code: 'dev-factory-poster', nickName: '海报验收成员' }, includeToken: false,
  });
  assert.equal(login.status, 200);
  const posterToken = login.body.data.token;
  const created = await request(`http://127.0.0.1:${port}/api/families`, {
    method: 'POST', headers: { Authorization: `Bearer ${posterToken}` },
    body: { name: '工厂邀请海报验收家族' },
  });
  assert.equal(created.status, 201);
  record('poster-fixture', { familyId: created.body.data.id, backend: 'isolated DEV_AUTH', source: 'isolated authenticated HTTP API, not production QR' });
  const posterSession = await request(`http://127.0.0.1:${port}/api/auth/status`, {
    headers: { Authorization: `Bearer ${posterToken}` }, includeToken: false,
  });
  assert.equal(posterSession.status, 200, 'fixture token must be valid before UI navigation');
  record('poster-session', { status: posterSession.status, userId: posterSession.body.data && posterSession.body.data.userInfo.id });
  await miniProgram.evaluate(token => {
    wx.setStorageSync('authToken', token);
    getApp().globalData.currentFamilyId = null;
    getApp().globalData.familyInfo = null;
  }, posterToken);
  const probe = await miniProgram.evaluate(() => new Promise(resolve => {
    const apiBaseUrl = wx.getStorageSync('apiBaseUrl');
    const token = wx.getStorageSync('authToken');
    wx.request({
      url: `${apiBaseUrl}/api/auth/status`,
      header: { Authorization: `Bearer ${token}` },
      success: result => resolve({ apiBaseUrl, hasToken: Boolean(token), status: result.statusCode, code: result.data && result.data.code }),
      fail: error => resolve({ apiBaseUrl, hasToken: Boolean(token), error: error.errMsg }),
    });
  }));
  record('poster-in-app-probe', probe);
  await miniProgram.reLaunch('/pages/family/tree');
  await miniProgram.evaluate(familyId => {
    getApp().globalData.currentFamilyId = familyId;
    getApp().globalData.familyInfo = { name: '工厂邀请海报验收家族' };
  }, created.body.data.id);
  await miniProgram.reLaunch('/pages/family/tree');
  await new Promise(resolve => setTimeout(resolve, 1200));
  const beforePoster = await miniProgram.currentPage();
  record('before-poster-navigation', { path: beforePoster.path, query: beforePoster.query });
  assert.equal(beforePoster.path, 'pages/family/tree', 'fixture login should remain on family page');
  await miniProgram.evaluate(familyId => {
    getApp().globalData.currentFamilyId = familyId;
    getApp().globalData.familyInfo = { name: '工厂邀请海报验收家族' };
  }, created.body.data.id);
  let page = await miniProgram.currentPage();
  await page.waitFor(1500);
  page = await miniProgram.currentPage();
  assert.equal(page.path, 'pages/family/tree');
  const entry = await page.$('.poster-entry');
  assert.ok(entry, '家谱页缺少「分享海报」入口');
  assert.equal((await entry.text()).trim(), '分享海报');
  await entry.tap();
  await page.waitFor(800);
  page = await currentPage('04-poster-content-preview');
  assert.equal(page.path, 'pages/family/poster');
  const previewData = await page.data();
  assert.equal(previewData.status, 'preview', '生成前应展示海报内容说明');
  assert.equal(previewData.posterData.familyName, '工厂邀请海报验收家族');
  await screenshot('04-poster-content-preview');
  record('poster-preview', { familyName: true, invitationCopy: true, entryInstructions: true, defaultAvatar: true, privacyNotice: true });
  const generate = await page.$('.generate-btn');
  assert.ok(generate, '缺少生成海报按钮');
  await generate.tap();
  await page.waitFor(async () => ['ready', 'error'].includes((await page.data()).status), { timeout: 15000 });
  page = await currentPage('05-poster-unavailable');
  const unavailableData = await page.data();
  assert.equal(unavailableData.status, 'error', '缺少凭据时不应显示可分享海报');
  assert.match(unavailableData.errorMessage, /AppID\/AppSecret|邀请签名|小程序码/);
  assert.equal(unavailableData.imagePath, '', '失败时不应生成海报图片');
  const previewImage = await page.$('.poster-image');
  assert.equal(previewImage, null, '无凭据时不应出现伪可分享海报');
  const retry = await page.$('.retry-btn');
  assert.ok(retry, '生成失败后应有重试入口');
  await screenshot('05-poster-unavailable');
  record('poster-unavailable', {
    observedStatus: unavailableData.status, message: unavailableData.errorMessage, retryVisible: true,
    conclusion: 'UI failure path observed; successful QR/Canvas/album acceptance remains BLOCKED',
  });
  await miniProgram.callWxMethod('removeStorageSync', 'authToken');
  await miniProgram.callWxMethod('removeStorageSync', 'pendingInvitationScene');
  page = await miniProgram.reLaunch('/pages/family/poster?scene=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
  await page.waitFor(800);
  page = await currentPage('06-invitation-login');
  assert.equal(page.path, 'pages/family/poster');
  const invitationLoginData = await page.data();
  assert.equal(invitationLoginData.status, 'login', '邀请落地页应要求登录');
  assert.equal(invitationLoginData.invitation, null, '登录前不应获得邀请数据');
  await screenshot('06-invitation-login');
  record('mapped-feature', {
    feature: 'invitation-poster', observed: ['家谱入口', '生成前内容', '凭据不可用', '失败重试', '邀请登录'],
    blocked: ['真实微信码返回', '真实扫码进入', 'Canvas 真机渲染', '相册真实保存与拒绝重授权'],
  });
  await miniProgram.callWxMethod('removeStorageSync', 'pendingInvitationScene');
  await miniProgram.callWxMethod('removeStorageSync', 'authToken');
  await miniProgram.callWxMethod('removeStorageSync', 'currentFamilyId');
  await miniProgram.callWxMethod('removeStorageSync', 'apiBaseUrl');
  await miniProgram.evaluate(() => {
    const app = getApp();
    app.globalData.currentFamilyId = null;
    app.globalData.familyInfo = null;
    app.globalData.userInfo = null;
  });
  record('poster-simulator-cleanup', { keys: ['pendingInvitationScene', 'authToken', 'currentFamilyId', 'apiBaseUrl'] });
}

let failure = null;
main().catch(error => { failure = error; }).finally(async () => {
  if (miniProgram) await miniProgram.disconnect().catch(() => {});
  await stopBackend();
  await finishEvidence(failure ? 'BLOCKED' : 'PASS', failure);
  process.exitCode = failure ? 1 : 0;
});
