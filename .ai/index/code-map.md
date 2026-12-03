# Code Map（路由总表）

> 基线：2026-10-14，main / fd81bdc。按模块定位后用 rg 查符号；每模块不超过 8 行。
> 索引只覆盖当前分支；不要将残留构建目录或 Android 分支文件误认成 main 的实现。

## module: 播放器界面与前端控制（Vue 全量渲染）
- entry: `index.html`、`src/main.ts`、`src/App.vue`、`src/components/*.vue`、`src/components/dialogs/*.vue`、`src/style.css`、`src/settings/mount.ts`
- responsibility: 界面 100% 由 Vue 组件渲染与持有 DOM；main.ts 只有 67 行启动编排（挂载 → 注册意图 → 起轮询 → 显示窗口），不含任何 DOM 查询。
- data: HTML video（由 PlayerStage 暴露 `mediaRefs.video`）、`mediaRefs.seekFrame`、共享 store 状态、Tauri invoke 参数。
- depends: 后端命令、媒体服务器、字幕引擎、Vue 组件、composables、`src/platform/tauri.ts`。
- notes: index.html 仅保留首帧主题脚本与 `#app`；mount.ts 把 App.vue 挂到 `#app` 并提供 `reportBootFailure` 兜底。App 组合 TopBar/PlayerStage/PlaybackControls/PlaylistToggle/PlaylistPanel/StatusBar 与五个浮层，根节点 `.app-root` 用 `:class` 绑定 `fullscreenChrome`（全屏与自动隐藏不再改 document.body）。弹窗共用 `DialogShell.vue`；播放列表入口只有 App 的 stage-row 一处（`togglePlaylistPanel()` 是唯一翻转点）。
- contract: 组件只发意图；main.ts 调用 installTopbarActions / installPlayerViewActions / installPlaylistActions / installBatchActions / installModelActions 注册实现。App.onMounted 通过 `bindMediaEvents(video, shell, controls)` 把媒体事件接到播放会话。

## module: 平台桥接（唯一接触 Tauri 的位置）
- entry: `src/platform/tauri.ts`、`src/platform/window.ts`
- responsibility: 收敛 invoke / dialog open+save / 原生拖放；按需 `import()` Tauri 包，浏览器预览与 Node 测试自动降级为空实现。
- data: `TauriBridge`（invoke/open/save/onDragDrop）、`MEDIA_EXTENSIONS` 文件类型白名单。
- depends: `@tauri-apps/api/core`、`plugin-dialog`、`api/webview`（均动态导入）。
- notes: 用 `setTauriBridge(stub)` / `setNativeWindowForTest()` 注入测试替身；此前 main.js 顶层静态 import 导致测试必须伪造整包模块，现已消除。`platform/window.ts` 收口 `@tauri-apps/api/window`（isMaximized/minimize/toggleMaximize/close/startDragging），浏览器降级为 null。**Tauri 包只允许在这两个文件出现。**

## module: 共享 UI 状态与运行时（composables）
- entry: `src/composables/usePlayerView.ts`、`usePlaybackSession.ts`、`useSubtitles.ts`、`useRemoteSource.ts`、`usePlayerSession.ts`、`usePlayerControls.ts`、`useLoadingHint.ts`、`useStatus.ts`、`useStatusPoll.ts`、`useBatch.ts`+`useBatchSession.ts`、`useModels.ts`+`useModelDownload.ts`、`usePlaylist.ts`+`usePlaylistSession.ts`、`useSettings.ts`、`useFullscreenChrome.ts`、`useWindowChrome.ts`、`src/i18n/index.ts`、`src/i18n/locales/*.json`
- responsibility: 展示状态（playerView/statusState/batchState/modelsState/playlistState）与运行时逻辑（换源、HLS、缓冲提示、字幕刷新、状态轮询、模型下载、批量、导出、快捷键）分层；纯 TS，可直接被 Node 测试导入。
- data: playerView、playbackSession（会话编号/字幕引擎状态/流信息）、statusState、settings/ui_locale/theme。
- depends: Vue 3 / Vue I18n / TypeScript；`platform/tauri`、`platform/window`；`player-controller.ts`、`model-loading.ts`、`themes.ts`。
- notes: 状态栏写入走 `setStatusText/setStatusProgress/setModelProgress`，`ModelLoadingIndicator` 直接写 store（旧 `statusAdapters` DOM 假对象已删除）。会话隔离靠 `playbackSession.sessionId`，旧会话的异步结果一律丢弃。`useStatusPoll` 的模型优先/批量交还/字幕进度顺序与原先一致。

