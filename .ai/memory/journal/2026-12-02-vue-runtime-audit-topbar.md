# 2026-12-02 Vue 运行产物取证与顶栏迁移

## 背景

用户反馈“运行用的还是原来的，没有真正切换到 Vue”。需要区分源码、dist 与用户实际运行的 exe，并继续推进迁移。

## 取证

- `tauri.conf.json`: `frontendDist: ../dist`，`beforeBuildCommand: npm run build`。
- `dist/index.html` 与构建 JS 中包含 `subtitleSettingsMount`、`inferenceSettingsMount`、`uiLocaleSelect`、`subpilot:close-overlay`。
- headless Chrome 打开 `vite preview` 后，DOM 中两个设置 mount 节点由 Vue 渲染出完整面板，证明运行时已挂载。
- `src-tauri/target/release/subpilot.exe` 时间戳 11:44，早于前端构建；二进制内嵌旧 CSS 资源名 `index-BEEZI-Tx.css`，当前 dist CSS 为 `index-B2FJoqyx.css`。
- 结论：用户运行的是旧 release exe / 旧安装包，而非当前源码构建。Tauri 生产模式把 dist 内嵌进 exe，源码改动不会自动更新已安装程序。

## 变更

- 新增 `src/components/TopBar.vue`，顶栏改由 Vue 渲染，接入 Vue I18n。
- 新增 `src/composables/useTopbar.ts`，共享媒体标题，避免语言切换把文件名冲掉。
- `src/components/SettingsHost.vue` 增加 TopBar Teleport 到 `#topbarMount`。
- `src/settings/mount.ts` 改名导出 `mountVue()`，返回 `nextTick()` Promise。
- `src/main.js` 将顶栏相关事件（窗口控制、打开视频、URL 输入、推理设备、主题选择器、字幕、更多菜单、导出、批量、播放列表）统一移入 `vueReady.then()`。
- `index.html` 顶栏静态 DOM 替换为 `<div id="topbarMount"></div>`。
- `tests/player-session.test.mjs` 切片终点改为 `$('splashOpen').addEventListener`，并补 `setMediaTitle` 桩。

## 验证

- `node --test tests/*.test.mjs`: 53/53 通过。
- `npm run build`: 成功。
- `npm run typecheck`: 成功。
- headless Chrome DOM：确认 `#topbarMount` 内有 Vue 渲染的完整 `<header class="topbar">`，设置面板仍在各自 mount 节点内。

## 用户下一步

- 开发预览：`npm run dev:gpu` / `npm run dev:cpu`。
- 重新打包：`npm run build:gpu` / `npm run build:cpu`。
- 完全退出旧进程，启动新生成的 `src-tauri/target/release/subpilot.exe` 或新安装包。

## 后续

- 继续迁移播放列表、控制栏与字幕展示。
- Rust 状态文案改结构化错误码，避免按中文文案判断。
- distilled: 2026-12-02
