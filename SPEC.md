# 家谱微信小程序 - 产品规格说明书 v2.0

## 📋 项目概述

**项目名称**: 家族树 (FamilyTree)
**类型**: 微信小程序
**目标用户**: 家族成员（各年龄段）
**核心功能**: 成员信息登记 + 家谱可视化（树形图 / 脑图 / 时间轴）

### 核心价值
- 收集和保存家族历史与成员信息（数据自主：自有服务器、自有数据库，随时备份导出）
- 可视化展示家族关系和辈分结构
- 便于家族成员间相互了解和联系

---

## ✅ v2.0 关键决策（已定案）

| 待决项 | v1.0 状态 | v2.0 定案 |
|--------|-----------|-----------|
| 前端框架 | 原生 vs Taro | **原生小程序**（包体小、无构建依赖） |
| 后端方案 | 云开发 vs 自建 | **自建后端**：Node.js + Express + SQLite，REST API |
| 家谱图库 | 自研 Canvas vs 图表库 | 自研 Canvas（树形）+ F6 预打包 bundle（脑图） |
| 多家族支持 | 未定 | **支持**，一个用户可属于多个家族，可切换 |
| 代录入 | 未定 | **支持**，可为已故长辈 / 无微信亲属录入 |
| 用户登录 | 一键授权 | `wx.login` code2session + 头像昵称补充 |

**为什么自建后端**：数据完全自主（家谱数据是家族资产，不应锁定在云平台）；
SQLite 单文件数据库，备份 = 复制一个文件；无云开发套餐费用与配额限制。

---

## 🎯 功能需求

### 1. 用户登录与身份
- `wx.login` 获取 code → 后端 code2session 换取 openid → 签发会话 token
- 首次使用需完成实名登记（真实姓名，用于家谱）
- 已登记用户自动识别并进入家谱首页
- 头像、昵称可随时修改（新接口：chooseAvatar 按钮 + nickname 输入框）

### 2. 个人信息登记
**首次进入流程**:
1. 欢迎页 + 简介
2. 填写基本信息：姓名（真实）、性别、出生日期、籍贯/现居地、联系电话（可选）、微信号（可选）、头像（可选）、简介（可选）
3. 关联家族关系：父亲 / 母亲 / 配偶 / 子女（搜索已有成员或新建）
4. 完成登记 → 进入家谱首页

### 3. 家谱可视化（首页）
- **树形视图**：传统家谱树，按辈分自上而下
- **脑图视图**：以当前成员为中心发散（F6 mindmap 布局）
- **时间轴视图**：按出生年份排列家族成员
- 交互：点按查看详情、缩放拖拽、切换中心成员

### 4. 成员详情页
- 头像 + 基本信息 + 辈分标签
- 关系图谱：父母、配偶、子女、兄弟姐妹
- 联系方式（仅家族成员可见）
- 编辑入口（创建者或本人）

### 5. 家族管理
- 创建 / 加入多个家族，随时切换当前家族
- 添加 / 编辑成员（支持代录入已故长辈）
- 删除成员：有子女的成员不可删除
- 邀请：分享小程序码 / 海报给家族群

### 6. 数据统计
- 总人数、辈分分布、性别比例、地域分布
- 姓氏 TOP10、平均年龄子女数、出生年份跨度
- 生日提醒（后端基于 Asia/Shanghai 权威计算近期生日；小程序主动逐节点订阅微信提醒）

---

## 🗄️ 数据模型（SQLite）

### users — 用户表
```sql
id            INTEGER PRIMARY KEY AUTOINCREMENT
openid        TEXT UNIQUE NOT NULL      -- 微信 OpenID
unionid       TEXT
avatar_url    TEXT
nickname      TEXT
created_at    TEXT DEFAULT (datetime('now'))
updated_at    TEXT
last_login_at TEXT
```

### sessions — 会话表
```sql
id         INTEGER PRIMARY KEY AUTOINCREMENT
token      TEXT UNIQUE NOT NULL        -- 随机 32 字节 hex
user_id    INTEGER NOT NULL REFERENCES users(id)
created_at TEXT DEFAULT (datetime('now'))
expires_at TEXT NOT NULL
```

### families — 家族表
```sql
id          INTEGER PRIMARY KEY AUTOINCREMENT
name        TEXT NOT NULL
description TEXT
root_member_id INTEGER                  -- 始祖成员
created_by  INTEGER REFERENCES users(id)
created_at  TEXT DEFAULT (datetime('now'))
```

### family_members — 家族成员关联表
```sql
id         INTEGER PRIMARY KEY AUTOINCREMENT
family_id  INTEGER NOT NULL REFERENCES families(id)
member_id  INTEGER NOT NULL REFERENCES members(id)
user_id    INTEGER REFERENCES users(id)  -- 关联的登录用户（可为空=代录入）
role       TEXT DEFAULT 'member'         -- admin / member
joined_at  TEXT DEFAULT (datetime('now'))
UNIQUE(family_id, member_id)
```

