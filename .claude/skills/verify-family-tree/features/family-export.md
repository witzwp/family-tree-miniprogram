# 家族档案导出

## Sub-features

当前家族选择、Excel/PDF 生成、生成中/成功/失败/重试、联系方式二次确认、授权下载、撤销/过期、微信打开与文件转发、临时文件清理。

## How to get to it (user POV)

家谱页视图栏「导出」或个人中心「数据导出」→ `pages/family/export`。只能导出当前家族；选择 Excel/PDF，默认不含联系方式。点击生成后轮询真实任务，再选择打开、转发、保存说明或撤销临时下载。

## Driving it with miniprogram-automator

使用 `scripts/verify-export.cjs --allow-mock-login`，指定未占用 `FACTORY_VERIFY_PORT`、独立 `FACTORY_VERIFY_AUTO_PORT` 和仓库外 `FACTORY_EVIDENCE_DIR`。脚本启动临时 SQLite 后端，显式 mock 登录，驱动 `.create-btn`、`.generate-btn`、`.open-file-btn`、`.share-file-btn` 等选择器，保存页面 data/截图/日志，清理本轮后端与临时 DB。

实际页面操作才算 UI 证据；`callWxMethod` 的下载/打开/转发观察只代表模拟器，不能证明真实聊天收件人收到文件或真机保存成功。失败/不可用项保留 BLOCKED，不自动替换为 mock 成功。

## Machine/API checks

```bash
npm test -- --runInBand
npm --prefix server test
```

`server/test/export.test.js` 通过真实 API 下载文件，ExcelJS 重读 XLSX，PDF.js 重读 PDF，覆盖字段、稳定 ID 关系、中文、多页表头/页脚、完整虚构记录、空家族、缺生日、默认隐私、联系方式开关、跨家族、撤销/过期、失败清理和限流。`__tests__/family-export-page.test.js` 覆盖页面状态与微信调用参数，微信 API 均为测试桩。

## Gotchas

- 任务 ID、下载 URL、会话均为创建者/当前家族成员绑定；不能只靠随机 URL 作为授权。
- 默认 TTL 15 分钟，服务端撤销或过期不能撤回用户已保存/转发的文件。
- 真实 `WX_APPSECRET` 登录、真机保存、原生文件预览、聊天转发和接收人结果没有设备/凭据时均为 **BLOCKED**。
- PDF 使用捆绑 Noto Sans SC TTF；不要用机器字体路径替代，不要生成真实家族档案到 git。
- 本功能不含家谱树图片导出；既有绿色悬浮图片按钮是另一路径。
