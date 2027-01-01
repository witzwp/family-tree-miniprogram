# Item 40 本地 v2 基线与工厂验证报告

日期：2027-01-01。范围：仅本地基线分支与本地提交；不 push、不建 PR、不写 GitHub、不派产品实现。

## 工作区与提交

- 基线工作区：`/Users/wizhang/orca/workspaces/family-tree-miniprogram/family-tree-v2-local-baseline`
- 本地分支：`witzwp/v2-local-baseline`
- 产品提交：`97eb70eafe57daf7bbbdd5cd42b0616e01b67496`
- 工厂提交：`5d24da90060c71593941347076b1b6d815164904`（后续仅补充说明文件忽略例外，不改变上述产品基线）。
- 原工厂：`/Users/wizhang/orca/workspaces/family-tree-miniprogram/family-tree-issue-factory` 仅作为静态源读取，未提交或清理。
- 主检出 `/Users/wizhang/hermes/family-tree-miniprogram` 仍为 `main` / `b8691884e7d14c0b49777f830f04eecc53261779`，与 `origin/main` 同步；其未提交重构仍保留。

## Hermes 与现场复核

先收到协调者转发的 Hermes 只读报告，再现场核实 staged/unstaged/untracked，没有依赖其数量作为复制依据。v2 实际为原生小程序、Express 4 + better-sqlite3 REST API、Jest + Supertest、自研 Canvas 与 F6 预打包库。旧云开发从产品代码与配置删除。

### 复制白名单

- 30 个已跟踪修改 + 34 个新文件 = 64 个白名单文件，逐一 SHA-256 与源一致；8 个已暂存 cloud 删除保留。
- 产品提交总计 72 个变更路径：8884 additions / 1691 deletions。
- 6 个明确排除项：临时 `preview-qr.png`、本地 `project.private.config.json`、4 个旧云函数 lockfile。
- 现有忽略的 `server/.env`、`server/data/`、node_modules 与其他生成物未复制、未读取内容。`.env.example` 为模板，AppSecret 为空。
- 提交前对 64 个内容文件（55 个文本、9 张图片）执行高置信 token/私钥/秘密赋值扫描，0 findings。后续工厂候选敏感类型检查也通过。
- npm 的一次性根依赖安装恢复了已删除 cloud 的被跟踪文件；这些不是产品提交内容。已仅将本次新出现的残留移到审计暂存目录，并在根 `.gitignore` 添加 `cloud/` 防止回流；未动主检出。

## 独立产品验证

按锁文件执行根/server/miniprogram 的 `npm ci --ignore-scripts --offline`，没有运行未知安装脚本。根测试首次即 4/4 通过。后端首次因 SQLite 原生绑定未构建失败，测试数为 0；如实记录。

审查 better-sqlite3 的 `binding.gyp` 与 prebuild-install 后，仅对锁定 v12.11.1 构建原生绑定，再运行 `npm run test:server`：15/15 通过。`npm install-scripts approve` 意外改动 `server/package.json` 被发现并恢复为源产品内容；该 npm 行为没有混入提交。

最终：

```bash
npm --prefix <baseline> test
npm --prefix <baseline> run test:server
bash <baseline>/factory/bin/verify-product.sh
```

- 根 Jest：1 suite / 4 tests，通过。
- Express/SQLite Supertest：1 suite / 15 tests，通过，使用系统临时测试 DB，测试后清理。
- v2 产品机器闸门：**10 检查 / 0 失败**，包含 scripts、依赖、真实前端/后端测试、JS 语法、JSON、v2 文件与 SQLite 内存探针。
- 最终证据：`factory/artifacts/product-checks/2027-01-01T04-28-56Z-43873/`（含日志与 manifest.sha256）。
- 未执行微信 DevTools UI 或真实微信登录，不能将机器测试当作 UI 全量验收；本任务没有部署或启动新的后端服务。

## 工厂迁移与验证

- 复制静态 factory 文件，不复制旧 `state/cards/artifacts/reports` 和旧 main 验证报告；新队列从空状态重建。
- 配置与 env 固定 `witzwp/v2-local-baseline` 和产品 SHA；Worker 模板要求显式 `--base-branch witzwp/v2-local-baseline`。
- Orca 默认从 main 创建 child，因此不能省略此参数。本地分支未 push，其他机器/全新克隆无法继承，需主人决定后续保存方式。
- verify-product 改用真实 `npm test` / `npm run test:server`，不再检查旧云函数；不把旧 ESLint 缺失带为当前失败。
- `baseline_review` 表示需基线映射复核，不能派工，不表示 Issue 已完成；旧架构不匹配可打断 implementing/verifying。
- 完整 automation prompt 新路径：`/Users/wizhang/orca/workspaces/family-tree-miniprogram/family-tree-v2-local-baseline/factory/templates/automation-prompt.txt`。**协调者需更新 automation prompt**；本任务未创建 automation。

### 工厂测试与真实只读 intake

```bash
node --test factory/tests/factory.test.js factory/tests/queue-cli.test.js
node factory/bin/run-cli-checks.js
bash -n factory/bin/intake.sh factory/bin/verify-product.sh factory/bin/env.sh
bash factory/bin/intake.sh
```

- 原有 10 个测试：10/10 通过。额外覆盖旧云/缺 features 优先级及 verifying → baseline_review。
- CLI 隔离演练：3 个入队条目，第二次均 unchanged；恶意/多行标题未执行。
- 真实 gh：8 个 open Issue，`githubWrites=false`，无写操作。
- 最终分诊：#1–#4、#8 为 `baseline_review`；#5–#7 为 `needs_info`（缺各自 features 验证文件）。没有选择或实现任何 Issue。
- 重复真实 intake 的 queue/workflow/card 哈希保持一致；首次与后续 report 的 created/unchanged 是预期差异。

## 最终范围与停止点

工厂提交仅包含 `factory/` 静态叠加层与根 `.gitignore` 的 `cloud/` 排除。动态状态与证据均被忽略。提交后记录 git log/status，并再次核对主检出。

停止于本地产品提交与工厂提交完成，等待协调者审查。未 push、未发布、未派产品实现。
