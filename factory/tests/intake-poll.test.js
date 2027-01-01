'use strict';

const assert = require('node:assert/strict');
const {execFileSync, spawnSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '../..');
const poll = path.join(__dirname, '../bin/intake-poll.js');
const precheck = path.join(__dirname, '../bin/intake-precheck.js');
const configPath = path.join(__dirname, '../config/factory.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

function workspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-tree-intake-poll-test-'));
  const configDir = path.join(dir, 'config');
  fs.mkdirSync(configDir);
  fs.copyFileSync(configPath, path.join(configDir, 'factory.json'));
  return {dir, cleanup: () => fs.rmSync(dir, {recursive: true, force: true})};
}

function run(dir, args = []) {
  return JSON.parse(execFileSync(process.execPath, [poll, '--input', path.join(__dirname, 'fixtures/issues.json'), ...args], {
    encoding: 'utf8', cwd: dir,
    env: {...process.env, FACTORY_STATE_DIR: path.join(dir, 'state')},
  }));
}

function isolatedEnv(dir) {
  return {...process.env, FACTORY_TEST_MODE: '1', FACTORY_CONFIG_FILE: path.join(dir, 'config/factory.json')};
}

test('轮询隔离夹具：变化只报告一次，重复导入不新增、不重复通知', (t) => {
  const dir = workspace();
  t.after(dir.cleanup);
  const first = run(dir.dir);
  assert.equal(first.changedCount, 3);
  assert.deepEqual(first.changed.map((issue) => issue.number), [7, 11, 13]);
  assert.ok(first.changed.every((issue) => fs.existsSync(path.join(dir.dir, 'state', path.basename(issue.card)))));
  assert.equal(first.queue.length, 3);
  assert.equal(first.githubWrites, false);
  assert.equal(first.automaticImplementation, false);

  const second = run(dir.dir);
  assert.equal(second.changedCount, 0);
  assert.deepEqual(second.changed, []);
  assert.equal(second.queue.length, 3);
});

test('标签事件只刷新指定 Issue，保留其他队列项且共享通知去重', (t) => {
  const dir = workspace();
  t.after(dir.cleanup);
  run(dir.dir);
  const one = run(dir.dir, ['--issue', '7']);
  assert.equal(one.changedCount, 0);
  assert.equal(one.queue.length, 3);
  assert.ok(one.queue.some((issue) => issue.number === 11));
  assert.ok(one.queue.some((issue) => issue.number === 13));
  const bad = spawnSync(process.execPath, [poll, '--issue', '7; echo unsafe'], {
    encoding: 'utf8', cwd: dir.dir, env: {...process.env, FACTORY_STATE_DIR: path.join(dir.dir, 'state')},
  });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /需要正整数/);
});

test('precheck 默认通过，显式无人值守实现或 GitHub 写回都会阻断', () => {
  const original = spawnSync(process.execPath, [precheck], {encoding: 'utf8'});
  assert.equal(original.status, 0);
  assert.match(original.stdout, /PASS/);
  for (const flag of ['githubWritesEnabled', 'unattendedImplementationEnabled']) {
    const dir = workspace();
    try {
      const modified = {...config, [flag]: true};
      fs.writeFileSync(path.join(dir.dir, 'config/factory.json'), JSON.stringify(modified));
      const result = spawnSync(process.execPath, [precheck], {encoding: 'utf8', cwd: dir.dir, env: isolatedEnv(dir.dir)});
      assert.equal(result.status, 1);
      assert.match(result.stderr, /PRECHECK FAILED/);
      assert.match(result.stderr, /必须保持禁用/);
    } finally {
      dir.cleanup();
    }
  }
});

test('precheck 拒绝从错误的仓库目录写共享队列', () => {
  const dir = workspace();
  try {
    const modified = {...config, baselineWorktree: dir.dir};
    fs.writeFileSync(path.join(dir.dir, 'config/factory.json'), JSON.stringify(modified));
    const result = spawnSync(process.execPath, [precheck], {encoding: 'utf8', cwd: dir.dir, env: isolatedEnv(dir.dir)});
    assert.equal(result.status, 1);
    assert.match(result.stderr, /只能写当前工厂主工作区/);
  } finally {
    dir.cleanup();
  }
});

test('轮询没有无人值守开发分支或 GitHub 写入命令', () => {
  const source = fs.readFileSync(poll, 'utf8');
  assert.ok(!source.includes('worker-start'));
  assert.ok(!source.includes('issue comment'));
  assert.ok(!source.includes('issue edit'));
  assert.ok(!source.includes('git push'));
});