### members — 成员表
```sql
id               INTEGER PRIMARY KEY AUTOINCREMENT
family_id        INTEGER NOT NULL REFERENCES families(id)
user_id          INTEGER REFERENCES users(id)   -- 本人登录账号（可为空）
name             TEXT NOT NULL
gender           TEXT                            -- male / female
birth_date       TEXT                            -- YYYY-MM-DD
death_date       TEXT                            -- 已故成员
birthplace       TEXT
current_location TEXT
phone            TEXT
wechat_id        TEXT
avatar           TEXT
bio              TEXT
father_id        INTEGER REFERENCES members(id)
mother_id        INTEGER REFERENCES members(id)
spouse_id        INTEGER REFERENCES members(id)
generation       INTEGER DEFAULT 1               -- 辈分（自动计算）
created_by       INTEGER REFERENCES users(id)
updated_by       INTEGER REFERENCES users(id)
is_verified      INTEGER DEFAULT 0
created_at       TEXT DEFAULT (datetime('now'))
updated_at       TEXT
```

> **已知限制**：配偶为单对单字段（`spouse_id`），不支持一人多段婚姻关系；
> 再婚、多配偶场景 v2.x 通过关系边表升级。

---

## 🔌 API 设计（REST，统一响应包 `{ code, message, data }`）

认证方式：`Authorization: Bearer <token>`（除登录接口外）。

### 认证
```
POST /api/auth/login        { code, avatarUrl?, nickName? } → { token, user }
GET  /api/auth/status       → { isLoggedIn, isRegistered, userInfo, memberInfo }
PUT  /api/auth/profile      { avatarUrl?, nickName? }
```

### 成员
```
GET    /api/members/search?familyId=&keyword=&generation=&gender=&limit=&fuzzy=
POST   /api/members                 创建成员
GET    /api/members/:id             详情（含 relations: 父母/配偶/子女）
PUT    /api/members/:id             更新
DELETE /api/members/:id             删除（有子女禁止）
GET    /api/members/tree?familyId=&rootId=&depth=   家谱树
GET    /api/members/stats?familyId= 家族统计
GET    /api/birthdays?familyId=      未来 30 天生日（服务端权威计算）
GET    /api/reminders/settings       当前用户提醒设置
PUT    /api/reminders/settings       更新当前用户设置
PUT    /api/reminders/members/:id    当前成员 override / 关闭
POST   /api/reminders/consents       幂等记录一次性订阅授权
GET    /api/reminders/capability     仅返回推送能力布尔标志
```

### 家族
```
GET  /api/families                  我加入的家族列表
POST /api/families                  创建家族 { name, description? }
GET  /api/families/:id              家族详情
POST /api/families/:id/join
POST /api/families/:id/leave
```

### 错误码
| code | 含义 |
|------|------|
| 0 | 成功 |
| 401 | 未登录 / token 失效 |
| 403 | 无权限（非家族成员） |
| 404 | 资源不存在 |
| -1 | 业务错误（message 说明） |

---

## 🛠️ 技术栈（定案）

### 前端（`miniprogram/`）
- 微信小程序原生框架，无构建步骤
- 自研 Canvas 家谱树组件（`components/family-tree`）
- F6 脑图：`libs/f6.js` 预打包 UMD bundle（本地内置，绕过 npm 构建限制）
- 网络层：`utils/request.js` + `services/`（页面不直接发请求）

### 后端（`server/`）
- Node.js ≥ 20 + Express 4
- better-sqlite3（同步 API、零运维、WAL 模式）
- 认证：code2session + 数据库会话表（Bearer token）
- 测试：jest + supertest（API 端到端）

### 部署
- 单进程 systemd / pm2 托管；SQLite 文件每日备份
- 反向代理：nginx / Caddy 终结 HTTPS（小程序正式环境要求 HTTPS + 域名备案）

---

## 📱 页面清单（14 页；新增生日页，既有路径不变）

| 页面 | 说明 |
|------|------|
| pages/welcome/index | 欢迎引导 |
| pages/login/index | 登录（wx.login + 头像昵称） |
| pages/register/profile | 基本信息登记 |
| pages/register/relations | 关系登记 |
| pages/family/tree | 家谱首页（树形/脑图） |
| pages/family/select | 家族切换/创建 |
| pages/family/timeline | 时间轴视图 |
| pages/birthday/index | 近期生日与逐节点订阅设置 |
| pages/member/detail | 成员详情 |
| pages/member/add | 添加成员 |
| pages/member/edit | 编辑成员 |
| pages/search/index | 搜索 |
| pages/statistics/index | 统计 |
| pages/user/index | 个人中心 |

---

## 🔒 隐私与安全

- 手机号、微信号仅同家族成员可见（API 层过滤）
- 密码不存在：微信 openid 即身份，token 30 天过期、可吊销
- 所有写接口校验家族成员身份（防止越权改他人家族数据）
- SQLite 文件 + 上传图片目录纳入每日备份
- **密钥管理**：AppSecret 只存服务器环境变量，绝不进 git

---

## 📅 开发计划

| 阶段 | 内容 | 状态 |
|------|------|------|
| v2.0 重构 | SPEC 重定义、自建后端（Express+SQLite）、前端服务层改造、移除云开发 | 进行中 |
| v2.1 | 成员多配偶关系边表、家族公告、操作日志 | 待规划 |
| v2.2 | 生日提醒推送、数据导出 Excel/PDF、分享海报 | 生日提醒本地实现中；真实微信/部署待验证 |
| v2.3 | 家族相册 / 事迹文章（长辈生平） | 待规划 |

---

**文档版本**: v2.0
**创建日期**: 2026-03-03
**重大更新**: 2026-12-26 — 产品重定义（自建后端定案）
**作者**: Winston Zhang
