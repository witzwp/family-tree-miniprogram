# 生日提醒与微信订阅消息

实现 GitHub Issue #11。本文描述本地可验证的产品行为、数据库迁移和运维边界；**不代表真实微信授权、消息送达、真机或部署已验证**。

## 产品规则

- 小程序从家谱首页「近期生日」进入 `pages/birthday/index`，显示 Asia/Shanghai 当前日期起 **30 天内（含今天）** 的成员，按下次发生日期、成员 ID 排序。
- 服务端根据 `members.birth_date` 权威计算 `occurrenceDate/countdownDays`；严格接受真实 `YYYY-MM-DD`。缺失、空值和 `2023-02-29` 等不存在的日期不显示倒计时，也不进入推送队列。
- 已故成员可在家族生日列表中展示，但必须有「已故」标记，提醒开关、授权和队列均不可用。
- 2 月 29 日生日在非闰年统一于 **2 月 28 日** 庆祝。2027 年 offsets `7/1/0` 对应 `02-21/02-27/02-28`；2028 年对应 `02-22/02-28/02-29`。页面同时显示原始生日、实际发生日期和非闰年说明。
- 默认 offsets `[7,1,0]`，全局提醒初始关闭。全局/成员 NULL 表示继承；显式 false 或空 offsets 表示关闭。仅允许不同的整数 `0..30`。
- **每个用户、成员、提醒节点、年度分别请求一次微信一次性订阅**。三个默认节点不是三次授权；页面加载不自动弹出授权。接受仅记录一次发送额度，不等于已调度成功或送达。
- UI 映射状态：`off/pendingConsent/subscribed-awaiting-schedule/denied/templateMissing/pushUnavailable/exhausted/sending/sent/failed/unknown`。`sent` 只表示微信明确 `errcode=0` 且返回 `msgid`，不表示用户已阅读。
- 本地授权账本不宣称能查询微信剩余次数。每个年度重新授权；旧 grant 不挪给另一年度。

## API

所有接口均使用 Bearer session，且服务端重新验证当前用户/成员/家族关系。

| 接口 | 行为 |
| --- | --- |
| `GET /api/birthdays?familyId=` | 返回 windowDays/timeZone/members；成员包含 `memberId/name/birthDate/occurrenceDate/countdownDays/isDeceased/effectiveOffsets/consentStatus/latestDeliveryStatus/nodes` |
| `GET /api/reminders/settings?familyId=` | 当前用户在该家族的有效设置 |
| `PUT /api/reminders/settings` | `{familyId,enabled,offsets}` |
| `PUT /api/reminders/members/:memberId` | `{enabled,offsets}`；NULL 继承 |
| `POST /api/reminders/consents` | `{memberId,offsetDays,clientRequestId}`；重复 request ID 幂等，改用于其他节点返回 409 |
| `GET /api/reminders/capability` | 只返回 `templateConfigured/appConfigured/pushEnabled`，不含 AppID、AppSecret、token 或 openid |

`pages/member/detail?id=<id>&familyId=<id>` 是消息 deep link。后端不信任 query/body familyId：从 `members` 行读取 `family_id` 再验证 `family_members`。跨家族详情、生日列表、设置、成员 override 和 consent 返回 403，不返回成员资料。父母/配偶/子女关系也限制在同一家族。

## 数据与迁移

新表：`user_reminder_settings`、`member_reminder_settings`、`subscription_grants`、`birthday_reminders`、`push_attempts`、`scheduler_leases`。

- `birthday_reminders` 对 `(user_id,member_id,occurrence_date,offset_days)` 和 `grant_id` 唯一。年度发生日期区分各年，设置变更复用同一行。
- `subscription_grants` 对 `(user_id,client_request_id)` 唯一；状态 `accepted/consumed/invalidated`。
- `push_attempts` 对 `(reminder_id,attempt_no)` 唯一，追加审计，状态 `sending/succeeded/failed_retryable/failed_permanent/unknown`。
- occurrence 状态：`pending_consent/scheduled/sending/sent/failed_retryable/failed_permanent/unknown/cancelled/skipped_ineligible`。

新数据库由 `server/src/db/schema.sql` 创建。已有数据库执行 **非破坏性升级**：

```bash
npm --prefix server run db:migrate
```

`server/src/db/migrations/001_birthday_reminders.sql` 创建提醒表/索引，`002_grant_occurrence.sql` 为授权账本增加 intended `occurrence_date`。`schema_migrations` 记录版本，`connection.js` 启动时也会执行未应用的迁移。升级前备份 SQLite 文件；不会重建成员、用户或家族表，也不删除既有数据。每个 grant 只能绑定其授权年度的 occurrence，重试幂等；未链接的旧授权不会被猜配给其他年度。

## 调度与配置

复制 `server/.env.example` 到本地未跟踪的 `.env`（本任务未创建真实 `.env`）：

