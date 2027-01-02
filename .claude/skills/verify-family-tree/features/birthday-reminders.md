# 近期生日与订阅提醒

## 用户怎么到达

家谱首页 `pages/family/tree` 选择「近期生日」，进入 `pages/birthday/index?familyId=<id>`。成员卡片的 `.member-heading` 进入既有 `pages/member/detail?id=<id>&familyId=<id>`。

## 怎么驱动

真实 DevTools 页面驱动（临时 SQLite + 独立后端 + 显式 mock `wx.login`/DEV_AUTH）：

```bash
FACTORY_VERIFY_PORT=43872 FACTORY_VERIFY_AUTO_PORT=9422 \
node .claude/skills/verify-family-tree/scripts/verify-birthday.cjs
```

驱动器创建倒计时为 0、已故、无效日期三类成员，读取真实 `GET /api/birthdays`，通过 `reLaunch` 打开页面，断言 `.birthday-card` 数量、今天/已故标记、配置缺失状态，再点击详情。证据为 `birthday-list.png`、`member-detail.png`、脱敏响应/page data、`summary.json`、`manifest.sha256`。

机器检查：`TZ=UTC npm --prefix server test` 与 `TZ=America/Los_Angeles npm --prefix server test`。前端 consent mapping：`npm test -- --runInBand`。

公开模板 ID 配置 journey（只读取 `config.reminder.example.js` 的公开字段并生成忽略文件，结束后删除）：

```bash
FACTORY_VERIFY_PORT=43877 FACTORY_VERIFY_AUTO_PORT=9428 \
node .claude/skills/verify-family-tree/scripts/verify-birthday-consent.cjs
```

该 journey 断言 capability 三项均为 true、无运行时模板注入、显式点击调用一次 mock `requestSubscribeMessage`，并核对 grant 的 occurrence_date 与年度 reminder 相同。

## 可观察终态

- 未来 30 天（含今天）有效生日按 occurrence/member id 排序；`countdownDays=0` 显示「今天」。
- 缺/无效日期不进入列表或队列；已故显示「已故 · 不提供提醒授权」。
- 原始 2 月 29 日与非闰年 2 月 28 日说明同时展示。
- 页面加载没有订阅授权调用；每次显式点击只授权一个 user/member/node，接受显示「授权已记录，等待调度」而非送达成功。
- 模板/AppID/AppSecret/push disabled 显示明确不可用状态。
- 详情 deep link 的后端 403 由 `server/test/birthdayAuthz.test.js` 断言，不能只靠页面 `isFamilyMember`。

## Gotchas / BLOCKED

- 本驱动器仅 mock 登录，不 mock 微信订阅结果，不触发真实微信授权或发送；真实授权、送达、真机和持久 timer 均 **BLOCKED**。
- 本地 gateway 测试的 `errcode=0` 不是实际微信送达证据。
- `sent` 是服务端已收到明确成功响应，不是用户阅读回执；timeout/stale `unknown` 不自动重发。
- 独立验证者须重新执行并核对证据；实现者不能用此脚本自判 Issue 完成。
