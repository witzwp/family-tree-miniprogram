# v2 基线适配决策

日期：2027-01-01。上游 `d6552751c49964c1eb2c7b87f494f2fd6f41d1dc`；六步仍是 Frame → Fan out → Verify → Merge → Writeback → Correct。

| 步骤 | v2 基线适配 | 硬停止点 |
|---|---|---|
| Frame | Issue 验收映射到原生小程序 + Express/SQLite，白名单与证据 | baseline_review 先复核；主人批准前不派工 |
| Fan out | 独立 child worktree，显式本地 base ref | 不默认 main，不自动实现 |
| Verify | 根 npm test + server npm test + Supertest/SQLite/JSON/JS + `verify-family-tree` 模拟器真实路径；mock 明示，证据哈希最终封存 | 实现者不自验，UI/DevTools 缺失记 BLOCKED |
| Merge | 本地协调、串行、全量闸门 | 主人批准，不 push、不 PR |
| Writeback | 实现摘要、merged commit、证据与关闭预览 | 永久 dry-run；需合并事实与主人批准 |
| Correct | 基线映射、状态机、测试与本地证据 | 不靠弱化验收或改产品逻辑变绿 |

## 产品复制与敏感边界

- 从主检出逐项比较 staged/unstaged/untracked，按 64 个白名单文件复制，8 个旧云开发路径保留删除；复制后逐文件 SHA-256 与源一致。
- 排除 6 个明确项：`preview-qr.png` 临时预览图、`project.private.config.json` 本地配置、4 个旧云函数 lockfile。现有 ignore 的 `.env`、数据库、node_modules 不复制、不读取内容。
- 提交前 64 个内容文件（55 个文本、9 张静态图片）进行高置信秘密扫描，未发现凭据。`.env.example` 是模板，AppSecret 为空；公开项目 AppID 不是 AppSecret。
- 源主检出没有 stash/reset/clean、没有提交或分支。另一个旧工厂工作区不读写。

## 验证与依赖事实

- 不再使用旧 main 的 ESLint/cloud 函数检查。v2 根 scripts 为 `test` / `test:server`，server scripts 为 `test`；CI 已随产品提交改为 Node 20 与真实测试。
- `npm ci --ignore-scripts --offline` 可审计恢复锁定包。SQLite 原生绑定需要明确的本机脚本许可。本机 npm 12.2.3 的 `install-scripts approve better-sqlite3@12.11.1` 会在 `server/package.json` 写入精确版本白名单；本主工作区保留这一可复现配置，只允许该包构建，其他依赖脚本仍拒绝。原 `--allow-scripts=... rebuild` 写法在本机不可用。
- Issue 引用旧云函数、member-card、旧 verify、云环境或路由差异时返回 `baseline_review`。明显已经存在的能力也只能写“需基线映射复核”，不能关闭 Issue 或宣称完成。

## 本地分支可继承性

2027-01-01 后续：用户指定 `~/factory/` 为主工作区。`factory/config/factory.json` 与 `factory/bin/env.sh` 现固定 `workerBaseRef=factory/v2-local-baseline` 和产品 SHA，Orca 项目 base ref 同步。后续 Orca new-child 显式传 `--base-branch factory/v2-local-baseline`；项目远端 main 仍指向 b869188，不能承载 v2 验证。原 `witzwp/v2-local-baseline` 和 worktree 未修改，新分支未 push。

动态队列与证据只存在本工作区。旧工厂 `/family-tree-issue-factory` 保持未提交文件，不复制任何旧 queue/card/artifact/report；`automation-prompt.txt` 已指向 `/Users/wizhang/factory/family-tree-miniprogram` 新路径。本任务未创建或修改 automation。
