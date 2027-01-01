# Family Tree v2 特性地图

基线：`factory/v2-local-baseline`（初始产品提交 `97eb70eafe57daf7bbbdd5cd42b0616e01b67496`），不是远端旧云开发 `main`。

| 特性 | 文件 | 当前证据范围 |
| --- | --- | --- |
| 首次登录与开始登记 | `onboarding.md` | 2027-01-01 模拟器真实页面驱动 PASS；wx.login/头像为显式 mock |
| 家谱树与视图切换 | `family-tree.md` | 地图已建；UI 未全路径验证 |
| 成员管理 | `members.md` | API 测试通过；UI 未全路径验证 |
| 搜索与成员详情 | `search.md` | API 测试通过；UI 未全路径验证 |
| 家族与统计 | `family-statistics.md` | API 测试通过；UI 未全路径验证 |

| 家族邀请海报 | `invitation-poster.md` | 2027-01-02 当前分支模拟器入口/生成前内容/凭据失败重试/邀请登录已留证；真实码、扫码、Canvas、相册仍 BLOCKED |

机器检查：`factory/bin/verify-product.sh` 10/10；当前分支前端 Jest 11/11、后端 Supertest 30/30。上述数字以本次命令输出为准；原基线证据：`factory/artifacts/verify-local/2027-01-01T08-43-58-020Z/`。这些结果不代表完整特性地图、真实微信登录、真机或部署验收。

每次产品变更须同步更新对应特性路径和可观察终态。没有实际驱动与证据的特性不得标 PASS。
