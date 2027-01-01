#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {atomicWriteJson, normalizeIssue, plain} = require('../lib/intake');

function argument(args, name, required = true) {
  const index = args.indexOf(name);
  const value = index >= 0 ? args[index + 1] : undefined;
  if (required && !value) throw new Error(`缺少 ${name}`);
  return value;
}

function makePlan({issue, commit, summary, evidence, pr}) {
  assert.match(commit, /^[0-9a-f]{40}$/, '合并 commit 必须是完整小写 SHA');
  assert.ok(fs.existsSync(evidence), '证据目录必须真实存在');
  const bodyText = plain(summary.implementationSummary, '实现摘要', 20000);
  const evidenceText = path.relative(path.resolve(__dirname, '../..'), evidence);
  const body = [
    '## 软件工厂交付回写（预览）',
    '',
    '### 实现摘要',
    bodyText,
    '',
    '### 合并提交',
    `\`${commit}\``,
    pr ? `关联 PR: #${pr}` : '关联 PR: 未提供（协调者须补充合并依据）',
    '',
    '### 独立验证证据',
    `- 本地证据: \`${evidenceText}\``,
    `- 独立验证结论: ${plain(summary.conclusion, '验证结论', 20)}`,
    '- 本预览没有上传证据，也没有生成或假定外部证据链接。正式回写前主人须决定是否提供可访问链接。',
    '',
    '### 验收核对',
    '```json',
    JSON.stringify(summary.acceptance, null, 2),
    '```',
  ].join('\n');
  return {
    mode: 'dry-run',
    githubWritesExecuted: false,
    repository: 'witzwp/family-tree-miniprogram',
    issueNumber: issue.number,
    issueUrl: issue.url,
    mergedCommit: commit,
    evidence: evidenceText,
    commentBody: body,
    plannedCommands: [
      ['gh', 'issue', 'comment', String(issue.number), '--repo', 'witzwp/family-tree-miniprogram', '--body-file', '<主人批准的评论正文临时文件>'],
      ['gh', 'issue', 'close', String(issue.number), '--repo', 'witzwp/family-tree-miniprogram', '--reason', 'completed'],
    ],
    requiredBeforeExecution: [
      '已确认 pr_merged 事件或协调者已读取并核对合并事实',
      '主人在本 Orca 聊天明确批准评论与关闭此 Issue',
      '独立验证为 PASS；阻塞与失败不得关闭 Issue',
      '由主人在新任务中重新授权；本脚本没有执行写回的开关',
    ],
  };
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log('node factory/bin/writeback.js --issue <n> --commit <merged-sha> --summary <JSON> --evidence <dir> [--pr <n>]\n\n始终 dry-run；只读 gh issue view，输出计划与 Markdown 预览，没有 --execute。');
    return;
  }
  if (args.includes('--execute') || args.includes('--no-dry-run')) throw new Error('写回永久保持 dry-run；本轮无执行入口');
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, '../config/factory.json'), 'utf8'));
  if (config.githubWritesEnabled !== false) throw new Error('GitHub 写操作必须保持关闭');
  const number = Number(argument(args, '--issue'));
  if (!Number.isInteger(number) || number <= 0) throw new Error('--issue 需要正整数');
  const output = execFileSync(process.env.GH || 'gh', [
    'issue', 'view', String(number), '--repo', config.repository,
    '--json', 'number,title,body,labels,author,url,createdAt,updatedAt,state',
  ], {encoding: 'utf8', shell: false, windowsHide: true, maxBuffer: 1024 * 1024});
  const issue = normalizeIssue(JSON.parse(output));
  const summary = JSON.parse(fs.readFileSync(path.resolve(argument(args, '--summary')), 'utf8'));
  if (summary.conclusion !== 'PASS') throw new Error('只有独立验证 PASS 才能生成关闭 Issue 的回写预览');
  if (!Array.isArray(summary.acceptance) || summary.acceptance.length === 0) throw new Error('缺少验收标准核对结果');
  const prArg = argument(args, '--pr', false);
  const pr = prArg === undefined ? null : Number(prArg);
  if (pr !== null && (!Number.isInteger(pr) || pr <= 0)) throw new Error('--pr 需要正整数');
  const plan = makePlan({
    issue,
    commit: argument(args, '--commit'),
    summary,
    evidence: path.resolve(argument(args, '--evidence')),
    pr,
  });
  const report = path.join(__dirname, '../reports', `writeback-issue-${number}.md`);
  fs.mkdirSync(path.dirname(report), {recursive: true});
  fs.writeFileSync(report, `${plan.commentBody}\n`, {mode: 0o600});
  atomicWriteJson(path.join(__dirname, '../reports', `writeback-issue-${number}.json`), plan);
  console.log(JSON.stringify(plan, null, 2));
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`writeback dry-run 失败: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {makePlan};
