# Factory Chief 标签事件 automation · 已启用（现行）

> 2027-01-01 22:22 主人明确批准采用“标签事件即时导入 + 每小时补漏”。现行事件提示为 `templates/event-automation-prompt.txt`；补漏提示为 `templates/polling-automation-prompt.txt`。配置与验证见 `docs/intake-monitoring.md`。

- 标签事件：`299bf17f-2db5-4dd5-a8d1-fd9ef98754c5`，`github.labeled in=witzwp/family-tree-miniprogram label=factory`，Chief Home Chat 输出。
- 全量补漏：`c90450af-53b3-4982-a865-61d94a9cc7fe`，每小时第 7 分钟，precheck 60 秒。
- 两条均只读、共享队列/去重，不自动派工、实现、合并、writeback 或部署。事件在 prompt 内先跑安全 precheck；调度有原生 precheck。
- Orca 不会以本人的标签操作触发该入口；他人事件和低频补漏互补。不得假设所有标签事件都会即时触发。

以下保留最初候选命令作为配置历史，**不要重复执行**：

完整提示路径：`/Users/wizhang/factory/family-tree-miniprogram/factory/templates/event-automation-prompt.txt`。原 `automation-prompt.txt` 只是历史版本，不再用于新自动化。

前置：Factory Chief 已创建且技能安装完成；Orca GitHub connector 已核实。创建前由主人审核 prompt，事件只用于只读 intake 与分诊，不能自动派工、实现、合并、writeback、部署。

```bash
cd /Users/wizhang/factory/family-tree-miniprogram
orca automations create \
  --bot 'Factory Chief' \
  --name 'Family Tree factory intake v2' \
  --on 'github.labeled in=witzwp/family-tree-miniprogram label=factory' \
  --runs-in chat \
  --results-to chat \
  --prompt '读取 /Users/wizhang/factory/family-tree-miniprogram/factory/templates/event-automation-prompt.txt 并遵守。只做只读 intake 和分诊。' \
  --disabled \
  --json
```

保持 disabled；后续启用须主人单独明确批准，并先完成一次受监督的完整交付。`--results-to thread` 不用于默认事件输出，避免外部写入。现行入口已按主人 22:22 的明确批准单独启用，配置以自动化 ID 和保存结果为准。

## 手动入口

```bash
cd /Users/wizhang/factory/family-tree-miniprogram
bash factory/bin/intake.sh --issue <本仓库纯数字 Issue>
node factory/bin/queue.js list
```

主人批准后，从 v2 主工作区启动独立实现 Worker。Orca 本项目 base ref 已设为 `factory/v2-local-baseline`，仍建议显式传参：

```bash
orca orchestration worker-start \
  --from <协调者自己的 session> --environment local \
  --repo id:d23f711e-dbd8-462e-bdd6-8a904c6ac17b \
  --worktree new-child --base-branch factory/v2-local-baseline \
  --agent claude --spec-file <已填写实现 spec 的绝对路径>
```

独立验证必须使用 Factory Test&Verifier 的另一上下文，不能让实现者自验。Worker 无 commit/push/merge 权限；merge/writeback 各自需要主人在聊天批准。