## module: 应用入口与命令层
- entry: `src-tauri/src/main.rs`（`main`、`invoke_handler`、`AppState`）
- responsibility: 注册 Tauri 命令、组织共享状态、连接播放器与后台模块。
- data: 播放器请求、EngineStatus、模型/下载状态、批量任务、播放列表。
- depends: subtitle、models、media_server、paths；Tauri v2 与 dialog 插件。
- notes: main 是Rust入口；player_session隔离播放IPC；settings含inference_mode（缺字段默认hybrid）、theme（缺字段dark）与ui_locale（缺字段system），启动先读设置再建模型缓存，get_inference_status返回本次配置；main窗口visible:false，前端首帧后app_ready显示主窗口，setup内5秒兜底强制显示。

## module: 字幕调度、缓存与共享模型
- entry: `src-tauri/src/subtitle.rs`（`SubtitleEngine`、`SubtitleStore`、`ModelCache`）
- responsibility: 分块识别、位置优先翻译、seek 重启、清洗、重试和模型复用。
- data: BTreeMap 字幕池、uid、识别水位、线程/Arc/Mutex、双语 SRT。
- depends: audio、whisper_engine、translate、paths。
- notes: ModelCache统一锁串行加载、ASR优先与一次预算；独立status短锁发布加载阶段，不阻塞状态查询；URL点播seek回填，直播精确媒体时间映射待做。

## module: 语音识别
- entry: `src-tauri/src/whisper_engine.rs`（`WhisperEngine::new`、`transcribe_clip`）
- responsibility: 定位/加载 Whisper 模型，调用 whisper-rs，输出带时间戳的原文。
- data: 16kHz mono f32、语言参数、WhisperSegment；GGML 模型文件。
- depends: paths；whisper-rs 0.16 / whisper-rs-sys 0.15。
- notes: with_device显式use_gpu；GPU试建state，失败CPU重试；raw-api查询隔离fork的wsp_设备注册表，避免无GPU静默CPU却误报GPU；每片段新建State。

## module: 字幕翻译与 GPU 策略
- entry: `src-tauri/src/translate.rs`（`TranslateEngine::new`、`translate_batch`、`generate`）
- responsibility: 加载 GGUF、组装 ChatML、推理并解析带 id 的 JSON 译文。
- data: 原文批次、前文译文、目标语言、token、LLM context 和 TranslationResult。
- depends: paths；llama-cpp-2 / llama-cpp-sys-2 0.1.159。
- notes: 应用由设备计划调用with_device；CPU为0层+空设备+关闭KQV/算子卸载；GPU全层单卡并试建context，初始化失败CPU重试。旧环境变量仅供独立诊断例。

## module: 推理设备策略与状态
- entry: `src-tauri/src/inference.rs`；`components/dialogs/InferenceSettings.vue`、`composables/useSettings.ts`。
- responsibility: 默认GPU识别/CPU翻译Hybrid及自动/CPU/GPU模式，整体显存预算、限时探测、设备配置与回退状态。
- data: inference_mode、DevicePlan、InferenceStatus.loading（阶段/完成模型数/错误）、nvidia-smi可用显存。
- depends: ModelCache、Whisper/翻译构造、settings.json；CUDA/单侧feature能力。
- notes: 默认hybrid固定CPU翻译、GPU识别失败回退CPU；auto才做整体显存预算；设置重启生效，避免新旧Arc模型重叠；显存预算是估算，不保证后续外部负载不变化。

## module: third_party ggml 符号隔离层
- entry: `third_party/whisper-rs-sys/build.rs`（SubPilot 补丁两段）、`third_party/whisper-rs/src/whisper_params.rs`、`src-tauri/Cargo.toml` 的 `[patch.crates-io]`。
- responsibility: whisper 侧 ggml 全量 wsp_ 前缀, 与 llama-cpp-2 的 ggml 隔离; whisper-rs 上游 abort 回调装箱 bug 修复。
- data: `wsp_symols.h`(3483 符号 -include 改名, 含 .cu/.cuh)、`wsp_redefine.txt`(objcopy 按 DWARF 定义位置分类改名)。
- depends: binutils nm/objcopy; 调试构建需 -g/-lineinfo 供定位分类。
- notes: 改名集=定义在 whisper.cpp 树内的符号; std/CUB 头库弱实例保留共享语义; 严禁恢复 --allow-multiple-definition。
- notes: 回归验证: `cargo run --features cuda --example joint_gpu_smoke -- /tmp/smoke.16k.wav`(另有 whisper_only/llama_only/seek_preempt_check)。

