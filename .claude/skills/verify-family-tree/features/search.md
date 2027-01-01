# 搜索与成员详情

## Sub-features

姓名搜索、精确/模糊、辈分与性别筛选、最近搜索、无结果状态、结果进入详情。

## How to get to it (user POV)

底部「搜索」或家谱页搜索按钮进入 `pages/search/index`，在 `.search-input` 输入并点 `.search-btn`，再点 `.result-item`。

## Driving it with miniprogram-automator

以临时成员「张太公」「张父」为种子，分别输入姓名与局部字词；断言 `.result-item`、`.empty-state`、筛选值和详情路由，截图同时保留结果 data 与后端请求日志。

## Gotchas

搜索页建议与结果是两个不同状态，不能只断言关键词输入。真实 UI 未全路径验证；无种子数据时报 BLOCKED。
