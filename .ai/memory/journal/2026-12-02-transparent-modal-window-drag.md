# 弹窗透明遮罩与窗口拖动

- date: 2026-12-02
- confirmed: 2026-12-02，用户确认弹窗时播放器清晰可见且窗口可以拖动
- intent: 用户希望居中弹窗后面的播放器仍可见，并恢复窗口拖动。
- files:
  - `src/style.css`: 弹窗外层遮罩透明，保留面板卡片底色。
  - `src/components/TopBar.vue`: 顶栏非交互区域转发原生拖动；排除按钮、输入框和菜单项。
  - `src/composables/useWindowChrome.ts`: 暴露原生 `startDragging()`。
  - `tests/window-chrome.test.mjs`: 验证拖动区域契约与透明遮罩/卡片底色。
- data: 顶栏鼠标按下交互与 Tauri 窗口 API、弹窗 overlay 样式。
- pitfalls: Tauri decorations=false 无系统标题栏，不能依赖系统拖动；透明的是遮罩，卡片仍需不透明以保证文本可读。
- distilled: 2026-12-02
