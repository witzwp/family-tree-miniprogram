#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {atomicWriteJson, withLock} = require('../lib/intake');

const STATE_DIR = process.env.FACTORY_STATE_DIR || path.join(__dirname, '../state');
const QUEUE_FILE = path.join(STATE_DIR, 'queue.json');
const WORKFLOW_FILE = path.join(STATE_DIR, 'workflow.json');
const STATUS = [
  'intake', 'needs_info', 'baseline_review', 'awaiting_owner', 'implementing', 'verifying',
  'awaiting_merge', 'awaiting_writeback', 'done', 'blocked',
];
const ALLOWED = {
  needs_info: ['awaiting_owner', 'baseline_review', 'blocked'],
  baseline_review: ['awaiting_owner', 'needs_info', 'blocked'],
  awaiting_owner: ['implementing', 'needs_info', 'baseline_review', 'blocked'],
  implementing: ['verifying', 'needs_info', 'blocked'],
  verifying: ['implementing', 'awaiting_merge', 'needs_info', 'blocked'],
  awaiting_merge: ['awaiting_writeback', 'implementing', 'blocked'],
  awaiting_writeback: ['done', 'blocked'],
  blocked: ['awaiting_owner', 'needs_info', 'baseline_review'],
};

function load() {
  if (!fs.existsSync(QUEUE_FILE)) throw new Error('尚无本地队列，先运行 intake');
  return JSON.parse(fs.readFileSync(QUEUE_FILE, 'utf8'));
}

function show() {
  const queue = load();
  const lines = queue.issues.map((issue) => `#${issue.number}\t${issue.status}\t${issue.url}`);
  console.log(lines.length ? lines.join('\n') : '(空队列)');
}

function transition(args) {
  const number = Number(args[0]);
  const next = args[1];
  const noteIndex = args.indexOf('--note');
  const note = noteIndex >= 0 ? args[noteIndex + 1] : '';
  if (!Number.isInteger(number) || !STATUS.includes(next) || !note || note.length > 2000) {
    throw new Error('用法: transition <issue> <status> --note <人工决策与证据>');
  }
  const queue = withLock(STATE_DIR, () => {
    const value = load();
    const entry = value.issues.find((issue) => issue.number === number);
    if (!entry) throw new Error(`Issue #${number} 不在队列`);
    if (entry.status === 'done' || !(ALLOWED[entry.status] || []).includes(next)) {
      throw new Error(`不允许 ${entry.status} -> ${next}; 需人工纠正，不可跳过阶段`);
    }
    if (entry.status === 'verifying' && next === 'implementing') {
      entry.verifyAttempts = (entry.verifyAttempts || 0) + 1;
      const config = JSON.parse(fs.readFileSync(path.join(__dirname, '../config/factory.json'), 'utf8'));
      if (entry.verifyAttempts > config.maxVerifyFixAttempts) throw new Error('已超过 3 次修复上限；请主人处理');
    }
    if (entry.status === 'needs_info' && next === 'awaiting_owner' && (entry.clarificationRounds || 0) > 2) {
      throw new Error('澄清次数已达上限');
    }
    entry.status = next;
    entry.history = [...(entry.history || []), {status: next, note}];
    atomicWriteJson(QUEUE_FILE, value);
    const workflows = fs.existsSync(WORKFLOW_FILE) ? JSON.parse(fs.readFileSync(WORKFLOW_FILE, 'utf8')) : {schemaVersion: 1, issues: []};
    const workflow = workflows.issues.find((issue) => issue.issueNumber === number) || {issueNumber: number, verification: []};
    workflow.stage = next;
    workflow.history = [...(workflow.history || []), {stage: next, note}];
    workflows.issues = [...workflows.issues.filter((issue) => issue.issueNumber !== number), workflow].sort((a, b) => a.issueNumber - b.issueNumber);
    atomicWriteJson(WORKFLOW_FILE, workflows);
    return value;
  });
  console.log(JSON.stringify(queue.issues.find((issue) => issue.number === number), null, 2));
}

function clarification(args) {
  const number = Number(args[0]);
  const note = args[1];
  if (!Number.isInteger(number) || !note || note.length > 2000) {
    throw new Error('用法: clarify <issue> <主人提供的澄清请求摘要>');
  }
  const queue = withLock(STATE_DIR, () => {
    const value = load();
    const entry = value.issues.find((issue) => issue.number === number);
    if (!entry || entry.status !== 'needs_info') throw new Error('仅 needs_info 可记录澄清');
    const config = JSON.parse(fs.readFileSync(path.join(__dirname, '../config/factory.json'), 'utf8'));
    entry.clarificationRounds = (entry.clarificationRounds || 0) + 1;
    if (entry.clarificationRounds > config.maxClarificationRounds) {
      entry.status = 'blocked';
      entry.history = [...(entry.history || []), {status: 'blocked', clarificationRound: entry.clarificationRounds, note}];
      atomicWriteJson(QUEUE_FILE, value);
      throw new Error('超过 2 次澄清，已阻塞；需主人人工裁决');
    }
    entry.history = [...(entry.history || []), {status: 'needs_info', clarificationRound: entry.clarificationRounds, note}];
    atomicWriteJson(QUEUE_FILE, value);
    return value;
  });
  console.log(JSON.stringify(queue.issues.find((issue) => issue.number === number), null, 2));
}

try {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'list' || command === 'show') show();
  else if (command === 'transition') transition(args);
  else if (command === 'clarify') clarification(args);
  else {
    console.log('用法:\n  node factory/bin/queue.js list\n  node factory/bin/queue.js transition <issue> <status> --note <说明>\n  node factory/bin/queue.js clarify <issue> <说明>\n\n仅协调者使用；不派工、不合并、不写 GitHub。');
  }
} catch (error) {
  console.error(`queue 失败: ${error.message}`);
  process.exitCode = 1;
}
