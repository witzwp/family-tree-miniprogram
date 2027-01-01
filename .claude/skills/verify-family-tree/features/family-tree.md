# 家谱树与视图切换

## Sub-features

家族选择、树/脑图/列表切换、成员节点、空家族状态、统计与时间轴入口。

## How to get to it (user POV)

登录并选择家族后进入底部「家谱」；通过 `.family-bar` 选择/创建家族，使用 `.view-option[data-mode]` 切换视图。

## Driving it with miniprogram-automator

优先使用临时 SQLite 中的家族和成员。`reLaunch('/pages/family/select')` 选择家族，随后 `switchTab('/pages/family/tree')`；逐个点 `.view-option[data-mode=tree|mindmap|list]` 并断言 `hasFamily`、树数据、generationList 和截图。节点进入详情需验证 `pages/member/detail`。

## Gotchas

需要有效 token 与 currentFamilyId；没有种子数据时必须报告前置不足，不得仅检查 WXML 后标 PASS。F6 脑图和 Canvas 与 DOM 列表不同，需单独截图和异常检查。尚未完整实跑。
