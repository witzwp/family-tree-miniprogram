# 家族树 (FamilyTree)

一个用于收集和展示家族信息的家谱微信小程序。

## 🌟 项目介绍

家族树是一个专为家族设计的微信小程序，帮助家族成员：
- 📋 登记个人信息，建立家族档案（支持代录入已故长辈）
- 🌳 可视化展示家谱关系（树形图 / 脑图 / 时间轴）
- 🔍 便捷查找家族成员信息
- 📊 家族统计（辈分分布、姓氏、地域）
- 🔐 数据自主：自有服务器 + SQLite，备份 = 复制一个文件

## 🎯 核心功能

1. **个人信息登记** - 首次使用填写基本信息和家族关系
2. **家谱可视化** - 树形视图、脑图视图、时间轴视图
3. **成员管理** - 添加、编辑家族成员信息
4. **智能搜索** - 精确/模糊搜索、按辈分性别筛选
5. **数据统计** - 家族人数、辈分分布、姓氏 TOP10
6. **多家族** - 一个用户可创建/加入多个家族并随时切换
7. **生日提醒** - 近期生日、非闰年 2 月 29 日规则、逐节点一次性订阅与失败审计

## 📖 详细规格

查看完整的产品规格说明书：[SPEC.md](./SPEC.md)

## 🛠️ 技术栈

- **前端**: 微信小程序原生框架（无构建依赖）
- **后端**: Node.js + Express + better-sqlite3（REST API，Bearer token 认证）
- **可视化**: 自研 Canvas 家谱树 + F6 脑图（预打包 bundle 本地内置）
- **测试**: jest（前端工具函数）+ jest/supertest（后端 API 端到端）

## 📁 项目结构

```
├── miniprogram/        # 小程序前端
│   ├── pages/          # 14 个页面（含近期生日）
│   ├── components/     # family-tree / mindmap 组件
│   ├── services/       # API 服务层（页面不直接发请求）
│   ├── utils/          # request 封装、工具函数
│   └── libs/f6.js      # F6 预打包 bundle（绕过 npm 构建限制）
├── server/             # 自建后端
│   ├── src/routes/     # Express 路由
│   ├── src/services/   # 业务逻辑
│   ├── src/db/         # schema / 连接 / 种子数据
│   └── test/           # API 端到端测试
└── SPEC.md             # 产品规格 v2.0
```

## 🚀 快速开始

```bash
# 1. 启动后端（首次先建 .env，见 server/.env.example）
cd server
cp .env.example .env        # 本地开发留空 WX_APPSECRET 即开启 dev 登录
npm install
npm run seed                # 可选：生成演示家族数据
npm start                   # http://127.0.0.1:3000

# 2. 运行测试
npm test                    # 后端 API / 生日 / 权限 / 调度测试
cd .. && npm test           # 前端单元测试

# 3. 打开小程序
# 微信开发者工具导入项目根目录；
# 本地后端已启动时，开发者工具里选「不校验合法域名」即可登录。
# 未配置 WX_APPSECRET 时后端处于 DEV_AUTH 模式：任何微信登录都会
# 映射到固定的本地开发身份（dev-wxuser），方便脱机调试。
```

## 🎂 生日提醒

配置、升级迁移、一次性授权、Asia/Shanghai 调度、systemd/cron 示例、失败恢复和真实微信验证边界见 [docs/BIRTHDAY_REMINDERS.md](./docs/BIRTHDAY_REMINDERS.md)。默认 `BIRTHDAY_REMINDERS_ENABLED=false`；真实授权、送达和长期 timer 未配置时必须标记 BLOCKED。

## 📅 开发计划

见 [SPEC.md 开发计划](./SPEC.md)（v2.0 已定案，v2.1+ 待规划）

## 📄 许可证

MIT License

---
**作者**: Winston Zhang  
**创建日期**: 2026-03-03  
**v2.0 重构**: 2026-12-26（自建后端，移除云开发）
