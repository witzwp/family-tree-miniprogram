#!/usr/bin/env bash
# 只读配置入口；source 本文件不执行安装、不连接 GitHub、不启动实现。
export FACTORY_REPO='witzwp/family-tree-miniprogram'
export FACTORY_BASE_BRANCH='factory/v2-local-baseline'
export FACTORY_PRODUCT_BASELINE='97eb70eafe57daf7bbbdd5cd42b0616e01b67496'
export FACTORY_BASELINE_WORKTREE='/Users/wizhang/factory/family-tree-miniprogram'
export FACTORY_WORKER_BASE_REF='factory/v2-local-baseline'
# 用户指定 ~/factory/ 为主工作区；原 witzwp/v2-local-baseline 仅作来源，不修改。
# 后续 Orca new-child 必须显式传 --base-branch factory/v2-local-baseline；
# Orca 默认从项目 main 创建，不能假定它自动继承本地分支。
