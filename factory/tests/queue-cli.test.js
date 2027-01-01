'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {intake, normalizeIssue} = require('../lib/intake');
const config = require('../config/factory.json');
const fixtures = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/issues.json'), 'utf8'));
const repoRoot = path.resolve(__dirname, '../..');
const stateDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'family-tree-queue-test-'));
const queuePath = path.join(stateDir, 'queue.json');
const queueScript = path.join(repoRoot, 'factory/bin/queue.js');
const env = {...process.env, PATH: '/usr/bin:/bin', FACTORY_STATE_DIR: stateDir};

function run(args, failure = false) {
  try {
    return execFileSync(process.execPath, [queueScript, ...args], {encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe']});
  } catch (error) {
    if (!failure) throw error;
    return `${error.stdout}${error.stderr}`;
  }
}

test('本地状态 CLI 仅允许顺序迁移，第三轮修复与第三轮澄清需人工', (t) => {
  t.after(() => fs.rmSync(stateDir, {recursive: true, force: true}));
  intake({issues: [fixtures[0]], config, stateDir, cardsDir: stateDir, repoRoot});
  assert.match(run(['transition', '13', 'awaiting_writeback', '--note', '越权'], true), /不允许/);
  assert.match(run(['transition', '13', 'implementing', '--note', '主人在聊天批准，夹具演练']), /implementing/);
  assert.match(run(['transition', '13', 'verifying', '--note', '独立验证者夹具']), /verifying/);
  for (let count = 1; count <= 3; count += 1) {
    assert.match(run(['transition', '13', 'implementing', '--note', `失败修复 ${count}`]), /implementing/);
    assert.match(run(['transition', '13', 'verifying', '--note', '独立重验']), /verifying/);
  }
  assert.match(run(['transition', '13', 'implementing', '--note', '第四次修复'], true), /超过 3 次/);

  intake({issues: [fixtures[2]], config, stateDir, cardsDir: stateDir, repoRoot});
  assert.match(run(['clarify', '11', '主人在聊天提供问题 1']), /clarificationRound/);
  assert.match(run(['clarify', '11', '主人在聊天提供问题 2']), /clarificationRound/);
  assert.match(run(['clarify', '11', '第三轮'], true), /超过 2 次澄清/);
  const queue = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
  assert.equal(queue.issues.find((issue) => issue.number === 11).status, 'blocked');

  const legacy = normalizeIssue({
    ...fixtures[0],
    body: '## 验收标准\n- [ ] `cloud/functions/member/index.js` 存在\n- [ ] `features/family-tree.md` 留证',
  });
  intake({issues: [legacy], config, stateDir, cardsDir: stateDir, repoRoot});
  const mappedQueue = JSON.parse(fs.readFileSync(queuePath, 'utf8'));
  assert.equal(mappedQueue.issues.find((issue) => issue.number === 13).status, 'baseline_review');
  assert.match(run(['transition', '13', 'implementing', '--note', '未复核不得派工'], true), /不允许/);
});
