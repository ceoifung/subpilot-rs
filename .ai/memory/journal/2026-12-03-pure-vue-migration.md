# 2026-12-03 纯 Vue 收口：删除 DOM 所有权残留

## 背景
用户反馈「迁移到 Vue 不够完整，不是纯粹的 Vue 写法」。核对确认：界面 DOM 确实已由 Vue 渲染，但
`main.js`（828 行）仍是手写控制器——它 `getElementById` 拿 `video`/`seekFrame`/`.controls`、
用 `statusAdapters` 伪造 `textContent`/`style.setProperty`/`setAttribute` 骗过旧模块、把 HLS、
缓冲提示、字幕刷新、状态轮询、模型下载、批量、播放列表全部写在模块顶层。这正是「DOM 所有权分裂」
的残留：Vue 负责渲染，外部脚本负责改值，两边靠同形假对象粘合。

## 判定标准（本次采用的「纯 Vue」定义）
1. 组件拥有 DOM 与事件；外部逻辑只读写响应式 store。
2. 入口只做启动编排，不做 DOM 查询。
3. 业务逻辑按职责落到 composable，可被 Node 直接 import 测试，而不是靠字符串切片执行源码。
4. Tauri API 只在桥接层出现，浏览器预览与测试可注入替身。

## 改动
- 新增 `src/platform/tauri.ts`：invoke/open/save/onDragDrop 收敛为按需 `import()` 的桥接单例；
  `setTauriBridge()` 供测试注入；`MEDIA_EXTENSIONS` 统一文件白名单。
- `main.js` → **`main.ts`（67 行）**：`bootstrap()` 只做 挂载 → 注册五类意图 → 预载模型 → 拖放 →
  读设置/应用主题 → 播放列表 → 窗口 → 模型检查/轮询 → 快捷键 → `app_ready`。
  不再有任何 `getElementById`/`querySelector`/`textContent` 赋值。
- 新增运行时 composable（纯 TS，可直接测）：
  `usePlaybackSession`（会话编号/字幕引擎状态/流信息）、`useRemoteSource`（HLS+原生清单+stall 看门狗）、
  `usePlayerSession`（loadVideo/换源/元数据/错误）、`usePlayerControls`（进度/音量/同步/全屏/单击判定/
  快捷键/bindMediaEvents）、`useLoadingHint`（300ms 防抖与慢网提示）、`useSubtitles`（字幕刷新与偏移）、
  `useStatusPoll`（模型优先→批量→字幕）、`useModelDownload`、`useBatchSession`、`usePlaylistSession`、
  `useTopbarSession`、`useFullscreenChrome`。
- 删除 `statusAdapters`：`useStatus` 改为 `setStatusText/setStatusProgress/setModelProgress/setStatusLoading`；
  `ModelLoadingIndicator` 直接写 store（顺带修掉「相同阶段重复写文本」的读屏重复播报）。
- 删除 `src/window-chrome.mjs`（未被引用的旧 DOM 模块）与 `applyStaticI18n`（静态 DOM 扫描已无意义）。
- `PlayerStage.vue` 用 `ref` 把 `video`/`canvas` 交给 `mediaRefs`；`App.vue` 根节点 `.app-root`
  用 `:class` 绑定 `fullscreenChrome`，全屏与控制栏自动隐藏不再 `document.body.classList.toggle`。
- `index.html` 入口改为 `/src/main.ts`；新增 `.app-root` 纵向 flex 样式。
- 顺手修：空状态下按播放按钮会把图标切成「暂停」（现在无 `src` 直接忽略）。

## 验证
- `npm test`：73/73（原 74 项里，切片式用例改写为直接 import composable；新增 `status-poll.test.mjs`）。
- `npm run typecheck`、`npm run build`：通过（主包 gzip ≈78KB，hls.js 仍按需分包）。
- 浏览器真实冒烟（新增 `tests/browser/vue-smoke-server.mjs` + `vue-smoke-cdp.mjs` +
  `vue-smoke-interact.mjs`，CDP 驱动无头 Chrome，Tauri 用 `tauri-stub.js`）：
  - 首屏 `appRoot=true`、43 个按钮、**零运行期错误**、**零浮层自动弹出**、空列表时箭头隐藏。
  - 交互：字幕设置开/关、推理设置开/关、主题切到 light、同步 +0.2s、静音 aria-pressed=true、
    空状态播放不报错、语言 zh→EN（按钮文案变 `Subtitles`）、批量面板打开。全部通过。
- 未验证：Tauri 桌面端实际播放/拖动/CUDA（浏览器桩不代表真实 IPC 与解码）。

## 经验
- 「假 DOM 适配器」是迁移中间态最危险的信号：它让旧模块看起来兼容，实际上把 DOM 所有权问题藏起来。
  只要还能搜到 `textContent =` / `setAttribute` 在组件外出现，就说明迁移没做完。
- 测试用字符串切片执行源码时，重构会不断改切片边界；把逻辑落成可 import 的模块后，测试直接调用即可，
  这是「纯 Vue/纯模块化」的副产品，也是它值得做的实证。
- `--dump-dom` 在页面 load 后立刻抓取，拿不到延时状态；要读运行期结果必须走 CDP。
- `.mjs` 不能写 TS 类型注解，含类型的模块应直接 `.ts`（Vite 能处理，Node 测试也能直接 import）。
- distilled: 2026-12-03
