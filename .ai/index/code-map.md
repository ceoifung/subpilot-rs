# Code Map（路由总表）

> 基线：2026-10-14，main / fd81bdc。按模块定位后用 rg 查符号；每模块不超过 8 行。
> 索引只覆盖当前分支；不要将残留构建目录或 Android 分支文件误认成 main 的实现。

## module: 播放器界面与前端控制
- entry: `index.html`、`src/main.js`、`src/player-controller.mjs`、`src/window-chrome.mjs`、`src/model-loading.mjs`、`src/themes.mjs`、`src/fullscreen-controls.mjs`、`src/style.css`
- responsibility: 文件打开/拖放、播放控制、双语字幕、同步偏移、多皮肤主题和各面板交互。
- data: HTML video、播放时间、字幕条目、Tauri invoke 参数和状态轮询。
- depends: 后端命令、媒体服务器、字幕引擎。
- notes: UI默认深夜墨黑皮肤，顶栏themePicker弹出8套深/浅播放器皮肤（themes.mjs定义，:root[data-theme=*]全变量驱动，settings.theme持久化，localStorage仅首帧缓存，播放画面恒黑）；黑色视频区为主、无边框菜单栏窗口控制（window-chrome）、字幕设置次级弹窗、播放列表嵌入stage-row视频右侧（不覆盖顶栏/进度条）、单击画面暂停（延迟220ms避让双击全屏）、底部播放进度与原生窗口全屏，空状态“闻弦歌·知雅意”；PlayerController管seek/媒体帧；main.js管会话/HLS/IPC，hls.js按需import(主包约54KB)；ModelLoadingIndicator复用底栏优先显示加载阶段，ready后交还处理进度；缓冲为角落提示；四个浮层由setOverlay统一开关并带hidden启动守卫。

## module: 应用入口与命令层
- entry: `src-tauri/src/main.rs`（`main`、`invoke_handler`、`AppState`）
- responsibility: 注册 Tauri 命令、组织共享状态、连接播放器与后台模块。
- data: 播放器请求、EngineStatus、模型/下载状态、批量任务、播放列表。
- depends: subtitle、models、media_server、paths；Tauri v2 与 dialog 插件。
- notes: main 是Rust入口；player_session隔离播放IPC；settings含inference_mode（缺字段默认hybrid）与theme（缺字段dark），启动先读设置再建模型缓存，get_inference_status返回本次配置；main窗口visible:false，splash占位窗口(public/splash.html)先显示，前端首帧后app_ready切主窗口，setup内8秒兜底强制显示。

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
- entry: `src-tauri/src/inference.rs`；`index.html`的inferenceOverlay、`src/main.js`设置段。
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
- entry: `src-tauri/src/models.rs`；`src/main.js` 的模型面板；`main.rs` 的模型命令。
- responsibility: 检测缺失模型、镜像下载、断点续传、取消、进度和完成后预载。
- data: MANIFEST、GGML/GGUF、`.part`、ModelStatus、DownloadState。
- depends: paths、ureq、ModelCache 预载回调。
- notes: 2026-11-30起启动只查一次文件存在，缺失才弹；“稍后再说”后不轮询重弹，仅引擎报“找不到”时再弹。下载错误丢失、仅检查存在未修复。

## module: 批量导出与播放列表
- entry: `src-tauri/src/main.rs`（`run_batch`、`batch_export`、`playlist_*`）；`src/main.js`。
- responsibility: 依次生成各文件字幕并导出；持久化播放历史及列表增删。
- data: BatchState / BatchFileSpec / BatchInfo、每文件语言/目标、SRT、`playlist.json`。
- depends: SubtitleEngine、共享 ModelCache、paths / data_dir。

## module: 构建、权限与发布
- entry: `package.json`、`scripts/desktop.mjs`、`src-tauri/Cargo.toml`、`src-tauri/.cargo/config.toml`、`src-tauri/tauri.conf.json`。
- responsibility: Vite/Tauri 构建、CUDA feature、桌面权限/资源/打包与发布触发。
- data: `vite.config.js`、`src-tauri/build.rs`、`src-tauri/capabilities/default.json`、`run-dev.sh`、`build-wsl.sh`。
- depends: Rust/CMake/native ML、Node、平台工具链；`.github/workflows/build-trigger.yml` 触发公开仓库构建。
- notes: Vite/Tauri dev端口统一17430（避开WSL镜像网络的Windows保留范围）；严格链接无 --allow-multiple-definition，cuda-whisper/cuda-llama供二分诊断；Windows dev/release均GUI子系统，无边框与原生深色首帧由tauri.conf配置。

## module: 历史资料与分支边界
- entry: `README.md`、`CONTEXT.md`、`src-tauri/src/ml_bridge.rs`、`.ai/memory/active.md`。
- responsibility: README 提供项目说明；旧 CONTEXT 和 Python stdio 桥仅作历史参考。
- data: 历史设计、旧任务列表、android 分支及 stash 的位置。
- notes: main 未声明 `mod ml_bridge`；CONTEXT 中“界面未编译/批量未实现”等结论已过时；Android 工程不在 main 跟踪清单中。

## module: 播放器无界面回归
- entry: `tests/*.test.mjs`、`src-tauri/tests/media_pipeline.rs`、subtitle.rs/inference.rs/main.rs单元、`tests/browser/`、`src-tauri/examples/inference_device_check.rs`、`src-tauri/examples/playback_regression.rs`。
- responsibility: seek/帧事件、换源IPC乱序、HLS分类、引擎覆盖窗口/进程；browser复现页复用真实前端作人工浏览器验证。
- data: Node媒体/DOM/IPC桩；127.0.0.1:8765/sintel/index.m3u8；临时WAV和独立目录。
- depends: Node内置test、Rust单元测试、ffmpeg；不启动Tauri窗口。
- notes: Node `node --test tests/*.test.mjs`；双模型后台 `cargo run --features cuda --example inference_device_check -- hybrid|auto|cpu|gpu --infer`（每次一个模式）；playback_regression接收本地视频路径，以实际CPU模型验证取消后恢复、完整中文识别及英文翻译；browser复现页仅测试路由空桩，网络音轨单独显式运行。
