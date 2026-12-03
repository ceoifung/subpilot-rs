# 项目阶段快照（自进化原始数据）

> 初始化后只追加阶段，不删除已有审计记录。

## Stage 0 — 初始状态审计 (2026-10-14)
- arch: Tauri 桌面播放器 → 本地 HTTP 媒体服务；ffmpeg 音轨 → Whisper 分块识别 → llama.cpp 翻译 → 字幕池/SRT。
- stack: Rust 2021、Tauri v2、Vite/原生 JS；whisper-rs 0.16.0、llama-cpp-2 0.1.159、ureq；CUDA feature 联动两套 native ML。
- size: 小型单应用；当前跟踪的业务 Rust 文件 9 个（包括未接入的 ml_bridge），前端入口/控制/样式 3 个；不计依赖、模型和产物。
- state: npm run build 通过；WSL CUDA 构建通过、窗口和模型已启动；打开视频触发 ggml 断言，GPU 联合推理验证失败。
- debt: 重复 ggml 符号被链接选项放行；翻译 GPU 回退文案与实测不一致；下载弹窗和下载错误/文件校验存在缺陷；旧 CONTEXT 过时。
- branch: main / fd81bdc；Android 和轻量模型优化在 android 分支及保存的 stash，不属于本阶段 main 实现。
- compass: 新增根 AGENTS 路由、11 个模块索引、规则、活跃快照、决策与 journal；本次没有修复上述业务问题。

## Stage 1 — 播放器独立审计与在线路由纠偏 (2026-10-15)
- 用户要求先分析；未修改业务代码、未启动窗口；本地清单/ffprobe读取及事件处理器无头桩完成。
- 已确认主动隐藏黑闪、恢复竞态、拖拽取消缺失、跨会话暂停污染及URL点播不抢占；底层旧帧交替仍待实测。
- 从online-video-export-dialog、m3u8-segmented-live、seek-preemption三条历史记录提炼FAQ，纠正地图“main仍只整轨抽取”的过时描述。
- 后续实现应先修状态与会话，再做同环境MSE最小对照；转存MP4不视为已经批准的实现决策。


## Stage 2 — 播放器状态修复与后台回归 (2026-10-15)
- 新增PlayerController，清理主动黑闪与恢复竞态；前后端按会话隔离，点播按未覆盖窗口seek追赶，ffmpeg退出有Drop回收。
- Node16、engine5、真实本地HLS2通过；Vite/CPU/CUDA构建通过。无GUI和真实媒体渲染验收，直播PTS映射保留边界。
- 将本次分析/修复的seek与无界面验证结论蒸馏FAQ、D-005及规则；地图新增控制器/回归入口并纠正在线调度职责。


## Stage 3 — 根据用户暗闪反馈修正缓冲提示 (2026-10-15)
- 用户区分出同画面暗亮两次，后台事件模拟确认全屏黑遮罩可在单seek中show/hide两轮。
- 改为角落小提示，前端构建通过；FAQ补亮度变化与帧回跳区分，未启动界面/未宣称真实画面验收通过。

## Stage 4 — 跨硬件推理设备选择 (2026-10-15)
- 新增自动/CPU/GPU设置，启动冻结共享模型组合；自动整体预算优先ASR，不再将CPU策略套用所有显卡。
- 后台真实三模式与无GPU回退推理通过，新增预算/迁移/保存失败并发测试；独立复审无P0/P1。
- 地图补设备策略模块，FAQ区分保守预算与硬件能力，D-007记录重启生效以避免旧Arc模型显存重叠。

## Stage 5 — 底栏复用模型加载进度 (2026-10-15)
- 模型缓存发布真实阶段与完成数，底栏启动即显示，全部初始化完成后交还字幕/批量进度；无伪造字节百分比。
- Node30/Rust12、Vite/CPU/CUDA构建与真实后台加载阶段通过，未启动UI；独立审查无P0/P1，辅助阅读器重复播报已修。
- 地图新增model-loading路由，FAQ与D-008明确模型文件齐全、初始化就绪、加载状态短锁的区别。

