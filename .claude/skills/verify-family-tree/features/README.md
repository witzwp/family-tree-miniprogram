# Family Tree v2 特性地图

基线：`factory/v2-local-baseline`（初始产品提交 `97eb70eafe57daf7bbbdd5cd42b0616e01b67496`），不是远端旧云开发 `main`。

| 特性 | 文件 | 当前证据范围 |
| --- | --- | --- |
| 首次登录与开始登记 | `onboarding.md` | 2027-01-01 模拟器真实页面驱动 PASS；wx.login/头像为显式 mock |
| 家谱树与视图切换 | `family-tree.md` | 地图已建；UI 未全路径验证 |
| 成员管理 | `members.md` | API 测试通过；UI 未全路径验证 |
| 搜索与成员详情 | `search.md` | API 测试通过；UI 未全路径验证 |
| 家族与统计 | `family-statistics.md` | API 测试通过；UI 未全路径验证 |
| 家族档案导出 | `family-export.md` | XLSX/PDF 实际解析与授权测试；模拟器见独立证据；真机保存/转发 BLOCKED |
| 近期生日与订阅提醒 | `birthday-reminders.md` | 2027-01-02 本地真实页面驱动 LOCAL_PAGE_PASS；登录显式 mock，真实微信/送达 BLOCKED |

机器检查：`factory/bin/verify-product.sh` 10/10；前端 Jest 12/12、后端 Jest 91/91（UTC 与 America/Los_Angeles 各一轮）。生日页面证据：`factory/artifacts/verify-birthday/2027-01-02T03-35-31-820Z/`；onboarding 历史证据：`factory/artifacts/verify-local/2027-01-01T08-43-58-020Z/`。这些结果不代表完整特性地图、真实微信登录、真机或部署验收。

每次产品变更须同步更新对应特性路径和可观察终态。没有实际驱动与证据的特性不得标 PASS。
