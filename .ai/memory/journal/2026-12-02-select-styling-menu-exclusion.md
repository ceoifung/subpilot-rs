# 下拉框样式与顶栏菜单互斥

- date: 2026-12-02
- confirmed: 2026-12-02，用户确认视觉与交互效果符合预期
- intent: 用户要求下拉框选中时不要突兀的外边框色，并优化下拉选项；另指出“更多”菜单在点击其他按钮后没有收起，未与语言/皮肤互斥。
- files:
  - `src/style.css`: select 聚焦外观改为低对比主题边框；option 使用主题背景、文字、选中与悬停状态；收紧批量列表 mini select。
  - `src/components/TopBar.vue`: 更多菜单与语言/皮肤互斥，点击外部/顶栏其他区域和 Escape 时关闭。
  - `tests/theme.test.mjs`, `tests/i18n.test.mjs`: 样式与菜单互斥回归覆盖。
- data: 原生 select 的 focus/option CSS 与 TopBar `details.tools-menu` 开关状态。
- pitfalls: 通用 `:focus-visible` 高于浏览器默认样式，select 要显式覆盖；`details` 原生菜单不会因任意文档点击自动关闭，需要文档级处理并保留菜单内交互。
- distilled: 2026-12-03
