# 2026-12-02 前端全量 Vue 化

## 背景
用户反馈前一阶段“改造不彻底”。核对后确认：顶栏和两个设置弹窗确为 Vue，但播放器主体（video/字幕/缓冲/空状态）、控制栏、播放列表、状态栏、批量导出面板、模型下载面板仍写在 `index.html`，由 `main.js` 用 `getElementById` 直接读写 DOM；这正是此前顶栏交互不稳的同类根因（DOM 所有权分裂）。

## 方案
沿用已验证的“意图注册”模式：Vue 组件拥有 DOM 与事件，只发出意图；`main.js` 注册业务实现并更新共享响应式状态。

## 改动
- `index.html`：从 162 行静态 DOM 精简到 `#app` + 首帧主题脚本；保留深色首帧与主题缓存。
- `src/settings/mount.ts`：从“Teleport 到分散 mount 节点”改为把 `src/App.vue` 挂到 `#app`。
- `src/App.vue`：组合 TopBar、PlayerStage、PlaylistPanel、PlaybackControls、StatusBar 与四个浮层；浮层 `hidden`/`display` 由 `useOverlays` 直接绑定。
- 新增 composables：`usePlayerView`（播放/进度/音量/字幕/缓冲/seek 冻结帧）、`usePlaylist`、`useBatch`、`useModels`、`useStatus`。
  - `useStatus.statusAdapters` 提供 `textContent` / `style.setProperty` / `setAttribute` 同形接口，`ModelLoadingIndicator` 无需改写即可写入 `statusState`，由 `StatusBar.vue` 渲染。
- 新增组件：`PlayerStage.vue`、`PlaybackControls.vue`、`PlaylistPanel.vue`、`StatusBar.vue`、`dialogs/BatchPanel.vue`、`dialogs/ModelDownloadPanel.vue`；删除 `SettingsHost.vue`。
- `src/main.js`：约 900 行收敛为编排层；新增 `registerPlayerViewActions` / `registerPlaylistActions` / `registerBatchActions` / `registerModelActions`；Ctrl+O/Space 等快捷键改走 actions；模型/批量面板可见性改用 `isOverlayOpen`。
- i18n：新增 `player.playlistEmpty`（中/英）；`.pl-empty` 加 `white-space: pre-line` 保留两行文案。

## 验证
- `npm test`：53/53 通过。测试原按字符串切片执行 `main.js`，本次同步更新切片边界与桩：player-session（playerView / topbarActions / 视频单击块）、model-overlay（`isOverlayOpen`）、model-loading（`batchState` / `isOverlayOpen`）。
- `npm run build`：成功；主包 gzip 约 73KB，hls.js 仍为按需分包。
- `npm run typecheck`：通过。

## 经验
- 测试用字符串切片执行源码时，函数附近的“区块注释”就是事实上的 API 边界；重构时应同步更新测试切片标记，而不是为测试保留死代码。
- 把“DOM 形适配器”放在 store 层，可以让老第三步模块（ModelLoadingIndicator）平滑接入 Vue 响应式，避免一次性重写全部算法与测试。

## 待办
- 用户需重新 `build:gpu` / `build:cpu` 并完全退出旧 exe 后做 GUI 实测（此前多次出现运行旧版 exe 的误判）。
- Rust 状态文案仍为中文字符串，可改为错误码并在前端 i18n 映射。

## 后续回归修复（同日 16:23）
用户实测 `npm run dev:gpu`：界面正常但按钮/功能几乎全失效。用 headless Edge + Tauri 桩 + 临时 window.error 探针定位到 `Uncaught ReferenceError: attachFullscreenControls is not defined @ main.js:33`——重写 main.js 时漏掉该 import，模块顶层执行中断，所有意图注册与 IPC 轮询未执行。补回 import 后探针无错误，`window.__sp` 存在，点击同步按钮生效。新增 `tests/main-imports.test.mjs` 做静态防回归（关键导入 + 五类意图注册）。Node 55/55、build、typecheck 通过。临时探针已删除，repro-server 还原。
- distilled: 2026-12-02
