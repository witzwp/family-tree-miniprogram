---
name: verify-family-tree
description: 验证 Family Tree v2 原生微信小程序与 Express/SQLite 后端；驱动真实用户路径并保留可复跑证据。用户要求验证、验收、测试小程序、核查功能是否可用时使用。
---

# verify-family-tree

适用于 `/Users/wizhang/factory/family-tree-miniprogram` 的本地 v2 基线。先确定产品基线与改动范围；不要把 `main` 的旧云开发代码、已有 3000/3100 服务或其他 worktree 的结果当作本工作区验证。

## Launch

1. 安装依赖（锁定版本，不执行未知安装脚本）：

```bash
npm --prefix /Users/wizhang/factory/family-tree-miniprogram ci --ignore-scripts --offline
npm --prefix /Users/wizhang/factory/family-tree-miniprogram/server ci --ignore-scripts --offline
npm --prefix /Users/wizhang/factory/family-tree-miniprogram/miniprogram ci --ignore-scripts --offline
```

2. 当前 npm 12.2.3 不支持旧文档的 `--allow-scripts=... rebuild` 参数。`server/package.json` 仅允许 `better-sqlite3@12.11.1` 安装脚本；其 `prebuild-install || node-gyp rebuild --release` 与 `binding.gyp` 已审查。其他依赖脚本仍拒绝：

```bash
npm --prefix /Users/wizhang/factory/family-tree-miniprogram/server rebuild better-sqlite3@12.11.1 --offline
```

3. 本轮验证唯一入口：

```bash
FACTORY_VERIFY_PORT=43871 \
node /Users/wizhang/factory/family-tree-miniprogram/.claude/skills/verify-family-tree/scripts/verify-local.cjs --allow-mock-login
```

脚本检查目标 HTTP 端口未占用后，启动独立后端，设置 `PORT=43871`、临时 `DATABASE_PATH`、`DEV_AUTH=1`、空 `WX_APPSECRET`，通过 `http://127.0.0.1:43871/api/health` 的 `{code:0}` 判 ready。自动化默认端口 9421，可用 `FACTORY_VERIFY_AUTO_PORT` 覆盖。

`--allow-mock-login` 明确 mock `wx.login` 和头像回调；**此模式不是实际微信 AppSecret 登录或真机验证**。不带此参数走真实 UI 登录，须人工完成头像选择；如果无法完成则 `BLOCKED`，不得悄悄改用 mock。

验证前仅清理本小程序模拟器的 `authToken` / `currentFamilyId` 和 globalData 登录态，保证重复运行不会受上一次登录内存影响；不清除真实用户数据库或他人工作区。清理记录写入 `steps.json`。

## Doctor

```bash
bash /Users/wizhang/factory/family-tree-miniprogram/factory/bin/verify-product.sh \
  /Users/wizhang/factory/family-tree-miniprogram
'/Applications/wechatwebdevtools.app/Contents/MacOS/cli' islogin
'/Applications/wechatwebdevtools.app/Contents/MacOS/cli' open \
  --project /Users/wizhang/factory/family-tree-miniprogram
'/Applications/wechatwebdevtools.app/Contents/MacOS/cli' auto \
  --project /Users/wizhang/factory/family-tree-miniprogram --auto-port 9421 --trust-project
```

- 产品闸门含根 Jest、后端 Supertest、JS/JSON、必要文件与 SQLite 内存探针。
- UI 用 `miniprogram-automator@0.13.0`（独立安装在 `/Users/wizhang/factory/verification-tools/`）读取 `currentPage()` 和选择器；DevTools `agent tool` 对本项目报 `agent.skills is empty in app.json`，不得为了绕过它擅加业务 `app.json` 配置。
- `cli auto` 可能输出 `ENOTFOUND http://127.0.0.1` 同时返回 0；只有 automator 成功连接才证明自动化可用。
- 3000 与 3100 已有其他长期服务；绝不能把它们当本项目的健康证明或杀它们。

## Drive

用页面路由、class selector、page data，不用坐标或 tab 顺序：

- `miniProgram.reLaunch('/pages/login/index')`；`.nickname-input` 输入测试昵称。
- 明确 mock 模式：`.avatar-btn` 触发 `chooseavatar`，并 mock `wx.login` 为 `dev-factory-verifier`。
- `.login-btn` 点击，等待 `pages/welcome/index`。
- `.action-section .btn-primary` 点击，等待 `pages/register/profile`。
- `.form-input` 输入「工厂验收成员」；页面截图与 data 必须和路径一起保存。
- 其他特性地图中的路径只有在实际驱动、断言并留证后才标 PASS；静态阅读 WXML 不算 UI 通过。
- 生日特性：`FACTORY_VERIFY_PORT=43872 FACTORY_VERIFY_AUTO_PORT=9422 node .claude/skills/verify-family-tree/scripts/verify-birthday.cjs`；真实页面打开近期生日、倒计时/已故/无效日期与详情路径，显式 mock 仅限 wx.login/DEV_AUTH，真实授权和送达 BLOCKED。

## Evidence

默认落 `factory/artifacts/verify-local/<UTC时间戳>/`，可用 `FACTORY_EVIDENCE_DIR` 改到独立验证目录。脚本生成：

- `summary.json` / `steps.json`：独立端口、PID、mock 边界、实际观察与清理结果；
- `01-login.png`、`02-welcome.png`、`03-register-profile.png`；
- `02-after-login.json`、`03-register-profile.json`；
- `backend.log`、`devtools-cli.log`、`console.json`、`exceptions.json`；
- `manifest.sha256`。

响应中的 token 必须脱敏；不读取 `.env`、真实用户 DB 或其他工作区凭据。无异常监听不代表没有业务失败，必须同时断言页面和状态。

## Cleanup

脚本仅结束自己启动的独立后端 PID，不断开整个 DevTools，不按进程名 kill；断掉 automator 连接，删除临时 SQLite 和 WAL/SHM。证据在清理后仍须存在。

复跑清理检查：独立 `43871` 应拒绝连接，临时 DB 不存在，截图与 manifest 可读。不要清理用户的已有后端、DevTools 项目或工作树。

## Helpers

- `scripts/verify-local.cjs`：上述真实后端 + 模拟器 onboarding 验证。
- `factory/bin/verify-product.sh`：机器闸门，不替代 UI 或独立验证者。
- `factory/bin/intake.sh`：只读 GitHub Issue intake；不得当作派工许可。
- `factory/bin/record-verification.js`：按 Issue 保存命令数组、退出码与证据摘要。

实现者不得用本 skill 自判交付通过；由 Factory Test&Verifier 复核。未经真实 `WX_APPSECRET` 与微信用户环境验证，L3 只能标 `conditional`。
