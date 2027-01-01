# Family Tree · v2 本地基线软件工厂

**主工作区：`/Users/wizhang/factory/`；业务仓：`/Users/wizhang/factory/family-tree-miniprogram`；当前分支：`factory/v2-local-baseline`。** 本目录由旧本地 v2 工厂适配而来，初始产品提交 `97eb70e` 不变；不修改原 worktree 或远端 main。9 个 Factory 角色已创建并安装技能，完整目录与 size_class 路由见 `/Users/wizhang/factory/ROLES.md`。

唯一需求入口仍是 `witzwp/family-tree-miniprogram` 的 open GitHub Issue 与 `factory` 标签。本目录只做本地分诊与人工审批编排，不自动实现、合并、部署或写 GitHub。

## 本地基线与工作区

- 当前分支：`factory/v2-local-baseline`（来源 `witzwp/v2-local-baseline`，未改动来源分支）。
- 产品基线提交：`97eb70eafe57daf7bbbdd5cd42b0616e01b67496`，从主检出的未提交 v2 重构白名单复制，保留原生小程序、Express/SQLite 后端与静态资源，删除旧云开发。
- 工作区：`/Users/wizhang/factory/family-tree-miniprogram`。原 `/Users/wizhang/orca/workspaces/family-tree-miniprogram/family-tree-v2-local-baseline` 仅为来源，未修改。
- 第二个本地提交为本工厂叠加层。仅允许本地提交；不 push、不建 PR、不写 Issue/标签/指派人。
- 主检出保持未提交状态，未 stash/reset/clean。动态 `state/cards/artifacts/reports` 不继承旧工厂结果，均忽略，目录内静态 README 除外。

## 技术栈与验证

真实 v2：微信原生小程序（无构建）、自研 Canvas 家谱树、预打包 F6 脑图、Node.js/Express 4 REST API、better-sqlite3、Bearer 会话、Jest + Supertest。后端生产认证走微信 code2session；本地测试使用 DEV_AUTH 和系统临时数据库，不读取实际 `.env`。

```bash
source factory/bin/env.sh
npm ci --ignore-scripts --offline
npm --prefix server ci --ignore-scripts --offline
npm --prefix miniprogram ci --ignore-scripts --offline

# 离线准备原生绑定：仅允许 lockfile 对应的 v12.11.1（见 server/package.json）。
npm --prefix server rebuild better-sqlite3@12.11.1 --offline

# 真实 package scripts + 语法/JSON/SQLite 检查。
bash factory/bin/verify-product.sh
```

`npm ci --ignore-scripts` 不生成 better-sqlite3 原生绑定。本机 npm 12.2.3 不支持旧 `--allow-scripts=... rebuild` 参数；`server/package.json` 现仅允许 `better-sqlite3@12.11.1`，其他依赖脚本仍拒绝。本机已运行 `npm --prefix server rebuild better-sqlite3@12.11.1 --offline`，产品闸门 10/10 通过（前端 4、后端 15）。`verify-family-tree` 及 5 个特性地图已建立；模拟器 onboarding 路径已用显式 mock 跑一次，未宣称真实微信登录或完整 UI 验收。

## 自动监控：Factory Chief 标签事件 + 只读补漏

- 现行需求监控角色是 **Factory Chief**。他人给本仓 Issue 添加 `factory` 标签时立即只读分诊该 Issue；每小时第 7 分钟全量补漏，结果只在 Chief Home Chat 报告，不写 GitHub。
- 事件自动化 ID `299bf17f-2db5-4dd5-a8d1-fd9ef98754c5`；补漏 ID `c90450af-53b3-4982-a865-61d94a9cc7fe`。事件读取 `templates/event-automation-prompt.txt`，执行 `node factory/bin/intake-poll.js --issue <n>`；补漏执行同一脚本的全量模式。
- 本机 `gh` 提供读取权限；connector 提供标签事件。Orca 不会用本人标签事件触发该入口，其他协作者事件、漏事件、正文修改与恢复后的同步由每小时补漏保证。关闭 Orca 时无法即时触发。
- 准入：open + `factory` 标签；`wontfix` / `duplicate` / `invalid` 优先排除。按 `repository + Issue number` 保留唯一队列项，Issue 元数据 `sourceHash` 检测变化，卡片/队列幂等写入，`intake.lock` 串行化并发导入。
- `intake-poll.js` 只在实际新增或变化时列 `changed`；无变化只回复一行，不派工。`intake-precheck.js` 检查仓库、工作区和两项禁用开关，任一 GitHub 写回或无人值守实现被放开即阻断调度。
- 自动化的唯一动作是读取、分诊和生成 Chief 分派草稿；提示见 `templates/polling-automation-prompt.txt` 与 `templates/event-automation-prompt.txt`。配置细节与旧入口处置见 `docs/intake-monitoring.md`。**Orca 的 Run now 会绕过调度 precheck；事件入口在 prompt 内先执行安全 precheck。**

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
  --worktree new-child --base-branch factory/v2-local-baseline \
  --agent <已安装实现 agent> --spec-file <已填写的 spec>
```

**Orca 默认从项目默认分支创建，不能假定自动继承本地 v2。** 本地 `factory/v2-local-baseline` 未 push；跨机器或全新克隆不可见。`bin/env.sh` 记录本地 ref/SHA；删除本地分支会使后续 Worker 无法继承。长期保存与合并须由主人另行明确批准。

Merge 仍需主人明确批准；writeback 仍需 `pr_merged` 或合并核对、独立 PASS 和主人批准。`writeback.js` 永久 dry-run。可选的标签事件 automation 建议见 `docs/automation.md`，完整提示为 `templates/automation-prompt.txt`；当前实际调度是 `docs/intake-monitoring.md` 中的只读轮询，不创建事件 automation。

## 验证与审查

```bash
node --test factory/tests/*.test.js
node factory/bin/run-cli-checks.js
bash -n factory/bin/intake.sh factory/bin/verify-product.sh factory/bin/env.sh
bash factory/bin/intake.sh
bash factory/bin/verify-product.sh
```

实际证据见 `docs/baseline-report.md`，协议适配见 `docs/adaptation.md`，角色与修复边界见 `roles.md`。
