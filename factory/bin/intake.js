#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {fetchOpenIssues, intake, normalizeIssue, withLock, readJson, atomicWriteJson} = require('../lib/intake');

function parseArgs(argv) {
  const options = {issue: [], input: null};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--issue') {
      const number = Number(argv[++index]);
      if (!Number.isInteger(number) || number <= 0) throw new Error('--issue 需要正整数');
      options.issue.push(number);
    } else if (arg === '--input') {
      options.input = argv[++index];
      if (!options.input) throw new Error('--input 需要文件路径');
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }
  return options;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('用法: bash factory/bin/intake.sh [--issue <n>]...\n     bash factory/bin/intake.sh --input <只读 Issue JSON 数组文件>\n\n仅 gh issue list 只读访问；写本地被忽略的 queue/cards/reports。GitHub 写操作不存在。\nFACTORY_STATE_DIR 仅供隔离夹具测试；生产不设置。');
    return;
  }
  const repoRoot = path.resolve(__dirname, '../..');
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, '../config/factory.json'), 'utf8'));
  if (config.githubWritesEnabled !== false) throw new Error('本轮禁止启用 GitHub 写操作');
  let issues = options.input
    ? JSON.parse(fs.readFileSync(path.resolve(options.input), 'utf8')).map(normalizeIssue)
    : fetchOpenIssues(config, execFileSync);
  if (options.issue.length > 0) {
    const wanted = new Set(options.issue);
    issues = issues.filter((issue) => wanted.has(issue.number));
    const found = new Set(issues.map((issue) => issue.number));
    const missing = [...wanted].filter((number) => !found.has(number));
    if (missing.length > 0) throw new Error(`open Issue 中未找到: ${missing.join(', ')}`);
  }
  const stateDir = process.env.FACTORY_STATE_DIR || path.join(__dirname, '../state');
  const isolated = Boolean(process.env.FACTORY_STATE_DIR);
  const report = intake({
    issues,
    config,
    stateDir,
    cardsDir: isolated ? stateDir : path.join(__dirname, '../cards'),
    repoRoot,
  });
  withLock(stateDir, () => {
    atomicWriteJson(path.join(isolated ? stateDir : path.join(__dirname, '../reports'), 'intake.latest.json'), report);
    const queue = readJson(path.join(stateDir, 'queue.json'), {issues: []});
    const workflowFile = path.join(stateDir, 'workflow.json');
    const oldWorkflow = readJson(workflowFile, {schemaVersion: 1, issues: []});
    const workflows = {
      schemaVersion: 1,
      issues: queue.issues.map((issue) => {
        const old = oldWorkflow.issues.find((workflow) => workflow.issueNumber === issue.number) || {};
        return {
          ...old,
          issueNumber: issue.number,
          stage: issue.status,
          clarificationRounds: issue.clarificationRounds,
          verifyAttempts: issue.verifyAttempts,
          implementation: old.implementation || null,
          verification: old.verification || [],
          mergeApproval: old.mergeApproval || null,
          mergedCommit: old.mergedCommit || null,
          writebackApproval: old.writebackApproval || null,
          history: old.history || [],
        };
      }),
    };
    if (JSON.stringify(oldWorkflow) !== JSON.stringify(workflows)) atomicWriteJson(workflowFile, workflows);
  });
  console.log(JSON.stringify(report, null, 2));
}

try {
  main();
} catch (error) {
  console.error(`intake 失败: ${error.message}`);
  process.exitCode = 1;
}
