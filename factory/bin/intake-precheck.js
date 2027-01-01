#!/usr/bin/env node
'use strict';

// 供定时 intake 的 Orca precheck 调用：只检查本地配置，不读取凭据、不访问 GitHub。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const configPath = process.env.FACTORY_CONFIG_FILE || path.join(__dirname, '../config/factory.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));

function check() {
  if (process.env.FACTORY_CONFIG_FILE) assert.equal(process.env.FACTORY_TEST_MODE, '1', '测试配置必须显式启用隔离模式');
  assert.equal(config.repository, 'witzwp/family-tree-miniprogram', '需求来源仓库不匹配');
  assert.equal(config.baseBranch, 'factory/v2-local-baseline', '业务基线分支不匹配');
  assert.equal(config.baselineWorktree, root, 'intake 只能写当前工厂主工作区');
  assert.equal(config.githubWritesEnabled, false, 'GitHub 写操作必须保持禁用');
  assert.equal(config.unattendedImplementationEnabled, false, '无人值守实现必须保持禁用');
  assert.equal(typeof config.factoryLabel, 'string', '必须配置准入标签');
  assert.ok(config.factoryLabel.length > 0, '准入标签不能为空');
  assert.ok(Number.isInteger(config.issueLimit) && config.issueLimit >= 1, 'Issue 上限无效');
  assert.ok(Array.isArray(config.excludedLabels), '排除标签配置无效');
  assert.ok(fs.statSync(path.join(__dirname, 'intake.sh')).isFile(), '缺少 intake 入口');
  assert.ok(fs.statSync(path.join(__dirname, '../lib/intake.js')).isFile(), '缺少 intake 实现');
  if (require.main === module) console.log('PASS: 只读 Issue intake；无 GitHub 写回、无自动派工。');
  return {ok: true};
}

if (require.main === module) {
  try {
    check();
  } catch (error) {
    console.error(`PRECHECK FAILED: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {check};
