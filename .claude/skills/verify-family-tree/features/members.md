# 成员管理

## Sub-features

添加成员、性别与出生信息、父母关系、编辑与删除约束、详情关系图。

## How to get to it (user POV)

家谱页右下 `+` 进入 `pages/member/add`；成员列表/详情进入 `pages/member/detail` 与 `pages/member/edit`。

## Driving it with miniprogram-automator

用 `.fab-add`、表单 `.form-input`、`.gender-option[data-gender]`、提交按钮等稳定选择器。对新增成员断言详情姓名和关系，对编辑断言更新后的可见值，对有子女父节点验证删除限制。测试 DB 清理后证据仍保留。

## Gotchas

真实 UI 尚未全路径验证；后端 15 个 API 测试只证明 Supertest 场景，不等于小程序表单、权限或微信登录可用。不触碰真实家族数据。
