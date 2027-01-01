# 角色与职责

最小三角色分离，独立验证无降级。一次性 Orca Worker 足够，不创建常驻 Bot。

| 角色 | 自动可做 | 必须停止/获主人批准 | 禁止 |
|---|---|---|---|
| 协调者（当前主 Orca 聊天） | 只读 Issue、intake、本地分诊卡/状态、汇总报告、填写 spec | 派实现、合并、回写分别需主人在本聊天明确批准；确认 `pr_merged` 或合并事实 | 选择产品 Issue 自行实现；兼任实现或独立验证；自动部署 |
| 实现 Worker | 只在独立 worktree 的验收绑定白名单内改代码、运行自检、回报 | 歧义/配置缺失/范围不足立即停止报 BLOCKED | commit/push/PR/merge、写 Issue/queue、派子 Worker、自判 PASS |
| 独立验证 Worker（另一上下文） | 只读产品修改、执行验收/机器闸门、写本地证据 | 环境缺失/用户路径不可达报 BLOCKED；PASS 后仍等主人合并批准 | 修改实现或测试、放宽验收、写 queue/GitHub、合并 |
| 主人 | 明确选择 Issue、补充验收、批准派工/合并/writeback | 超过 2 次澄清、3 次修复、阻塞、范围变更时人工裁决 | 由任何 Agent 代替作出本轮授权 |

## 交接与失败

- Frame 写清可观察验收、白名单、证据目录；Worker 不读其他工作区的状态。
- `baseline_review` 由协调者映射旧 Issue 到 v2 原生小程序 + Express/SQLite，主人复核验收后重新 intake；不能标为完成或直接派工。
- 验证失败将同一 Issue 回送原实现者；重新独立验证。`verifyAttempts` 最多 3 次，超过转人工，不靠降低标准交付。
- 缺验收最多记录 2 轮澄清，第三轮 `blocked`；本轮不自动发 GitHub 澄清评论，主人在 Issue 补全后重新 intake。
- 合并是协调者职责，但每一步对外/不可逆动作需主人单独批准，不继承上一次授权。
- Correct 记录到 `decisions/decisions.tsv`；同类错误第二次出现优先加结构、状态机或行为测试。
