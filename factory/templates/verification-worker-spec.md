# 独立验证 Worker Spec · <Issue #n>

你是与实现 Worker 不同的独立验证上下文。不得复用实现者的上下文，也不得由实现者自验。验证对象：<实现 worktree 绝对路径> / <未提交 diff 或已提交 SHA>。产品基线：`factory/v2-local-baseline` / <完整 SHA，至少含 97eb70e 产品提交>。

## 输入

- Issue：<#n 与 URL>。
- 验收标准：<逐条原文>。
- 允许的修改范围：<实现卡白名单>。
- 实现报告：<路径或内容>，仅作线索，不作为 PASS 依据。

## 权限

- 只读产品代码与 diff；只能写 `factory/artifacts/issue-<n>/verify-<UTC时间戳>/` 的证据。
- 不得修改实现、测试、验收标准、队列、主检出；不得 commit/push、合并、部署、写 GitHub。
- 若检查会改工作树，先记录并在本报告中列出，不擅自清理。依赖不可用时报告 `BLOCKED`，不得声称通过。

## 检查

1. `git -C <worktree> status --short` 和 `git -C <worktree> diff -- <允许范围>`，确认范围不越界；不要读取其他工作区。
2. 从 `factory/v2-local-baseline` 的实际技术栈运行：`bash factory/bin/verify-product.sh <worktree>`；其内部调用根 `npm test`、`npm run test:server`、Express/SQLite 与 JSON/JS 检查。缺少原生 SQLite 绑定时记录 `BLOCKED`，不要修改产品逻辑。
3. 读取 `.claude/skills/verify-family-tree/SKILL.md` 与 `.claude/skills/verify-family-tree/features/`，逐条运行验收标准的真实用户路径/静态检查。缺实际特性文件、微信 DevTools、本地后端或测试数据时，相关结论为 `BLOCKED`。真实 AppID 不等于 UI 已验收；mock 必须标注；不得恢复旧云开发或把占位检查当通过。
4. 将每条命令以参数数组、退出码、日志路径记录；用 `node factory/bin/record-verification.js ...` 写本地证据及 SHA-256。证据留在本机，不宣称已上传或有外部链接。

## 结论

只能为 `PASS`、`ISSUES` 或 `BLOCKED`。报告证据路径、复跑命令、每条验收标准的实际观察。`ISSUES` 回送实现者，最多 3 次修复；`BLOCKED` 或超限交主人裁决。即使 PASS 也不合并，等待主人在本聊天明确同意。

Placement: this machine (local), the user named it.
