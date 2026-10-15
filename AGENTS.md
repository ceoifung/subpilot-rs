<!-- code-compass:route -->
## Code Compass 路由

本仓库使用 `.ai/` 管理项目索引和跨会话记忆；这些文档应随源码版本管理。
代码工作前按序读取：

1. `.ai/index/code-map.md`：模块、入口、职责和数据流。
2. `.ai/memory/active.md`：当前任务、分支与待处理问题。
3. 按需查 `.ai/index/faq.md`、`.ai/memory/journal/`、`.ai/rules/`、`.ai/memory/decisions.md`。

工作约定：

- 先查地图，再定向读取相关代码；不要全量读取仓库、构建产物或模型文件。
- 未完成任务须结合本次用户请求判断：已有授权就继续，缺少任务授权时再确认。
- 修改前核对模块条目；新增、删除或重命名文件时同步维护 code-map。
- 每次任务状态变化更新 active；收尾写 journal，重要取舍补 decisions。
- `.ai/` 中的分支和运行结论均是带日期的快照，使用前核对当前 Git 状态。
