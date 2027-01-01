#!/usr/bin/env node
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {atomicWriteJson} = require('../lib/intake');

function arg(args, name, required = true) {
  const index = args.indexOf(name);
  const value = index >= 0 ? args[index + 1] : undefined;
  if (required && !value) throw new Error(`缺少 ${name}`);
  return value;
}

try {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log('node factory/bin/record-verification.js --issue <n> --conclusion <PASS|ISSUES|BLOCKED> --summary <报告路径> --command-json <JSON参数数组文件>...');
    process.exit(0);
  }
  const number = Number(arg(args, '--issue'));
  const conclusion = arg(args, '--conclusion');
  const summaryFile = path.resolve(arg(args, '--summary'));
  const commandFiles = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--command-json') commandFiles.push(path.resolve(args[++index]));
  }
  if (!Number.isInteger(number) || !['PASS', 'ISSUES', 'BLOCKED'].includes(conclusion) || commandFiles.length === 0) {
    throw new Error('参数无效；至少需要一条真实执行命令记录');
  }
  const summary = JSON.parse(fs.readFileSync(summaryFile, 'utf8'));
  if (!Array.isArray(summary.acceptance) || summary.acceptance.length === 0) throw new Error('报告必须逐条列出验收标准');
  const evidenceDir = path.join(__dirname, '../artifacts', `issue-${number}`, `verify-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  const records = commandFiles.map((file) => {
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(record.argv) || typeof record.exitCode !== 'number') throw new Error('命令记录必须含 argv 数组和 exitCode');
    return record;
  });
  const manifest = [];
  for (const file of [summaryFile, ...commandFiles]) {
    const content = fs.readFileSync(file);
    const name = path.basename(file);
    fs.mkdirSync(evidenceDir, {recursive: true, mode: 0o700});
    fs.writeFileSync(path.join(evidenceDir, name), content, {mode: 0o600});
    manifest.push(`${crypto.createHash('sha256').update(content).digest('hex')}  ${name}`);
  }
  fs.writeFileSync(path.join(evidenceDir, 'manifest.sha256'), `${manifest.join('\n')}\n`, {mode: 0o600});
  atomicWriteJson(path.join(evidenceDir, 'verification.json'), {issueNumber: number, conclusion, evidenceDir, records});
  console.log(JSON.stringify({issueNumber: number, conclusion, evidenceDir}, null, 2));
} catch (error) {
  console.error(`证据记录失败: ${error.message}`);
  process.exitCode = 1;
}
