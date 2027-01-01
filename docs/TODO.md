# 开发计划

## v2.0 重构（2026-12-26 完成）
- [x] SPEC v2.0：产品重定义，关键决策定案（原生小程序 + 自建后端）
- [x] 自建后端 server/：Express + SQLite + REST API + token 认证
- [x] 前端服务层 services/ + request 封装，页面不再直接调云函数
- [x] 登录改造：wx.login code2session + 新头像昵称接口
- [x] 移除微信云开发（cloud/ 目录已删除）
- [x] API 端到端测试 15 个；CI 更新（前端测试 + 后端测试 + 结构校验）
- [x] DevTools CLI 全量编译通过（660 KB）

## v2.1 候选
- [ ] 成员多配偶关系（spouse_id 单字段限制 → 关系边表）
- [ ] 头像上传到自有存储（当前 avatar 仅存 URL）
- [ ] 家族公告 / 操作日志
- [ ] 后端部署文档（pm2 + nginx + HTTPS）

## v2.2 候选
- [ ] 生日提醒订阅消息
- [ ] 数据导出 Excel/PDF
- [ ] 分享海报生成

## v2.3 候选
- [ ] 家族相册 / 长辈生平事迹文章

## 已知待办
- [ ] 替换占位 tabBar 图标与 default-avatar.png（当前为纯色占位图）
- [ ] 真机预览时把 miniprogram/config.js 的 apiBaseUrl 改为局域网 IP
- [ ] 生产环境配置 WX_APPSECRET 并关闭 DEV_AUTH