## module: 音轨抽取与文件路径
- entry: `src-tauri/src/audio.rs`、`src-tauri/src/paths.rs`
- responsibility: ffmpeg 抽取 WAV、读取 PCM16 为 f32；查找模型/ffmpeg/数据与 SRT 路径。
- data: 视频路径、临时 `.16k.wav`、`<stem>.xs.srt`、`SUBPILOT_MODELS_DIR`。
- depends: 本地文件系统、ffmpeg 子进程。
- notes: 本地整轨抽取；URL点播最多180秒未覆盖窗口，按30秒WAV消费；独立抽取目录+Drop回收进程/文件，直播积压有128MB上限。

## module: 本地媒体 HTTP 服务
- entry: `src-tauri/src/media_server.rs`（`MediaServer`、`handle_conn`）
- responsibility: 提供视频读取 URL，支持 Range / seek，绕过 WebKit 本地跨源播放限制。
- data: 127.0.0.1 随机端口、令牌、URL 路径编码、HTTP Range 和媒体字节。
- depends: std::net / std::fs；main 的 `get_media_url` 命令。

## module: 模型清单与下载引导
- entry: `src-tauri/src/models.rs`；`composables/useModelDownload.ts` + `dialogs/ModelDownloadPanel.vue`；`main.rs` 的模型命令。
- responsibility: 检测缺失模型、镜像下载、断点续传、取消、进度和完成后预载。
- data: MANIFEST、GGML/GGUF、`.part`、ModelStatus、DownloadState。
- depends: paths、ureq、ModelCache 预载回调。
- notes: 2026-11-30起启动只查一次文件存在，缺失才弹；“稍后再说”后不轮询重弹，仅引擎报“找不到”时再弹。下载错误丢失、仅检查存在未修复。

## module: 批量导出与播放列表
- entry: `src-tauri/src/main.rs`（`run_batch`、`batch_export`、`playlist_*`）；`composables/useBatchSession.ts`、`usePlaylistSession.ts`。
- responsibility: 依次生成各文件字幕并导出；持久化播放历史及列表增删。
- data: BatchState / BatchFileSpec / BatchInfo、每文件语言/目标、SRT、`playlist.json`。
- depends: SubtitleEngine、共享 ModelCache、paths / data_dir。

## module: 构建、权限与发布
- entry: `package.json`、`scripts/desktop.mjs`、`src-tauri/Cargo.toml`、`src-tauri/.cargo/config.toml`、`src-tauri/tauri.conf.json`。
- responsibility: Vite/Tauri 构建、CUDA feature、桌面权限/资源/打包与发布触发。
- data: `vite.config.js`、`src-tauri/build.rs`、`src-tauri/capabilities/default.json`、`run-dev.sh`、`build-wsl.sh`。
- depends: Rust/CMake/native ML、Node、平台工具链；`.github/workflows/release.yml` 打 tag 自包含构建发布，旧 build-trigger.yml 已改名 .disabled。
- notes: Vite/Tauri dev端口统一17430（避开WSL镜像网络的Windows保留范围）；严格链接无 --allow-multiple-definition，cuda-whisper/cuda-llama供二分诊断；Windows dev/release均GUI子系统，无边框与原生深色首帧由tauri.conf配置。

