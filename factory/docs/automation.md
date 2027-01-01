# 给协调者的 automation 更新建议（未执行）

本任务只提供命令，不创建 automation。完整提示路径：

`/Users/wizhang/orca/workspaces/family-tree-miniprogram/family-tree-v2-local-baseline/factory/templates/automation-prompt.txt`

**协调者必须更新既有/拟建 automation 的 prompt 为这个新路径**；旧 `/family-tree-issue-factory` 的提示仍是旧 main 验证。叠加层仅在本地 v2 分支，普通 main worktree 不存在这些文件。

```bash
cd /Users/wizhang/orca/workspaces/family-tree-miniprogram/family-tree-v2-local-baseline
orca automations create \
  --bot DevOps \
  --name 'Family Tree factory Issue intake v2' \
  --on 'github.labeled in=witzwp/family-tree-miniprogram label=factory' \
  --runs-in chat \
  --results-to chat \
  --prompt "$(cat factory/templates/automation-prompt.txt)" \
  --json
```

在 DevOps 目标聊天创建并只回本聊天；禁止默认 `--results-to thread`。事件只触发只读 intake 与分诊，不能自动派工、实现、合并、writeback、部署。`baseline_review` 需要主人完成基线映射复核后才能进入实现审批。

## 手动入口

```bash
cd /Users/wizhang/orca/workspaces/family-tree-miniprogram/family-tree-v2-local-baseline
bash factory/bin/intake.sh --issue <本仓库纯数字 Issue>
node factory/bin/queue.js list
```

主人批准后，从 v2 基线工作区启动独立实现 Worker：

```bash
orca orchestration worker-start \
  --from <协调者自己的 session> --environment local \
  --worktree new-child --base-branch witzwp/v2-local-baseline \
  --agent <已安装实现 agent> --spec-file <已填写实现 spec 的绝对路径>
```

独立验证必须使用另一个上下文，不能让实现者自验。Worker 无 commit/push/merge 权限；merge/writeback 各自需要主人在聊天批准。
