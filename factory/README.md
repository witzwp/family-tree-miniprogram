# Family Tree · v2 本地基线软件工厂

唯一需求入口仍是 `witzwp/family-tree-miniprogram` 的 open GitHub Issue 与 `factory` 标签。本目录只做本地分诊与人工审批编排，不自动实现、合并、部署或写 GitHub。

## 本地基线与工作区

- 当前分支：`witzwp/v2-local-baseline`。
- 产品基线提交：`97eb70eafe57daf7bbbdd5cd42b0616e01b67496`，从主检出的未提交 v2 重构白名单复制，保留原生小程序、Express/SQLite 后端与静态资源，删除旧云开发。
- 工作区：`/Users/wizhang/orca/workspaces/family-tree-miniprogram/family-tree-v2-local-baseline`。
- 第二个本地提交为本工厂叠加层。仅允许本地提交；不 push、不建 PR、不写 Issue/标签/指派人。
- 主检出保持未提交状态，未 stash/reset/clean。动态 `state/cards/artifacts/reports` 不继承旧工厂结果，均忽略，目录内静态 README 除外。

## 技术栈与验证

真实 v2：微信原生小程序（无构建）、自研 Canvas 家谱树、预打包 F6 脑图、Node.js/Express 4 REST API、better-sqlite3、Bearer 会话、Jest + Supertest。后端生产认证走微信 code2session；本地测试使用 DEV_AUTH 和系统临时数据库，不读取实际 `.env`。

```bash
source factory/bin/env.sh
npm ci --ignore-scripts --offline
npm --prefix server ci --ignore-scripts --offline
npm --prefix miniprogram ci --ignore-scripts --offline

# 离线准备原生绑定：先审计 lockfile 与依赖脚本，仅本次进程授权。
npm --prefix server --allow-scripts=better-sqlite3@12.11.1 rebuild better-sqlite3 --offline

# 真实 package scripts + 语法/JSON/SQLite 检查。
bash factory/bin/verify-product.sh
```

`npm ci --ignore-scripts` 不生成 better-sqlite3 原生绑定。不要改 manifest 来掩盖；在已审计的 v12.11.1 上使用上面的一次性参数，缺失时记 `BLOCKED`。本机 UI/DevTools 编译与真实微信接口仍需独立验证，本目录不宣称已执行。

## Issue intake 与 v2 基线映射

```bash
bash factory/bin/intake.sh
bash factory/bin/intake.sh --issue 7
node factory/bin/queue.js list
```

- 只读 `gh issue list` 获取全部 open Issue，不按 assignee；排除 wontfix/duplicate/invalid，factory 标签才入队。
- 缺验收为 `needs_info`；缺 features 或配置前置也为 `needs_info`。
- 命中旧 `cloud/functions`、`cloud/database`、`member-card`、旧 verify 脚本、路由/云环境差异时为 **`baseline_review`（需基线映射复核）**。
- `baseline_review` 不是完成结论，也不是派工许可。协调者必须对照 v2 重新确认目标/验收，主人批准后才进入 `awaiting_owner`。不得把基线已有功能标为 Issue 已完成，不编辑远端 Issue。
- 标题、正文、多行文本、反引号和 `$()` 始终为 JSON 纯文本，绝不作为 shell 执行。重复导入保留状态与计数；queue/workflow/card 内容幂等。

```text
needs_info <──> baseline_review ──主人完成基线映射复核──> awaiting_owner
                                                         │ 主人批准派工
                                                         v
                                              implementing -> verifying
                                                         │独立 PASS
                                                         v
                        awaiting_merge ─主人批准合并─> awaiting_writeback ─主人批准回写─> done
```

仅协调者使用 `node factory/bin/queue.js transition <n> <status> --note '<人工决策/证据>'`。缺验收最多 2 轮澄清，验证失败最多 3 次修复；超限/阻塞人工处理。`baseline_review` 不能直接 `implementing`。

## Worker 与 automation 边界

收到 `github.labeled in=witzwp/family-tree-miniprogram label=factory` 后，协调者只读 intake、生成卡、在本聊天分诊。主人批准具体 Issue 前不得派实现 Worker。

- `templates/implementation-worker-spec.md`：独立 child worktree、白名单、不得 commit/push/merge、不自判 PASS。
- `templates/verification-worker-spec.md`：另一个上下文，只读产品修改，写本地证据，不改实现。

后续 Worker 必须显式：

```bash
orca orchestration worker-start \
  --from <协调者自己的 session> --environment local \
  --worktree new-child --base-branch witzwp/v2-local-baseline \
  --agent <已安装实现 agent> --spec-file <已填写的 spec>
```

**Orca 默认从项目默认分支创建，不能假定自动继承本地 v2。** 本地分支不在远端；跨机器或全新克隆不可见。`bin/env.sh` 记录可继承的本地 ref/SHA；删除本地分支会使后续 Worker 无法继承，须由主人先决定长期保存方式。

Merge 仍需主人明确批准；writeback 仍需 `pr_merged` 或合并核对、独立 PASS 和主人批准。`writeback.js` 永久 dry-run。automation 建议见 `docs/automation.md`，完整提示为 `templates/automation-prompt.txt`，本任务不创建 automation。

## 验证与审查

```bash
node --test factory/tests/*.test.js
node factory/bin/run-cli-checks.js
bash -n factory/bin/intake.sh factory/bin/verify-product.sh factory/bin/env.sh
bash factory/bin/intake.sh
bash factory/bin/verify-product.sh
```

实际证据见 `docs/baseline-report.md`，协议适配见 `docs/adaptation.md`，角色与修复边界见 `roles.md`。