```text
WX_BIRTHDAY_TEMPLATE_ID=
BIRTHDAY_REMINDERS_ENABLED=false
BIRTHDAY_REMINDER_SEND_TIME=09:00
```

模板须包含 `name1`（姓名）、`date2`（庆祝日期）、`thing3`（提醒节点）。消息 page 只指向成员详情；data 不含手机号、微信号、简介、openid 或 token。`touser` 只使用发起授权的 `req.user` 对应用户 openid，绝不使用 `members.user_id`。

### 小程序公开模板 ID 配置

前端也需要同一个**公开**模板 ID 才能发起订阅。复制 `miniprogram/config.reminder.example.js` 为已被 git 忽略的 `miniprogram/config.reminder.local.js`，填写：

```js
module.exports = { birthdayTemplateId: '与 WX_BIRTHDAY_TEMPLATE_ID 相同的公开模板 ID' };
```

`config.reminder.js` 将该公开值传给 `config.js`；文件不存在或字段为空时保持 `templateMissing`，不会请求授权。不要在此目录填写 AppSecret、access_token、session token 或其他凭据。

`server/src/services/birthdayCalendar.js` 用 `Intl.DateTimeFormat({timeZone:'Asia/Shanghai'})` 获取本地 Y/M/D，日历日运算用 UTC 日序号；不依赖 host local timezone，也不直接 `new Date('YYYY-MM-DD')`。默认本地 09:00 发送；**只可在节点自己的 Shanghai 日历日、09:00 及之后补发当天节点**。前一日或更早节点标为 `skipped_ineligible/reminder_day_passed`，绝不延迟发送。

一次性运行：

```bash
npm --prefix server run reminders:run
```

可注入 `runOnce(now,gateway,{db,config})`。`scheduler_leases` 防止多实例并发。claim 的条件事务同时检查当前用户和成员的家族关系、有效提醒设置、真实生日、空 death_date、发生日期/offset、模板匹配的未消费 grant 与 enabled 标志。只有受影响行数为 1 才创建 attempt。

### systemd timer 示例（仅文档，未部署/未启动）

```ini
# /etc/systemd/system/family-tree-birthday-reminders.service
[Unit]
Description=Family tree birthday reminder one-shot
[Service]
Type=oneshot
WorkingDirectory=/srv/family-tree/server
EnvironmentFile=/srv/family-tree/server/.env
ExecStart=/usr/bin/npm run reminders:run
```

```ini
# /etc/systemd/system/family-tree-birthday-reminders.timer
[Unit]
Description=Run birthday reminders every 15 minutes
[Timer]
OnCalendar=*:0/15
Persistent=true
[Install]
WantedBy=timers.target
```

也可在运维审核后使用 cron（路径和 node 版本须替换为实际环境）：

```cron
*/15 * * * * cd /srv/family-tree/server && /usr/bin/npm run reminders:run >> /var/log/family-tree-reminders.log 2>&1
```

本 Issue 不授权启动长期 timer、部署或运行真实 WeChat 请求。

## 失败、崩溃与人工核对

- 缺少 AppID/AppSecret/template 或 push disabled：不发外部请求，记录 `missing_appid/missing_appsecret/missing_template/push_disabled`。这些可证明未发请求的故障标为 `failed_retryable`；相同配置错误至少间隔 15 分钟重试，配置恢复后可继续，不形成紧密循环。
- token/network/HTTP/WeChat errcode 分类写入 `push_attempts`；attempt 记录 wx errcode/msgid/http_status，日志只输出计数/稳定类别，绝不输出 token、AppSecret、openid 或完整消息。
- 只有微信明确 `errcode=0` 且有 `msgid` 才将 attempt 标为 `succeeded`、reminder 标为 `sent` 并消费 grant。
- 43101 表示 consent 假设失效，grant 置 `invalidated`，必须重新授权。
- 请求发出后的 timeout/disconnect 可能已送达：状态 `unknown`，**禁止自动重发**。重启后超过 15 分钟的 stale sending 也转为 unknown。
- 去重优先，人工核对 unknown 与微信后台/设备记录；不承诺微信外部 exactly-once。
- 离开家族、death_date 增加、birth_date 清空或设置禁用：待处理 occurrence 取消或标记不符合条件；审计状态保留。

## 验证边界

本地 Jest/Supertest 使用临时 SQLite 与注入 gateway，不访问真实微信。测试覆盖日历、跨年、countdown=0、时区、继承/override、403、幂等、并发 claim、年度区分、取消、重启去重、配置/网络/HTTP/errcode 失败、timeout/stale unknown 和隐私字段。

真实微信授权、实际消息送达、有效 AppID/AppSecret/template、真机 UI 与长期部署环境均须 owner 提供后另行验证；在这些条件下相关项目必须标记 **BLOCKED**，不得以 mock、列表调用或单独 errcode=0 声称真实交付。
