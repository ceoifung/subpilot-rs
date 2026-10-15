# Code Map（路由总表）

> 基线：2026-10-14，main / fd81bdc。按模块定位后用 rg 查符号；每模块不超过 8 行。
> 索引只覆盖当前分支；不要将残留构建目录或 Android 分支文件误认成 main 的实现。

## module: 播放器界面与前端控制
- entry: `index.html`、`src/main.js`、`src/style.css`
- responsibility: 文件打开/拖放、播放控制、双语字幕、同步偏移和各面板交互。
- data: HTML video、播放时间、字幕条目、Tauri invoke 参数和状态轮询。
- depends: 后端命令、媒体服务器、字幕引擎。
- notes: `loadVideo` 获取 HTTP 播放 URL；模型弹窗逻辑是 `checkModels` / `renderModels`。

## module: 应用入口与命令层
- entry: `src-tauri/src/main.rs`（`main`、`invoke_handler`、`AppState`）
- responsibility: 注册 Tauri 命令、组织共享状态、连接播放器与后台模块。
- data: 播放器请求、EngineStatus、模型/下载状态、批量任务、播放列表。
- depends: subtitle、models、media_server、paths；Tauri v2 与 dialog 插件。
- notes: main 当前是 Rust 二进制入口，没有 `src-tauri/src/lib.rs`。

## module: 字幕调度、缓存与共享模型
- entry: `src-tauri/src/subtitle.rs`（`SubtitleEngine`、`SubtitleStore`、`ModelCache`）
- responsibility: 分块识别、位置优先翻译、seek 重启、清洗、重试和模型复用。
- data: BTreeMap 字幕池、uid、识别水位、线程/Arc/Mutex、双语 SRT。
- depends: audio、whisper_engine、translate、paths。
- notes: `run_asr` 与 `run_translation` 并行；`ModelCache` 的锁不等于两套 ggml 的符号隔离。

## module: 语音识别
- entry: `src-tauri/src/whisper_engine.rs`（`WhisperEngine::new`、`transcribe_clip`）
- responsibility: 定位/加载 Whisper 模型，调用 whisper-rs，输出带时间戳的原文。
- data: 16kHz mono f32、语言参数、WhisperSegment；GGML 模型文件。
- depends: paths；whisper-rs 0.16 / whisper-rs-sys 0.15。
- notes: main 每个片段新建 WhisperState；GPU 构建入口是 Cargo 的 `cuda` feature。

## module: 字幕翻译与 GPU 策略
- entry: `src-tauri/src/translate.rs`（`TranslateEngine::new`、`translate_batch`、`generate`）
- responsibility: 加载 GGUF、组装 ChatML、推理并解析带 id 的 JSON 译文。
- data: 原文批次、前文译文、目标语言、token、LLM context 和 TranslationResult。
- depends: paths；llama-cpp-2 / llama-cpp-sys-2 0.1.159。
- notes: GPU 卸载门槛=剩余显存 ≥ 模型文件+1.5GB(2026-10-14 起), 加载失败回退 CPU; 8GB 卡实测可 GPU。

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
- notes: main 抽取完整音轨后识别；Android 的分段读取尚未合入 main。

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
- notes: main 的关闭后重弹、错误丢失、仅检查文件存在等问题未修复，见 GPU 审计 journal。

## module: 批量导出与播放列表
- entry: `src-tauri/src/main.rs`（`run_batch`、`batch_export`、`playlist_*`）；`src/main.js`。
- responsibility: 依次生成各文件字幕并导出；持久化播放历史及列表增删。
- data: BatchState / BatchFileSpec / BatchInfo、每文件语言/目标、SRT、`playlist.json`。
- depends: SubtitleEngine、共享 ModelCache、paths / data_dir。

## module: 构建、权限与发布
- entry: `package.json`、`src-tauri/Cargo.toml`、`src-tauri/.cargo/config.toml`、`src-tauri/tauri.conf.json`。
- responsibility: Vite/Tauri 构建、CUDA feature、桌面权限/资源/打包与发布触发。
- data: `vite.config.js`、`src-tauri/build.rs`、`src-tauri/capabilities/default.json`、`run-dev.sh`、`build-wsl.sh`。
- depends: Rust/CMake/native ML、Node、平台工具链；`.github/workflows/build-trigger.yml` 触发公开仓库构建。
- notes: 2026-10-14 起严格链接(无 --allow-multiple-definition); CUDA 构建命令同前, 诊断 feature cuda-whisper/cuda-llama 可单侧 GPU 二分。

## module: 历史资料与分支边界
- entry: `README.md`、`CONTEXT.md`、`src-tauri/src/ml_bridge.rs`、`.ai/memory/active.md`。
- responsibility: README 提供项目说明；旧 CONTEXT 和 Python stdio 桥仅作历史参考。
- data: 历史设计、旧任务列表、android 分支及 stash 的位置。
- notes: main 未声明 `mod ml_bridge`；CONTEXT 中“界面未编译/批量未实现”等结论已过时；Android 工程不在 main 跟踪清单中。
