# 2026-12-02 顶栏交互全面 Vue 化

## 背景

上一阶段虽把顶栏 DOM 改成 Vue 渲染，但事件仍由 `main.js` 在 `vueReady.then` 里用 `addEventListener` 外挂，主题弹层还由 `attachThemePicker` 直接写 DOM。用户反馈“更多、皮肤什么的点击没有反应”，说明 DOM 所有权分裂不可接受。

## 变更

- `src/composables/useOverlays.ts`：浮层状态 reactive 化，挂载层 watch 同步 hidden/display。
- `src/composables/useTopbarActions.ts`：顶栏只发意图，`main.js` 用 `registerTopbarActions()` 注册业务实现，避免循环依赖。
- `src/composables/useTheme.ts`：主题弹层开关、主题卡片、持久化完全走 Vue 状态；保留 `themes.mjs` 的 THEMES 清单供组件读取。
- `src/composables/useWindowChrome.ts`：原生窗口调用封装，普通浏览器预览安全降级。
- `src/components/TopBar.vue` 重写：所有按钮用 `@click`，URL 输入用 `@keydown.Enter`，主题卡片 `v-for`，更多菜单在组件内关闭。
- `src/main.js`：移除 `attachThemePicker`、`attachWindowChrome` 以及所有顶栏外部事件绑定，只保留播放器业务实现注册。
- 设置面板关闭按钮也改为调用 `setOverlay()`，不再用自定义 DOM 事件。

## 验证

- headless Chrome + `tests/browser/tauri-stub.js`：
  - 点击皮肤按钮：`theme-popover-open=true`。
  - 点击 forest 主题卡：`data-theme=forest`。
  - 点击更多菜单：`tools-open=true`。
- `node --test tests/*.test.mjs`: 53/53 通过。
- `npm run build`、`npm run typecheck`: 通过。
- 临时验证页面已清理。

## 取舍

- 播放器核心仍在 `main.js`，通过回调注册表与 Vue 解耦，避免一次性重写播放器引入回归。
- 主题卡片名称暂用既有中文清单，后续可补 i18n key。
- 旧 `themes.mjs` / `window-chrome.mjs` 模块保留是为了既有单测与兼容，不再参与顶栏实际事件绑定。

## 后续

- 播放列表、控制栏、状态栏继续迁 Vue。
- Rust 状态文案改结构化错误码，消除前端按中文文案判断。
- 用户必须重新 `npm run build:gpu` / `build:cpu` 并启动新 exe 才能看到改动。
- distilled: 2026-12-02
