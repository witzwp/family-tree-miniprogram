'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  acceptanceEvidenceGaps,
  fetchOpenIssues,
  ghIntakeArgs,
  intake,
  normalizeIssue,
  triageIssue,
} = require('../lib/intake');
const {makePlan} = require('../bin/writeback');
const fixtures = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/issues.json'), 'utf8'));
const config = require('../config/factory.json');
const repoRoot = path.resolve(__dirname, '../..');
const scriptEnv = {...process.env, PATH: '/usr/bin:/bin'};

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'family-tree-factory-test-'));
  return {
    root,
    stateDir: path.join(root, 'state'),
    cardsDir: path.join(root, 'cards'),
    cleanup: () => fs.rmSync(root, {recursive: true, force: true}),
  };
}

function sha(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

test('固定 gh 参数读取全部 open Issue，不按 assignee 过滤', () => {
  const args = ghIntakeArgs(config);
  assert.deepEqual(args.slice(0, 5), ['issue', 'list', '--repo', 'witzwp/family-tree-miniprogram', '--state']);
  assert.ok(args.includes('open'));
  assert.ok(!args.includes('--assignee'));
  let observed;
  const issues = fetchOpenIssues(config, (command, argv, options) => {
    observed = {command, argv, options};
    return JSON.stringify(fixtures);
  });
  assert.equal(observed.command, 'gh');
  assert.deepEqual(observed.argv, args);
  assert.equal(observed.options.shell, false);
  assert.equal(issues[0].number, 7);
  assert.equal(issues.length, 5);
});

test('排除标签优先于 factory，非 factory 不入队', () => {
  assert.equal(triageIssue(normalizeIssue(fixtures[3]), config).category, 'excluded');
  assert.equal(triageIssue(normalizeIssue(fixtures[4]), config).category, 'not_factory');
});

test('缺验收标准进入 needs_info，不进入实现', () => {
  assert.deepEqual(triageIssue(normalizeIssue(fixtures[2]), config), {
    eligible: true,
    category: 'needs_info',
    reasons: ['缺少 ## 验收标准'],
  });
});

test('稳定排序、纯文本恶意/多行标题、完整 intake 幂等', (t) => {
  const dir = workspace();
  t.after(dir.cleanup);
  const first = intake({issues: fixtures, config, stateDir: dir.stateDir, cardsDir: dir.cardsDir, repoRoot});
  assert.deepEqual(first.results.map((entry) => entry.number), [7, 10, 11, 12, 13]);
  assert.equal(first.results.find((entry) => entry.number === 7).action, 'created');
  const queueFile = path.join(dir.stateDir, 'queue.json');
  const queue = JSON.parse(fs.readFileSync(queueFile, 'utf8'));
  assert.deepEqual(queue.issues.map((entry) => entry.number), [7, 11, 13]);
  assert.equal(queue.issues.find((entry) => entry.number === 11).status, 'needs_info');
  const card = fs.readFileSync(path.join(dir.cardsDir, 'issue-7.md'), 'utf8');
  assert.ok(card.includes('$(touch /tmp/factory-must-not-exist)'));
  assert.ok(card.includes('`touch /tmp/factory-must-not-exist-too`'));
  assert.ok(card.includes('多行标题\\n'));
  assert.ok(!fs.existsSync('/tmp/factory-must-not-exist'));
  assert.ok(!fs.existsSync('/tmp/factory-must-not-exist-too'));
  assert.ok(!fs.existsSync('/tmp/factory-body-must-not-exist'));
  const files = ['queue.json', '../cards/issue-7.md', '../cards/issue-13.md'];
  const before = files.map((name) => sha(path.join(dir.stateDir, name)));
  const second = intake({issues: fixtures, config, stateDir: dir.stateDir, cardsDir: dir.cardsDir, repoRoot});
  assert.deepEqual(second.results.filter((entry) => entry.action !== 'skipped').map((entry) => entry.action), ['unchanged', 'unchanged', 'unchanged']);
  assert.deepEqual(files.map((name) => sha(path.join(dir.stateDir, name))), before);
  assert.ok(!fs.existsSync('/tmp/factory-must-not-exist'));
  assert.ok(!fs.existsSync('/tmp/factory-must-not-exist-too'));
  assert.ok(!fs.existsSync('/tmp/factory-body-must-not-exist'));
});

test('同一输入数组重复 Issue 拒绝处理', (t) => {
  const dir = workspace();
  t.after(dir.cleanup);
  assert.throws(() => intake({issues: [fixtures[0], fixtures[0]], config, stateDir: dir.stateDir, cardsDir: dir.cardsDir, repoRoot}), /重复/);
});

test('真实 v2 基线的 features 引用被明确列为缺口，不伪造 UI 证据', () => {
  const gaps = acceptanceEvidenceGaps('- [ ] 按 `features/login-register.md` 留证', repoRoot);
  assert.ok(gaps.some((gap) => gap.includes('features/login-register.md')));
});

test('Issue 的 features 引用解析到真实验证技能，不误判已有地图', () => {
  assert.deepEqual(acceptanceEvidenceGaps('- [ ] 按 `features/family-tree.md` 留证', repoRoot), []);
  assert.ok(acceptanceEvidenceGaps('- [ ] 按 `features/statistics.md` 留证', repoRoot).some((gap) => gap.includes('features/statistics.md')));
  assert.ok(acceptanceEvidenceGaps('- [ ] 按 `features/member-search.md` 留证', repoRoot).some((gap) => gap.includes('features/member-search.md')));
});

test('缺真实特性地图的真实 Issue 分诊为 needs_info', () => {
  const issue = normalizeIssue({...fixtures[0], body: '## 目标\n真实验证。\n\n## 验收标准\n- [ ] 按 `features/login-register.md` 留证'});
  const dir = workspace();
  try {
    const report = intake({issues: [issue], config, stateDir: dir.stateDir, cardsDir: dir.cardsDir, repoRoot});
    assert.equal(report.results[0].category, 'awaiting_owner');
    const queue = JSON.parse(fs.readFileSync(path.join(dir.stateDir, 'queue.json'), 'utf8'));
    assert.equal(queue.issues[0].status, 'needs_info');
  } finally {
    dir.cleanup();
  }
});

test('writeback 只有 dry-run 计划，展示纯文本正文和关闭前置条件', (t) => {
  const dir = workspace();
  t.after(dir.cleanup);
  const issue = normalizeIssue(fixtures[0]);
  const plan = makePlan({
    issue,
    commit: 'a'.repeat(40),
    summary: {implementationSummary: '摘要中的 $(...) 仍是纯文本', conclusion: 'PASS', acceptance: [{criterion: '测试', result: 'pass'}]},
    evidence: dir.root,
    pr: 123,
  });
  assert.equal(plan.mode, 'dry-run');
  assert.equal(plan.githubWritesExecuted, false);
  assert.ok(plan.commentBody.includes('本地证据'));
  assert.ok(plan.commentBody.includes('没有上传证据'));
  assert.ok(plan.requiredBeforeExecution.some((line) => line.includes('pr_merged')));
  assert.throws(() => makePlan({issue, commit: '$(bad)', summary: {}, evidence: dir.root}), /完整小写 SHA/);
});

test('intake CLI 的 --issue 筛选不会丢弃其他已入队 Issue', (t) => {
  const dir = workspace();
  t.after(dir.cleanup);
  const env = {...scriptEnv, FACTORY_STATE_DIR: dir.stateDir};
  const script = path.join(__dirname, '../bin/intake.js');
  const fixturePath = path.join(__dirname, 'fixtures/issues.json');
  execFileSync(process.execPath, [script, '--input', fixturePath], {encoding: 'utf8', env});
  const result = execFileSync(process.execPath, [script, '--input', fixturePath, '--issue', '7'], {encoding: 'utf8', env});
  const queue = JSON.parse(fs.readFileSync(path.join(dir.stateDir, 'queue.json'), 'utf8'));
  assert.equal(JSON.parse(result).githubWrites, false);
  assert.equal(queue.issues.length, 3);
  assert.ok(fs.existsSync(path.join(dir.stateDir, 'issue-7.md')));
});