## module: 应用内更新（Tauri updater）
- entry: `src/composables/useUpdater.ts`、`src/components/dialogs/UpdateDialog.vue`、`src-tauri/src/main.rs`（restart_app/get_build_variant）、`src-tauri/updater.cpu.json`、`src-tauri/updater.gpu.json`、`src-tauri/release.conf.json`。
- responsibility: 后台静默检查、更多菜单手动检查、版本说明/进度弹窗、用户确认后安装重启；批量/模型任务忙时延后安装。
- data: updaterState（phase/version/notes/downloaded/total/percent/busy/error）、UpdateHandle、buildVariant。
- depends: `@tauri-apps/plugin-updater`（动态 import）、`@tauri-apps/plugin-process`、useBatch/useModels 忙状态、platform/tauri。
- notes: updater 插件无 init()，Rust 用 `Builder::new().build()`；权限 `process:allow-restart`；check() 返回 null 表示无更新，body 是版本说明；CPU/GPU 用 --config 注入各自 endpoint（latest-cpu.json / latest-gpu.json），签名公钥在 tauri.conf.json，私钥仅 GitHub Secret。详见 journal/2026-12-03-tauri-updater-release.md。

## module: 构建、签名与发布工作流
- entry: `.github/workflows/release.yml`、`scripts/desktop.mjs`、`scripts/generate-update-manifest.mjs`、`.github/workflows/build-trigger.yml.disabled`。
- responsibility: 打 tag 触发四路（win/linux × cpu/gpu）构建并签名，单一 publish 任务汇总上传安装包 + 更新包 + 两份清单。
- data: release-assets/（规范名 subpilot-<variant>-<platform>.<ext>[.sig]）、manifests/latest-cpu.json、latest-gpu.json。
- depends: TAURI_SIGNING_PRIVATE_KEY(_PASSWORD) Secret、createUpdaterArtifacts（release.conf.json，仅 SUBPILOT_RELEASE_BUILD=1）。
- notes: 旧 build-trigger.yml 改 .disabled 避免双触发；Windows NSIS 安装包 + nsis.zip 更新包，Linux .deb + AppImage；签名内容内联进清单，不是路径。CI 首次实跑需核对产物文件名与 RUST_TOOLCHAIN=1.94。

## module: 产品介绍静态站（doc/ + GitHub Pages）
- entry: `doc/index.template.html`、`doc/index.html`、`scripts/generate-landing-page.mjs`、`.github/workflows/release.yml` 的 `pages` job。
- responsibility: tag 发布成功后按版本生成单页产品介绍（中英切换、特性、下载矩阵、非商用声明），上传并部署 GitHub Pages。
- data: 版本号 / 日期 / tag / repo 与 6 个 Release 资产 URL；`doc/index.html` 是生成物，模板保留占位符。
- depends: actions/configure-pages@v5、upload-pages-artifact@v3、deploy-pages@v4；仓库需启用 Pages（当前 private 计划不支持，公开后开启）。
- notes: 占位符未替换完会直接报错；`npm run generate:landing-page` 可本地重生成；下载链接指向本次 tag 资产，不依赖 `/releases/latest` 缓存。

## module: 历史资料与分支边界
- entry: `README.md`、`README.en.md`、`src-tauri/src/ml_bridge.rs`、`.ai/memory/active.md`。
- responsibility: 双语 README 提供项目说明；Python stdio 桥仅作历史参考。
- data: 历史设计、旧任务列表、android 分支及 stash 的位置。
- notes: main 未声明 `mod ml_bridge`；旧 `CONTEXT.md` / `CODEX-HANDOFF.md` 已删除，历史结论以 `.ai/memory/journal/` 为准；Android 工程不在 main 跟踪清单中。

## module: 播放器无界面回归
- entry: `tests/*.test.mjs`、`src-tauri/tests/media_pipeline.rs`、subtitle.rs/inference.rs/main.rs单元、`tests/browser/`、`src-tauri/examples/inference_device_check.rs`、`src-tauri/examples/playback_regression.rs`。
- responsibility: seek/帧事件、换源IPC乱序、HLS分类、引擎覆盖窗口/进程；browser复现页复用真实前端作人工浏览器验证。
- data: Node媒体/DOM/IPC桩；127.0.0.1:8765/sintel/index.m3u8；临时WAV和独立目录。
- depends: Node内置test、Rust单元测试、ffmpeg；不启动Tauri窗口。
- notes: Node `node --test tests/*.test.mjs`；双模型后台 `cargo run --features cuda --example inference_device_check -- hybrid|auto|cpu|gpu --infer`（每次一个模式）；playback_regression接收本地视频路径，以实际CPU模型验证取消后恢复、完整中文识别及英文翻译；browser复现页仅测试路由空桩，网络音轨单独显式运行。
