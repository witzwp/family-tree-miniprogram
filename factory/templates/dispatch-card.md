# 分派卡 · <Issue #n> · <纯文本标题>

> 本模板参考上游 `templates/dispatch-card.md`，裁剪到本仓库 Issue → 独立 worktree → 人工批准合并的边界。不是实现授权。

## 身份、来源与停止点

- Issue：`witzwp/family-tree-miniprogram#<n>` / <URL>
- 基线：`factory/v2-local-baseline` / <完整 base SHA>；独立 worktree: <路径>
- 分诊：`<awaiting_owner|needs_info|baseline_review|blocked>`；Phase 0 复杂度：`<small|medium|large>`
- 证据：`factory/artifacts/issue-<n>/verify-<UTC时间戳>/`
- 实现者：`<agent>`；独立验证者：`<另一个 agent/context>`，不得相同。
- **停止点：主人在本聊天明确批准本 Issue 前，禁止启动实现 Worker。**

## Frame

- 目标：<从 Issue 原文提炼的可观察目标，不扩范围>
- 验收标准：<逐条原文照录；不得只写“跑通”>
- 修改范围（文件白名单）：<绝对路径，必须能映射到验收标准>
- 禁止路径：`factory/state/`、其他 Issue 的产品代码、主检出、凭据与配置秘密。
- L1：实现完成，运行 `bash factory/bin/verify-product.sh <实现 worktree>` 及验收专属检查。
- L2：合并前独立 PASS；主人在聊天明确批准后由协调者串行执行，不 force push。
- L3：按 `.claude/skills/verify-family-tree/` 的 Launch / Doctor / Drive / Evidence / Cleanup / Helpers 和 features 执行对应 Issue 的用户可见路径；缺特性地图、DevTools、后端或测试数据时为 `BLOCKED`，真实 AppID 不等于 UI 已通过。
- L4：主人确认合并事实后批准 writeback，才可评论与关闭 Issue。

## Fan out

协调者将 `implementation-worker-spec.md` 填完整，使用 `orca orchestration worker-start --worktree new-child --base-branch factory/v2-local-baseline ... --spec-file <已填写的 spec>`。实现者只能改白名单文件，不能 commit/push、派子代理、判自己通过、操作 Issue 或合并。

## Verify

实现完成后，使用**另一个上下文**和 `verification-worker-spec.md`，在实现 worktree 以只读产品代码方式检查。`PASS / ISSUES / BLOCKED` 必须带真实命令、退出码、验收逐条结论与本地证据。失败由原实现者修复，最多 3 次，然后主人裁决；实现者无自判通过权限。

## Merge / Writeback / Correct

- Merge：主人在本聊天明确同意，合并前重验；一次只落一个 worktree；合并后跑全量闸门。
- Writeback：使用 `pr_merged` 事件或显式协调步骤确认合并。先运行 writeback dry-run，展示评论、commit、证据路径；主人批准后才另开有授权的写回步骤。
- Correct：同类问题第二次出现，优先结构/脚本/行为测试；在真实历史错误上验证闸门会失败。
