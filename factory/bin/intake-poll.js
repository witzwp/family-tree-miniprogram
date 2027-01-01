#!/usr/bin/env node
'use strict';

// 只读轮询：调用固定 intake 入口，报告相对上次的实际变化；不写 GitHub、不派工。
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {atomicWriteJson, readJson, withLock} = require('../lib/intake');
const {check} = require('./intake-precheck');

function parseArgs(argv) {
  const options = {precheckOnly: false, input: null, issue: null};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--precheck-only') options.precheckOnly = true;
    else if (arg === '--input') {
      options.input = argv[++index];
      if (!options.input) throw new Error('--input 需要文件路径');
    } else if (arg === '--issue') {
      const number = Number(argv[++index]);
      if (!Number.isInteger(number) || number <= 0) throw new Error('--issue 需要正整数');
      options.issue = number;
    } else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`未知参数: ${arg}`);
  }
  return options;
}

function runIntake(options, env) {
  const script = path.join(__dirname, 'intake.js');
  const args = options.input ? [script, '--input', path.resolve(options.input)] : [script];
  if (options.issue !== null) args.push('--issue', String(options.issue));
  return JSON.parse(execFileSync(process.execPath, args, {
    encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, shell: false, env,
  }));
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('用法: node factory/bin/intake-poll.js [--precheck-only] [--issue <正整数>]\n仅读取 GitHub 并更新本地 intake；--issue 用于标签事件；--input 仅供隔离夹具测试。');
    return;
  }
  const precheck = check();
  if (options.precheckOnly) {
    console.log(JSON.stringify(precheck, null, 2));
    return;
  }
  const isolated = Boolean(process.env.FACTORY_STATE_DIR);
  if (options.input && !isolated) throw new Error('--input 必须配合隔离的 FACTORY_STATE_DIR');
  const stateDir = process.env.FACTORY_STATE_DIR || path.join(__dirname, '../state');
  const pollFile = path.join(stateDir, 'intake-poll.json');
  const before = readJson(pollFile, {schemaVersion: 1, seen: {}});
  if (before.schemaVersion !== 1 || !before.seen || typeof before.seen !== 'object' || Array.isArray(before.seen)) {
    throw new Error('intake-poll 状态格式无效');
  }
  const env = {...process.env, GH_PAGER: 'cat', GH_NO_UPDATE_NOTIFIER: '1'};
  if (isolated && !options.input) throw new Error('隔离轮询必须使用 --input，避免测试读取真实仓库');
  const report = runIntake(options, env);
  const after = {};
  const changed = [];
  for (const result of report.results.filter((entry) => ['created', 'refreshed', 'status_changed'].includes(entry.action))) {
    const cardPath = isolated
      ? path.join(stateDir, `issue-${result.number}.md`)
      : path.join(__dirname, '../cards', `issue-${result.number}.md`);
    const card = fs.readFileSync(cardPath, 'utf8');
    const status = card.match(/^- 状态: `([^`]+)`$/m);
    if (!status) throw new Error(`Issue #${result.number} 分诊卡缺少状态`);
    const item = {
      number: result.number,
      status: status[1],
      category: result.category,
      reasons: result.reasons,
      card: `factory/cards/issue-${result.number}.md`,
    };
    after[result.number] = item;
    const previous = before.seen[result.number];
    if (JSON.stringify(previous) !== JSON.stringify(item)) changed.push(item);
  }
  const queue = readJson(path.join(stateDir, 'queue.json'), {issues: []});
  withLock(stateDir, () => atomicWriteJson(pollFile, {schemaVersion: 1, seen: after}));
  const response = {
    repository: report.repository,
    mode: 'read-only-intake',
    githubWrites: false,
    automaticImplementation: false,
    changedCount: changed.length,
    changed,
    queue: queue.issues.map(({number, status, url}) => ({number, status, url})),
  };
  console.log(JSON.stringify(response, null, 2));
}

try {
  main();
} catch (error) {
  console.error(`intake-poll 失败: ${error.message}`);
  process.exitCode = 1;
}
