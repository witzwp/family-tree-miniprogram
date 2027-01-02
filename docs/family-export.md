# 家族档案 Excel / PDF 导出

本功能仅导出当前用户有成员资格的家族。测试与验收只使用虚构数据；不包含完整家谱树图片、
批量跨家族导出、云同步、在线编辑、生产部署或真实家族数据外发。

## 小程序路径

- 家谱页「导出」或个人中心「数据导出」→ `pages/family/export`。
- 只显示当前家族；从选择器返回保留页时 `onShow` 重新加载并清除旧结果，生成前再次校验当前家族。
- 选择 Excel 或 PDF。联系方式默认关闭，打开后生成前需再次确认隐私影响。
- 页面展示生成中、已生成、失败与重试；下载失败不会显示成功。
- 「打开文件」调用 `wx.openDocument({ fileType, showMenu: true })`，可尝试右上角保存/转发。
- 「转发文件」调用官方支持的 `wx.shareFileMessage`（基础库 2.16.1+）。不支持或调用失败时
  提供升级微信及文件预览页右上角操作指引，不宣称已保存或已转发。

官方 API 文档：https://developers.weixin.qq.com/miniprogram/dev/api/share/wx.shareFileMessage.html

## API

全部接口要求 `Authorization: Bearer <session>`。不信任 `userId`；家族 ID 只用于成员资格校验。

| 接口 | 行为 |
| --- | --- |
| `POST /api/exports` | `{familyId, format: 'xlsx'\|'pdf', includeContacts?: boolean}` → 202 `{id,status,...}` |
| `GET /api/exports/:taskId` | 仅任务创建者且仍为该家族成员；只返回状态，不返回原始下载令牌 |
| `POST /api/exports/:taskId/download-url` | 任务 ready 后为创建者签发短期随机下载 URL；数据库仅存其哈希 |
| `GET /api/exports/:taskId/download?token=<opaque>` | 再次验证会话、创建者、家族成员资格、令牌摘要、状态、TTL 和固定文件路径 |
| `DELETE /api/exports/:taskId` | 撤销任务、删除临时文件和下载令牌 |

任务 ID 为 UUID，下载令牌为独立随机 32 字节 base64url；数据库仅存 SHA-256 摘要。文件响应
为 `private, no-store`，服务日志不记录 URL 查询串；原始下载 URL 仅保存在页面实例私有字段，
不进入渲染 `data`。撤销或到期后下载失效，都会中断服务端仍在传输的下载流；过期任务在流关闭后
安全删除元数据。撤销服务端文件不能撤回用户已经保存或转发的副本。

## 字段与格式

Excel 包含「成员信息」与「家庭关系」工作表，均标注家族名、UTC 导出时间、字段/隐私/关系说明。
成员信息含稳定成员 ID、姓名、性别、出生/已故日期、籍贯、现居地、辈分、简介；家庭关系通过
稳定 ID 记录父亲、母亲、配偶，以及由父母字段反向推导的子女。联系方式开关只增加手机号与
微信号两列。OpenID、UnionID、用户 ID、会话令牌、头像、创建/修改账号等系统字段不导出。

PDF 包含相同基本字段、联系方式说明与关系说明。采用固定行高测量和显式分页，每页重画家族名、
导出时间、页码与相应表头。中文字体为仓库捆绑的 Noto Sans SC TTF，许可证与来源见
`server/assets/fonts/README.md` 和 `OFL.txt`。

## 临时文件、限制与失败清理

默认值可用环境变量覆盖，见 `server/.env.example`：

- 临时目录 `EXPORT_DIR=./data/exports`，进程尝试设为 0700，文件 0600；禁止公开托管。
- 默认 TTL **900 秒（15 分钟）**，后台每 60 秒清理；下载、轮询和撤销也会立即处理失效文件。
- 默认每用户每分钟 5 次生成请求、同时生成 1 个；单进程总并发 4 个；文件最大 10 MiB。
- 生成异常清理文件并进入 `failed`，客户端可重新创建任务。过期的 `.partial` 与孤儿文件由
  启动和定时清理处理；正常进程关闭不额外保留档案。
- SQLite 中 `export_tasks` 为**追加式建表**（`CREATE TABLE IF NOT EXISTS`），启动自动兼容旧库，
  不修改既有业务表，不执行生产迁移。

限流为单进程内存实现，不是多实例全局限流。多进程部署需使用共享限流存储、独立文件目录并
避免跨进程撤销/清理错误；当前既有部署模型为单进程。

## 自检与可读性证据

```bash
npm test -- --runInBand
npm --prefix server test
npm --prefix server audit --omit=dev
```

后端测试从实际授权下载端点读取二进制，再用 ExcelJS 和 PDF.js 重新解析，断言字段、稳定 ID
关系、中文、多页表头/页脚、所有虚构成员、空家族、缺生日、默认隐私、显式联系方式、跨家族
授权绕过、撤销、过期、成员资格失效、失败清理、重试、频率与并发限制。真实慢速 HTTP 响应
在过期清理后必须中止，不允许继续完整下载。生成的文件只写系统临时目录，测试结束删除。

前端测试只 mock 微信 API 来覆盖页面状态，不是设备验证。模拟器可运行：

```bash
FACTORY_VERIFY_PORT=43872 FACTORY_VERIFY_AUTO_PORT=9422 \
FACTORY_EVIDENCE_DIR=/absolute/outside/commit/evidence \
node .claude/skills/verify-family-tree/scripts/verify-export.cjs --allow-mock-login
```

模拟器登录为显式 mock。真实 `WX_APPSECRET` 登录、真机文件预览、保存和聊天转发必须由独立
验证者在有设备/凭据的环境执行；不可将单元测试、mock 或模拟器调起标为真机 PASS。
