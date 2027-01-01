# 家族与统计

## Sub-features

创建/选择家族、成员数量、性别和辈分统计、出生年份、常见姓氏、时间轴。

## How to get to it (user POV)

家谱顶部 `.family-bar` 进入 `pages/family/select`，创建或选择家族；`pages/statistics/index` 和家谱页 `stats` / `timeline` 视图展示汇总。

## Driving it with miniprogram-automator

以临时 DB 的家族为前置，断言 `.summary-value` 与 API 返回相同，逐张保存性别、辈分、年龄和姓氏 Canvas 截图，检查 `.error-state` 不存在。时间轴另行断言实际成员节点和顺序。

## Gotchas

后端统计字段通过不代表图表绘制、家族权限或前端路由通过；真实 UI 尚未全路径验证。生产部署没有配置或验证，L3 不可标完成。
