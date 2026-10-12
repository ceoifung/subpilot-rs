# SubPilot (Rust/Tauri) 开发上下文

## 项目是什么
SubPilot 是一个本地视频双语字幕播放器：播放时自动识别语音（英/日/韩等）并实时翻译成中文，字幕跑在播放进度前面（追赶式预跑）。当前有一个完整可用的 Python 版本（PySide6 + faster-whisper + llama-cpp-python），正在用 Rust/Tauri 重写以获得源码保护和更快启动。

## 当前状态
代码已推送到 `github.com/ceoifung/subpilot-rs`（私有仓库）。骨架已完成，ML 集成代码已写好但**未编译验证**（Windows 缺 LLVM/MSVC 环境，需在 WSL Ubuntu 里编译）。

## 架构

```
前端 (HTML/CSS/JS, Vite)
  index.html          — 深色播放器 UI（视频+字幕浮层+控制栏）
  src/main.js         — 前端控制器（播放/字幕/拖拽/快捷键）
  src/style.css       — 深色桌面风格

后端 (Rust, Tauri v2)
  src-tauri/src/main.rs           — Tauri 入口，3 个 command
  src-tauri/src/subtitle.rs       — 核心：追赶式预跑调度
      ├── ASR 线程: 抽音频 → whisper 识别 → 入库+推翻译队列
      ├── 翻译线程: 从队列取批次 → llama 带上下文翻译 → 写回 store
      └── SubtitleStore: BTreeMap<u64微秒, SubtitleEntry>，线程安全

  src-tauri/src/whisper_engine.rs — whisper-rs 封装（加载GGML模型/推理/时间轴提取）
  src-tauri/src/translate.rs      — llama-cpp-2 封装（ChatML模板/贪心推理/JSON解析）
  src-tauri/src/audio.rs          — 音频抽取（ffmpeg子进程 → 16kHz mono f32）
```

## Rust 的 3 个 Tauri Command（前端通过 invoke 调用）

```rust
start_subtitle_engine(video_path, language, target)  // 启动引擎
get_subtitle_at(time_sec) → Option<SubtitleEntry>    // 获取当前字幕（每帧调用）
get_engine_status() → EngineStatus                   // 进度/状态
```

## 你需要做的事

### 1. 编译验证（最优先）
```bash
git clone https://github.com/ceoifung/subpilot-rs.git
cd subpilot-rs
chmod +x build-wsl.sh
./build-wsl.sh build
```
预期能编译通过。可能的报错：
- `whisper-rs` 的 bindgen 需要 `libclang-dev`（build-wsl.sh 已包含安装）
- `llama-cpp-2` 的 CMake 需要编译整个 llama.cpp（首次约 5-10 分钟）
- 如果有 API 变化（whisper-rs / llama-cpp-2 的 crate 版本更新），需要适配

### 2. 准备模型文件
Whisper 需要 GGML 格式（不是 Python 版的 CTranslate2 格式）：
```bash
mkdir -p models/whisper-turbo
wget -O models/whisper-turbo/ggml-model.bin \
  "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin"
cp /mnt/e/ai-subtitle/models/qwen3-4b-q4km.gguf models/
```

### 3. 跑起来测试
```bash
./build-wsl.sh dev   # 开发模式，会弹出窗口（需 WSLg）
```
拖入一个视频文件，看是否能识别+翻译+显示字幕。

### 4. 已知需要修的问题
- `subtitle.rs` 中翻译结果写回 store 的逻辑用了文本匹配（`entry.orig == batch[...]`），应改为用唯一 ID
- `translate.rs` 中的贪心解码可能较慢，可换 top-p 采样
- 前端 `main.js` 中 `window.__TAURI__` 在 Tauri v2 中需要用 `@tauri-apps/api` 包导入
- 模型路径查找逻辑需要验证在 WSL 路径下是否正确

### 5. 后续功能（按优先级）
- [ ] SRT 缓存（同视频二次打开秒出）
- [ ] 字幕同步微调（±0.2s）
- [ ] 批量导出（多文件后台生成 SRT）
- [ ] 进度条 seek 时重启识别（追赶机制）
- [ ] 模型缺失引导下载（断点续传+SHA256 校验）

## Python 版参考实现
功能完整的 Python 版在 `/mnt/e/ai-subtitle/`（或 `E:\ai-subtitle\`），架构和逻辑完全一致，可直接参考：
- `engine.py` — 追赶式预跑引擎（含幻觉过滤/长句拆分/多格式JSON解析/模型共享）
- `app.py` — PySide6 播放器界面
- `batch_dialog.py` — 批量导出
- `model_dialog.py` — 模型下载引导

## 技术栈版本
- Rust: stable (1.75+)
- Tauri: v2
- whisper-rs: 0.16 (whisper.cpp 绑定)
- llama-cpp-2: 0.1.159 (llama.cpp 绑定)
- 前端: Vite + 原生 HTML/CSS/JS（无框架）
- Node: 22.x
