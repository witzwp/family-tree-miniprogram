# 首次登录与开始登记

## Sub-features

未登录页、头像与昵称、开发登录、欢迎引导、基本信息输入；不覆盖生产微信 code2session。

## How to get to it (user POV)

启动独立本地后端后打开小程序，`/pages/login/index` 输入昵称和头像，点击「登录」；欢迎页点击「开始登记」。

## Driving it with miniprogram-automator

运行 `verify-local.cjs --allow-mock-login`；以 `.nickname-input`、`.login-btn`、`.action-section .btn-primary`、`.form-input` 驱动，观察登录页 → 欢迎页 → 基本信息页。此 mock 仅验证本地 DEV_AUTH 流程，不能写成真实微信登录 PASS。

## Gotchas

头像系统选择器需要人工或测试替身；真实微信登录需合法 AppSecret 和授权环境。旧 `welcome.onLoad` 的跳转行为不作为登录成功的唯一判据；以最终页面与 data 为准。
