# 播放器进度条与字幕设置体验

- date: 2026-12-03
- confirmed: 2026-12-03，用户确认公共弹窗壳与字幕设置的间距/底栏布局合适
- intent: 修复播放进度条悬停导致画面尺寸跳动和轨道对比不足；增加逐视频语言询问、字幕外观持久化；统一弹窗结构和底部按钮位置。
- changes:
  - 固定 seek range 的布局高度，hover 只变更滑块视觉；为已播放/未播放轨道分别提供清晰视觉对比。
  - 在统一 `loadVideo` 流程中、切换当前视频前询问语言；取消时保留当前视频，确认后使用并保存语言选择。
  - 字幕设置支持字号、原文/译文颜色、背景不透明度预览和持久化；双语选项改为清楚说明“同时显示原文和译文（关闭后仅显示译文）”。
  - 新增 `DialogShell.vue`，所有功能弹窗共用标题、可滚动内容区和固定底部操作栏；内容滚动条隐藏但保留滚轮滚动。
- files:
  - `src/components/dialogs/DialogShell.vue` and `SubtitleSettings.vue`, `SubtitleLanguagePrompt.vue`, `InferenceSettings.vue`, `BatchPanel.vue`, `ModelDownloadPanel.vue`
  - `src/components/PlayerStage.vue`, `src/composables/useSettings.ts`, `useOverlays.ts`, `useSubtitleLanguagePrompt.ts`, `src/main.js`, `src/style.css`, `src-tauri/src/main.rs`
  - `src/i18n/locales/zh-CN.json`, `en-US.json`
  - `tests/dialog-shell.test.mjs`, `subtitle-language-prompt.test.mjs`, and updates to settings/player session/import tests
- validation: Node 72/72, TypeScript typecheck, Vite build, Rust settings tests 2/2; browser geometry confirmed footer visible at 720px, 480px, and 360px viewport heights. At 360px, content area scrolls with wheel input while scrollbar is hidden. Browser preview lacks Tauri runtime; desktop IPC/playback not exercised.
- impact: Subtitle appearance settings are persisted in existing settings.json; old settings get serde defaults. `ask_language` remains false by default.
- distilled: 2026-12-03
