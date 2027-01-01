# 家族邀请海报与确认加入

## Sub-features

家谱页「分享海报」入口、生成前内容与隐私说明、真实微信小程序码请求、Canvas 海报预览、相册保存与重授权、扫码后的登录/脱敏邀请预览、明确确认加入和重复加入。

## How to get to it (user POV)

已登录成员在家谱页点击「分享海报」，核对内容后点击「确认内容并生成海报」。服务端必须具备独立邀请签名配置及真实 AppID/AppSecret；失败时只显示原因和重试，不能展示伪二维码。接收者从微信扫描小程序码进入 `/pages/family/poster?scene=...`，登录后查看家族名称，点击「确认加入」并再次确认后才可加入。

## Driving it with miniprogram-automator

当前 worktree 的 `verify-local.cjs --allow-mock-login` 会驱动 onboarding 和海报入口，断言 `.poster-entry`、`.generate-btn`、`.retry-btn`，保存 `04-poster-content-preview.png`、`05-poster-unavailable.png`、`06-invitation-login.png` 与相应 page data。此显式 mock 只覆盖本地 DEV_AUTH 和 QR 配置缺失的失败路径，不是生产 QR、扫码、Canvas 或相册通过证据。

## Gotchas

- 微信 `getwxacodeunlimit` 的 `scene` 最长 32 字节；当前服务端使用 24 字节随机数的 base64url（32 字符），另在 SQLite 中保存 HMAC 绑定的 family/inviter/expiry。不可把较长 JWT 直接塞入 scene。
- 生产二维码目标为 `pages/family/poster`，`env_version=release`。小程序未发布时不能声称生产扫码通过。
- `INVITATION_SECRET` 至少 32 字符，由服务端环境注入；不得以 DEV_AUTH 或测试值代替生产配置。
- 相册权限拒绝、设置页重授权及最终保存结果必须在真机/微信环境逐项留证；mock 或静态代码不算 PASS。
- 退出家族邀请人、已退出成员生成海报、过期/篡改/错家族邀请、未登录预览、重复加入由后端 Supertest 覆盖；独立验证者仍需复核。
