# 顶栏语言菜单翻译修复

- date: 2026-12-03
- confirmed: 2026-12-03，用户确认菜单文本正常显示
- intent: 用户截图反馈界面语言菜单显示 `subtitle.uiLocaleSystem` 等原始翻译 key。
- root-cause: `useLocalePicker.ts` 的语言选项引用字幕设置命名空间中的 key；上一轮精简字幕设置时删除了这些 key。
- changes: 将引用改为 `topbar.localeSystem`、`topbar.localeZh`、`topbar.localeEn`，并在中英文语言包添加对应翻译；i18n 测试检查 locale picker 使用的所有 key 均有翻译。
- files: `src/composables/useLocalePicker.ts`, `src/i18n/locales/zh-CN.json`, `src/i18n/locales/en-US.json`, `tests/i18n.test.mjs`
- validation: Node 73/73、typecheck、Vite build通过；浏览器实际打开菜单显示“跟随系统 / 简体中文 / English”。
- distilled: 2026-12-03
