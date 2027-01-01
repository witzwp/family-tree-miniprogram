# GitHub Issue 需求入口 · 只读监控

日期：2027-01-01。目标仓：`witzwp/family-tree-miniprogram`。本说明是配置事实和人工处置清单，不是实现、合并或发布授权。

## 1. 现状与缺口

- 原 `Factory manual intake [DISABLED]`（`a4d5093c-19f5-453c-8266-70e100ae85ea`）初次核查时 disabled、无运行记录；它使用 local/manual 任务源，不是本项目的 GitHub 入口。本任务未复用、启用或修改。
- 初次核查还发现已启用的 DevOps 自动化 `Family Tree factory Issue intake`（`758087a1-4965-4271-9ad9-1bf8d1f97ea9`），指向迁移前的旧工作区，无运行记录。本任务未停用、修改或删除它。
- **22:10 复核：上述两条旧 ID 均不在 Orca 当前清单，`show` 返回 Automation not found。** 这不是本任务执行的删除，无法推断由谁或何种后台操作移除；当前不再把它们列为活动入口，也不需要主人再批准停用。
- Factory Chief 的 GitHub connector 已由主人连接。22:22 起按主人批准改为 **factory 标签事件即时导入 + 每小时全量补漏**；两者都只读、共享队列和去重状态。
- 仓库当前为 public；本机已认证 `gh` 可读，Issue 功能已开启。无需申请额外私有仓库权限。若后续转为 private，应先确认本机 `gh auth status` 和读取权限，不把凭据写入配置或 Issue。

## 2. 角色、准入和转换

| 步骤 | 谁 / 什么 | 行为与停止点 |
| --- | --- | --- |
| 监控 | Factory Chief 标签事件 + 定时自动化 | 新 `factory` 标签立即分诊该 Issue；每小时第 7 分钟全量读取 open Issue 补漏；本机 Orca 运行时才可调度 |
| 准入 | `intake.js` | `factory` 标签；`wontfix`、`duplicate`、`invalid` 优先排除；其他 Issue 不入队 |
| 分诊 | `intake.js` | 缺验收为 `needs_info`；旧云开发等差异为 `baseline_review`；可复核项为 `awaiting_owner`；本地验证前置缺失可降为 `needs_info` |
| 转换 | Chief 分诊草稿 | `factory/cards/issue-<n>.md`：保留原文、验收、基线、停止点；不是实现授权 |
| 去重 | `queue.json` + `sourceHash` | 以 `repository + Issue number` 为身份；内容变化才 `refreshed`，无变化 `unchanged`；历史状态、澄清和验证计数保留 |
| 后续 | 主人 + Chief | 主人选择 Issue 并批准实现后，另一受监督轮次填写正式 dispatch card、启动独立 worktree；独立验证后再逐项审批 merge/writeback |

## 3. 已落地文件

- `bin/intake-poll.js`：全量补漏或 `--issue <n>` 单 Issue 刷新；运行只读 intake，报告实际变化，保存共享通知去重状态；无 worker、commit/push、merge、GitHub 写入分支。
- `templates/event-automation-prompt.txt`：标签事件入口；编号单独核验，先执行安全 precheck，结果只发 Chief Home Chat，不在 GitHub 线程回复。
- `bin/intake-precheck.js`：调度前检查固定仓库/工作区，`githubWritesEnabled=false`、`unattendedImplementationEnabled=false`；失败即跳过本轮。
- `templates/polling-automation-prompt.txt`：只读分诊提示，明确禁止自动实现与发布。
- `tests/intake-poll.test.js`：重复轮询、通知去重、配置负向闸门及无派工路径检查。
- 动态队列、分诊卡和 `intake-poll.json` 均被现有 `factory/.gitignore` 排除，只作为本机事实源。

## 4. 新 Issue 如何触发

1. 主人在 `witzwp/family-tree-miniprogram` 新建 open Issue，写 `## 验收标准`，添加 `factory` 标签。
2. 标签事件自动化 `299bf17f-2db5-4dd5-a8d1-fd9ef98754c5` 立即只读导入该 Issue；每小时第 7 分钟由补漏自动化 `c90450af-53b3-4982-a865-61d94a9cc7fe` 再同步全部 open Issue。也可在 Factory Chief 聊天要求执行 `node factory/bin/intake-poll.js`。
3. Orca 明确说明本人添加标签不会启动该事件，其他协作者的标签操作可触发；所以主人的操作通常由每小时补漏捕获，**不能承诺每个事件都即时触发**。标签事件只覆盖打标签时刻，Issue 正文修改、漏事件与机器恢复由补漏同步。
4. 首条新 Issue 的 `changed` 应包含编号、状态、原因和卡片路径。`needs_info` / `baseline_review` / `awaiting_owner` 都不自动开发。主人在 Chief 聊天明确选择并批准后，才进入正式分派与独立实现。
5. 重复事件与补漏不重复入队；只有 Issue 内容或分诊状态实际变化才再次列出。关闭、移除 `factory` 标签或添加排除标签后不再作为新需求导入，已有本地历史保留供审计。

## 5. 仍需主人决定的最小事项

- 旧 DevOps 入口在当前 Orca 清单中已不存在，没有待批准停用操作；若它意外重新出现，应先核实路径再处理，不复用旧 prompt。
- 主人已连接 GitHub connector，并明确批准本次事件与补漏改造。两条只读入口已保存并启用；尚无真实标签事件触发记录，未为测试重打现有 Issue 的标签。
- 首次实际实现仍需主人在 Chief 聊天选定 Issue。当前 #6/#7 的特性地图名称与仓库实际地图不一致，以及 #1–#4/#8 的基线映射，都不能由轮询自动消除；#5 的 `features/family-tree.md` 已能解析，但这只解除路径阻塞，不代表需求已实现或 UI 已验证。

## 6. 验证与边界

```bash
node --test factory/tests/*.test.js
node factory/bin/intake-poll.js --precheck-only
node factory/bin/intake-poll.js
```

实际导入 #1–#8 后，再次 intake 全部为 `unchanged`；轮询 `changedCount=0`。隔离测试覆盖首次 3 项变化、第二次 0 项变化、错误工作区和放开写回/无人值守时拒绝。未启动实现 worker，未改产品代码，未写 GitHub，未 commit/push/merge/deploy。

## 7. 首次自然调度已验证

- 运行 ID：`6db6e87b-9f39-4fa0-a51f-48994aecdbd3`，`trigger=scheduled`，状态 `completed`。
- 22:15 调度，precheck 退出码 0、未超时；结果在 Factory Chief Home Chat。
- Chief 实际回复：`本轮无新增或变更需求。`
- `orca agent read` 显示本轮仅三次文件读取与一次 Bash 轮询；没有 worker 启动、GitHub 写入、commit/push/merge/deploy。
- 22:22 起原自动化降为每小时第 7 分钟补漏，下一次为 23:07（Asia/Shanghai）。新增标签事件入口 `299bf17f-2db5-4dd5-a8d1-fd9ef98754c5` 已保存为 enabled、无定时调度、绑定 `github:197995055:1171688369`（`witzwp/family-tree-miniprogram`），结果发 Chief Home Chat。
- 事件入口的 `--issue` 脚本路径及与补漏共享去重已用隔离夹具验证，16/16 测试通过；尚未用真实标签事件端到端验证。