## Stage 6 — Vue 界面迁移与弹层/浮层布局回归 (2026-12-02)
- 页面逐步迁为 Vue 单一 DOM/交互所有者，TopBar、播放器、列表、控制栏与面板通过共享 composable 状态和 action 接线。
- 修复语言菜单进入顶栏正常流、播放列表箭头作为 flex 子项挤占视频宽度；新增几何布局回归测试。
- Node62、Vite build、typecheck通过；浏览器验证弹窗开合、桌面/窄屏播放器尺寸及箭头贴边行为。
- FAQ 新增 Vue 运行时/旧产物排查、弹层布局和 ggml 符号冲突；D-009 记录 UI DOM 所有权。

## Stage 7 — 纯 Vue 收口（删除 DOM 所有权残留）(2026-12-03)
- `src/main.js`(828行) 改为 `src/main.ts`(67行)：只做挂载 → 注册五类意图 → 起轮询 → 显示窗口，零 DOM 查询。
- 新增 `src/platform/tauri.ts` 桥接层（invoke/dialog/拖放，按需 import，可注入替身）；Tauri 不再出现在业务模块。
- HLS/缓冲提示/字幕刷新/状态轮询/模型下载/批量/播放列表/快捷键全部落成 composable；删除 `statusAdapters` 假 DOM、`window-chrome.mjs`、`applyStaticI18n`。
- 全屏与控制栏自动隐藏改由 `fullscreenChrome` store 驱动，App 根节点 `.app-root` 用 `:class` 绑定。
- 验证：Node 73/73、typecheck、build；CDP 驱动无头 Chrome 冒烟（首屏零错误、零浮层自动弹出、开关弹窗/主题/语言/同步/静音/批量全部通过）。
- 待验收：Tauri 桌面端真实播放与拖动（浏览器桩不覆盖真实 IPC 与解码）。

## Stage 8 — 主题名截断修复与平台层收口 (2026-12-03)
- 皮肤弹层名字被省略号截断：根因 `.topbar button` 后代选择器把弹层按钮字号顶成 12px、左右内边距顶成 10px，可用宽度只剩 38.5px（四字需 48px）。改为 `.topbar > button`，弹层 284→300px、卡片 11→12px，名字完整显示。
- 三个遗留 `.mjs`（player-controller / model-loading / themes）转 `.ts` 并补类型；新增 `src/platform/window.ts` 收口 `@tauri-apps/api/window`，`grep -r "@tauri-apps" src` 现只命中 `src/platform/`。
- 组件外唯一 DOM 写入：`settings/mount.ts` 的启动失败兜底（Vue 未挂载时才执行）。
- 验证：Node 76/76（新增 theme-picker-layout 回归）、typecheck、build；CDP 实测 truncatedCount=0、顶栏按钮尺寸不变、首屏与交互零错误。
- 浏览器脚本抽成 `tests/browser/cdp.mjs`，固定等待改为等元素出现，避免冷启动假失败。

## Stage 9 — 模型下载弹窗重构与模型管理面板 (2026-12-03)
- 用户要求重做缺模型下载弹窗，并在「更多」菜单加入模型管理界面，先展示当前使用的模型，为将来换模型预留结构。
- 后端 `ModelSpec`/`ModelStatus` 增加 `role`（asr/translate）；新增 `get_models_dir` / `open_models_dir` 命令；运行时设备沿用 `get_inference_status`。
- 前端 `ModelEntry` 成为下载面板与管理面板共用数据模型：角色、文件大小、下载进度、错误、运行设备、模型目录统一管理；`ModelActions` 增加 openManager/closeManager/openDir/refresh。
- `ModelDownloadPanel.vue` 改为角色卡 + 状态摘要 + 进度条；`ModelManagerPanel.vue` 展示当前模型、设备、大小、文件路径和模型目录，保留“更换模型即将开放”占位；TopBar「更多」新增入口。
- 修复 `index.html` 首帧内联 `<style>` 触发 Vite 6 构建失败的问题：改为同步脚本注入样式，首帧防闪烁效果不变。
- 验证：Node 81/81、typecheck、build、cargo check、CDP 冒烟零错误；截图人工确认两面板无截断/重叠。桌面端真实打开模型目录仍待用户实测。

## Stage 10 — 补齐界面与运行时文案国际化 (2026-12-03)
- 将播放器控件、主题、状态栏、批量/模型面板及常见后端状态接入中英文 locale；未知底层错误保留原文。
- 增加语言包 key/插值一致性和参数化运行时文案回归测试；修正 emoji 标记识别边界。
- 蒸馏近期 Vue/i18n journal：地图明确 locale JSON 路由；FAQ 与 coding rule 记录 key 双语校验及运行时状态映射约定。
