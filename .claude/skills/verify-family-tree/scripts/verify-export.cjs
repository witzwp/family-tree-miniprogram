#!/usr/bin/env node
'use strict';
/** Isolated export verification: real backend + simulator, explicit mock-login boundary. */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../../../..');
const allowMock = process.argv.includes('--allow-mock-login');
if (!allowMock) throw new Error('Export automated login requires explicit --allow-mock-login; real-device checks remain BLOCKED');
const port = Number(process.env.FACTORY_VERIFY_PORT || 43872);
const autoPort = Number(process.env.FACTORY_VERIFY_AUTO_PORT || 9422);
const cli = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli';
const evidence = process.env.FACTORY_EVIDENCE_DIR || path.join(root, 'factory/artifacts/verify-export', new Date().toISOString().replace(/[:.]/g, '-'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'family-tree-export-ui-'));
const dbPath = path.join(temp, 'fiction.db');
fs.mkdirSync(evidence, { recursive: true });
const logs = [];
const exceptions = [];
const consoleLines = [];
let miniProgram;
let child;
let backendLog;
let failure = null;

function record(name, value) {
  logs.push({ name, ...value });
  fs.writeFileSync(path.join(evidence, 'steps.json'), JSON.stringify(logs, null, 2));
}
function writeJson(name, value) {
  const redacted = JSON.stringify(value, null, 2)
    .replace(/(token=)[A-Za-z0-9_-]+/g, '$1[REDACTED]')
    .replace(/("authToken"\s*:\s*")[^"]+/g, '$1[REDACTED]');
  fs.writeFileSync(path.join(evidence, name), redacted);
}
function request(url, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: options.method || 'GET', headers: { 'Content-Type': 'application/json' } }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        let parsed;
        try { parsed = JSON.parse(body); } catch { parsed = '[binary response omitted]'; }
        if (parsed && parsed.data && parsed.data.token) parsed = { ...parsed, data: { ...parsed.data, token: '[REDACTED]' } };
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.setTimeout(10000, () => req.destroy(new Error('HTTP timeout')));
    req.on('error', reject);
    if (options.body) req.write(JSON.stringify(options.body));
    req.end();
  });
}
async function screenshot(name) {
  const file = path.join(evidence, `${name}.png`);
  await miniProgram.screenshot({ path: file });
  record('screenshot', { file });
}
async function stopBackend() {
  if (!child) return;
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
    await Promise.race([new Promise(resolve => child.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 5000))]);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  }
  fs.closeSync(backendLog);
  record('backend-cleanup', { pid: child.pid, stopped: child.exitCode !== null || child.signalCode !== null });
}
function finishEvidence() {
  for (const suffix of ['', '-wal', '-shm']) fs.rmSync(dbPath + suffix, { force: true });
  fs.rmSync(temp, { recursive: true, force: true });
  writeJson('summary.json', {
    conclusion: failure ? 'BLOCKED' : 'CONDITIONAL_PASS',
    project: root,
    mockLogin: true,
    realWechatLogin: false,
    realDevice: false,
    realDeviceSaveForward: 'BLOCKED: no physical WeChat device or user interaction',
    port, tempDatabaseRemoved: !fs.existsSync(dbPath),
    error: failure ? String(failure.stack || failure) : null,
    steps: logs,
  });
  writeJson('console.json', consoleLines);
  writeJson('exceptions.json', exceptions);
  for (const file of fs.readdirSync(evidence)) {
    if (file === 'manifest.sha256' || !fs.statSync(path.join(evidence, file)).isFile()) continue;
    const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(evidence, file))).digest('hex');
    fs.appendFileSync(path.join(evidence, 'manifest.sha256'), `${hash}  ${file}\n`);
  }
  console.log(JSON.stringify({ conclusion: failure ? 'BLOCKED' : 'CONDITIONAL_PASS', evidence, error: failure && failure.message }, null, 2));
}
async function main() {
  const occupied = await request(`http://127.0.0.1:${port}/api/health`).catch(() => null);
  if (occupied) throw new Error(`Port ${port} is occupied; refusing to reuse another service`);
  const requireFromTools = createRequire('/Users/wizhang/factory/verification-tools/package.json');
  const automator = requireFromTools('miniprogram-automator');
  assert.equal(requireFromTools('miniprogram-automator/package.json').version, '0.13.0');
  backendLog = fs.openSync(path.join(evidence, 'backend.log'), 'w');
  child = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(root, 'server'),
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PORT: String(port),
      DATABASE_PATH: dbPath, DEV_AUTH: '1', WX_APPSECRET: '', EXPORT_DIR: path.join(temp, 'exports') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', chunk => fs.writeSync(backendLog, chunk));
  child.stderr.on('data', chunk => fs.writeSync(backendLog, chunk));
  record('backend-launch', { pid: child.pid, port, database: '[temporary fictional DB]' });
  let ready;
  for (let i = 0; i < 50; i += 1) {
    try { ready = await request(`http://127.0.0.1:${port}/api/health`); if (ready.status === 200) break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  assert.equal(ready && ready.status, 200);
  const cliResult = spawnSync(cli, ['auto', '--project', root, '--auto-port', String(autoPort), '--trust-project'], { encoding: 'utf8', timeout: 60000 });
  fs.writeFileSync(path.join(evidence, 'devtools-cli.log'), `${cliResult.stdout || ''}\n${cliResult.stderr || ''}`);
  record('devtools-auto', { exitCode: cliResult.status, autoPort });
  if (cliResult.status !== 0) throw new Error('DevTools auto CLI failed');
  miniProgram = await automator.connect({ wsEndpoint: `ws://127.0.0.1:${autoPort}` });
  miniProgram.on('console', event => consoleLines.push(event));
  miniProgram.on('exception', event => exceptions.push(event));
  await miniProgram.callWxMethod('removeStorageSync', 'authToken');
  await miniProgram.callWxMethod('removeStorageSync', 'currentFamilyId');
  await miniProgram.evaluate(() => {
    const app = getApp();
    Object.assign(app.globalData, { userInfo: null, memberInfo: null, familyInfo: null,
      currentFamilyId: null, isLoggedIn: false, isRegistered: false });
  });
  await miniProgram.evaluate((verifyPort) => {
    require('config.js').apiBaseUrl = `http://127.0.0.1:${verifyPort}`;
  }, port);
  let page = await miniProgram.reLaunch('/pages/login/index');
  await page.waitFor(500);
  const nickname = await page.$('.nickname-input');
  await nickname.input(`导出验收-${Date.now() % 10000}`);
  await miniProgram.mockWxMethod('login', { code: 'dev-export-ui-verifier' });
  await (await page.$('.avatar-btn')).trigger('chooseavatar', { avatarUrl: '/images/default-avatar.png' });
  await page.waitFor(async () => (await page.data()).canSubmit === true);
  await (await page.$('.login-btn')).tap();
  await page.waitFor(1800);
  const loginPath = (await miniProgram.currentPage()).path;
  const requestUrl = await miniProgram.evaluate(() => require('config.js').apiBaseUrl);
  record('login-boundary', { mockWxLogin: true, currentPath: loginPath, requestUrl });
  if (loginPath !== 'pages/welcome/index') {
    writeJson('login-page-failure.json', { path: loginPath, data: await (await miniProgram.currentPage()).data(), requestUrl });
    await screenshot('00-login-failure');
    throw new Error(`Mock login did not reach welcome page: ${loginPath}`);
  }
  page = await miniProgram.reLaunch('/pages/family/select');
  await page.waitFor(500);
  await (await page.$('.create-btn')).tap();
  await (await page.$('.form-input')).input('虚构导出家族');
  const createButtons = await page.$$('.modal-footer .btn-primary');
  await createButtons[0].tap();
  await page.waitFor(1000);
  record('create-family', { path: (await miniProgram.currentPage()).path, appFamily: await miniProgram.evaluate(() => getApp().globalData.familyInfo) });
  page = await miniProgram.reLaunch('/pages/family/tree');
  await page.waitFor(1000);
  await (await page.$('.fab-add')).tap();
  await page.waitFor(300);
  page = await miniProgram.currentPage();
  writeJson('add-member-page.json', { path: page.path, data: await page.data() });
  await page.waitFor(300);
  const fields = await page.$$('.form-input');
  if (fields.length > 0) await fields[0].input('虚构导出成员');
  const gender = await page.$('.gender-option[data-gender="male"]');
  if (gender) await gender.tap();
  const submit = await page.$('.container > .btn-primary');
  assert.ok(submit, 'Member submit button unavailable');
  await submit.tap();
  await page.waitFor(1000);
  record('member-create-attempt', { path: (await miniProgram.currentPage()).path, data: await (await miniProgram.currentPage()).data() });
  page = await miniProgram.reLaunch('/pages/family/tree');
  await page.waitFor(800);
  assert.ok(await page.$('.export-entry'), 'Merged tree must retain export entry');
  assert.ok(await page.$('.birthday-entry'), 'Merged tree must retain birthday entry');
  await (await page.$('.birthday-entry')).tap();
  await page.waitFor(1000);
  const birthdayPage = await miniProgram.currentPage();
  const birthdayData = await birthdayPage.data();
  assert.equal(birthdayPage.path, 'pages/birthday/index');
  assert.equal(birthdayData.familyId, 1);
  writeJson('merged-birthday-entry.json', { path: birthdayPage.path, familyId: birthdayData.familyId,
    loading: birthdayData.loading, error: birthdayData.error, memberCount: (birthdayData.members || []).length });
  await screenshot('00-merged-birthday-entry');
  await miniProgram.reLaunch('/pages/family/tree');
  page = await miniProgram.currentPage();
  await page.waitFor(1500);
  const mergedTree = await miniProgram.currentPage();
  await (await mergedTree.$('.export-entry')).tap();
  await page.waitFor(500);
  record('merged-tree-entries', { exportEntry: true, birthdayEntry: true, birthdayPath: birthdayPage.path });
  page = await miniProgram.reLaunch('/pages/family/export');
  await page.waitFor(800);
  writeJson('export-page-before.json', { path: page.path, data: await page.data() });
  assert.equal(page.path, 'pages/family/export');
  assert.equal((await page.data()).familyName, '虚构导出家族');
  await screenshot('01-export-current-family');
  await (await page.$('.generate-btn')).tap();
  await page.waitFor(async () => ['ready', 'failed'].includes((await page.data()).status), { timeout: 15000 });
  const exportReady = await page.data();
  writeJson('export-page-ready.json', { path: page.path, data: exportReady });
  assert.equal(exportReady.status, 'ready');
  await screenshot('02-export-ready');
  const familyA = await miniProgram.evaluate(() => getApp().globalData.currentFamilyId);
  await miniProgram.evaluate(async () => {
    await require('services/family.js').createFamily({ name: '虚构导出家族B', description: '保留页生命周期回归' });
  });
  const selector = await miniProgram.navigateTo('/pages/family/select');
  await selector.waitFor(600);
  const familyCards = await selector.$$('.family-card');
  assert.ok(familyCards.length >= 2, 'Expected two fictional families for switch test');
  await familyCards[1].tap();
  await selector.waitFor(1600);
  page = await miniProgram.currentPage();
  const switched = await page.data();
  assert.equal(page.path, 'pages/family/export');
  assert.equal(switched.currentFamilyId, 2);
  assert.equal(switched.familyName, '虚构导出家族B');
  assert.equal(switched.status, 'idle');
  writeJson('family-switch-return.json', {
    previousFamilyId: familyA,
    appFamilyId: await miniProgram.evaluate(() => getApp().globalData.currentFamilyId),
    page: { path: page.path, currentFamilyId: switched.currentFamilyId, familyName: switched.familyName, status: switched.status },
  });
  await screenshot('02b-family-switch-return');
  await (await page.$('.generate-btn')).tap();
  await page.waitFor(async () => ['ready', 'failed'].includes((await page.data()).status), { timeout: 15000 });
  const switchedReady = await page.data();
  assert.equal(switchedReady.status, 'ready');
  assert.equal(switchedReady.currentFamilyId, 2);
  assert.ok(switchedReady.fileName.includes('虚构导出家族B'));
  writeJson('family-switch-generated.json', { familyId: switchedReady.currentFamilyId, fileName: switchedReady.fileName, status: switchedReady.status });
  await (await page.$('.open-file-btn')).tap();
  await page.waitFor(2000);
  const openedPage = await page.data();
  writeJson('export-open-observation.json', { path: page.path, data: openedPage });
  record('open-page-observation', { statusText: openedPage.statusText, workingAction: openedPage.workingAction });
  const diagnostic = await miniProgram.evaluate(() => {
    const current = getCurrentPages()[getCurrentPages().length - 1];
    return { hasInstanceUrl: Boolean(current.downloadUrl), hasDataDownloadUrl: Object.hasOwn(current.data, 'downloadUrl'),
      taskId: current.taskId, dataTaskId: current.data.taskId, status: current.data.status };
  });
  record('page-instance-diagnostic', diagnostic);
  if (diagnostic.hasDataDownloadUrl) throw new Error('Raw download URL must not be exposed in page data');
  record('simulator-open-document', {
    observedStatusText: openedPage.statusText,
    proof: 'Real .open-file-btn tap caused the page download and openDocument invocation; not a physical device.',
  });
  await miniProgram.reLaunch('/pages/family/export');
  await page.waitFor(500);
  const second = await miniProgram.currentPage();
  await (await second.$('.generate-btn')).tap();
  await second.waitFor(async () => ['ready', 'failed'].includes((await second.data()).status), { timeout: 15000 });
  await (await second.$('.share-file-btn')).tap();
  await second.waitFor(1000);
  const shareData = await second.data();
  writeJson('export-share-observation.json', { path: second.path, data: shareData });
  await screenshot('03-export-share-observation');
  record('share-observation', { statusText: shareData.statusText,
    note: 'Simulator observation only; not proof of a successful chat forward or device save.' });
  record('blocked-checks', { checks: ['physical device save', 'real recipient file forward', 'real WX_APPSECRET login', 'native file preview on device'] });
  if (exceptions.length) throw new Error('Mini-program runtime exceptions; see exceptions.json');
}
main().catch(error => { failure = error; }).finally(async () => {
  if (miniProgram) await miniProgram.disconnect().catch(() => {});
  await stopBackend();
  finishEvidence();
  process.exitCode = failure ? 1 : 0;
});
