# SubPilot (Rust/Tauri) 开发上下文

## 项目是什么
SubPilot 是一个本地视频双语字幕播放器：播放时自动识别语音（英/日/韩等）并实时翻译成中文，字幕跑在播放进度前面（追赶式预跑）。当前有一个完整可用的 Python 版（PySide6 + faster-whisper + llama-cpp-python），正在用 Rust/Tauri 重写以获得源码保护和更快启动。

## 当前状态 (2026-10-12 更新)
- **后端 ML 模块编译已验证通过**（whisper-rs 0.16 + llama-cpp-2 0.1.159 的 API 适配已完成，在 WSL Ubuntu 24.04 上用独立验证 crate 编译通过）
- **Python 版核心逻辑已全部移植**：SRT 缓存、幻觉过滤、超长句拆分、seek 重启识别、按播放位置优先翻译、失败重试兜底、模型预载
- **前端已改为 Tauri v2 标准 API**（@tauri-apps/api 导入 + plugin-dialog + onDragDropEvent 拖拽）
- Tauri 界面层（main.rs）尚未完整编译——WSL 缺 `libwebkit2gtk-4.1-dev`（见下文"跑起来"）
- 模型已就位：`models/whisper-turbo/ggml-model.bin`(large-v3-turbo GGML 1.6G) + `models/qwen3-4b-q4km.gguf`

## 架构

```
前端 (HTML/CSS/JS, Vite)
  index.html          — 深色播放器 UI（视频+字幕浮层+控制栏）
  src/main.js         — 前端控制器（Tauri v2 API: invoke/plugin-dialog/onDragDropEvent）
  src/style.css       — 深色桌面风格

后端 (Rust, Tauri v2)
  src-tauri/src/main.rs           — Tauri 入口, 7 个 command + dialog 插件
  src-tauri/src/paths.rs          — models 目录/ffmpeg/SRT 缓存路径发现（env → cwd 链 → exe 链）
  src-tauri/src/subtitle.rs       — 核心：追赶式预跑调度 + SubtitleStore(BTreeMap) + SRT 缓存
                                     幻觉过滤 + 长句拆分 + seek 重启 + 位置优先翻译 + 重试兜底
                                     ModelCache: whisper/llama 共享缓存(预载)
  src-tauri/src/whisper_engine.rs — whisper-rs 封装; transcribe_clip 分块识别(60s/块)
  src-tauri/src/translate.rs      — llama-cpp-2 封装; ChatML 模板/贪心推理/健壮 JSON 解析
  src-tauri/src/audio.rs          — ffmpeg 子进程 → 16kHz mono f32
```

## Rust 的 7 个 Tauri Command

```rust
start_subtitle_engine(video_path, language, target)  // 启动引擎(SRT 缓存命中则秒出)
get_subtitle_at(time_sec) → Option<SubtitleEntry>    // 获取当前字幕（每帧调用）
get_engine_status() → EngineStatus                   // 进度/状态（前端 800ms 轮询）
set_playhead(t)                                      // 播放位置上报(翻译优先级)
seek_notify(t)                                       // 拖动进度条: 目标区优先识别
preload_models()                                     // 启动时后台预载模型
export_srt() → String                                // 导出 SRT 到视频旁(=缓存)
```

## 关键实现决策（与 Python 版的差异）
- **分块识别**：whisper.cpp 的 full() 是同步整段调用（faster-whisper 是流式生成器），所以 Rust 版按 60s 块切分逐块识别，块间响应 seek 重启。块边界可能切词，若追求质量可调大 ASR_CHUNK_SEC 或改用 whisper-rs 的回调式 API
- **llama context 每批新建**：llama-cpp-2 的 LlamaContext 与 model 借用绑定，无法缓存于同一 struct；创建成本可接受
- **贪心解码**：等价于 temperature=0，对 JSON 输出更稳；Python 版 temperature=0.1 差异可忽略
- **无语音概率过滤**：whisper-rs 0.16 的 segment.no_speech_probability() > 0.75 丢弃（等价 Python VAD 行为的一部分）

## 环境备忘 (WSL Ubuntu 24.04)
- bindgen 报 `stdbool.h not found`：系统只有 libclang 运行库没有 clang 头文件。两种解法：
  1. `sudo apt install clang libclang-dev`（正规解法，build-wsl.sh 已包含）
  2. 无 sudo 时用 gcc 头文件兜底：`BINDGEN_EXTRA_CLANG_ARGS="-isystem /usr/lib/gcc/x86_64-linux-gnu/13/include"`
- Tauri 界面层编译需要 `sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libxdo-dev libayatana-appindicator3-dev`（build-wsl.sh 已包含，需要输一次 sudo 密码）
- 模型下载走 hf-mirror.com（国内直连），whisper GGML 1.6G + qwen GGUF 2.4G 已在 models/

## 你需要做的事

### 1. 跑起来（唯一剩余步骤）
```bash
cd ~/ai-work/subpilot-rs
chmod +x build-wsl.sh
./build-wsl.sh dev     # 首次会要 sudo 装依赖(webkit 等), 然后编译后端+前端并弹窗
```
拖入视频文件 → 看识别/翻译/字幕显示是否正常。

### 2. 已知待验证/待修
- Tauri 界面层 (main.rs) 从未完整编译过（依赖 webkit dev 包）——理论上只是标准胶水代码，风险低
- 前端 asset 协议播放视频（convertFileSrc）在 WSLg webkit 下未实测
- 60s 分块边界的切词情况需实测调优
- llama CPU 推理速度需实测（Python 版默认也是 CPU 翻译，预期相当）

### 3. 后续功能（按优先级）
- [ ] 批量导出（多文件后台生成 SRT，参考 Python batch_dialog.py）
- [ ] 模型缺失引导下载（断点续传+SHA256 校验，参考 Python model_dialog.py + engine.py 的 MODEL_MANIFEST）
- [ ] Windows 打包（tauri.conf.json bundle.targets 改回 nsis，加 Windows 图标）
- [ ] 翻译失败计数 UI 提示
- [ ] 分块识别改回调式以消除边界切词

## Python 版参考实现
功能完整的 Python 版已克隆到 `~/ai-work/subpilot/`（或 `E:\ai-subtitle\`），架构和逻辑一致：
- `engine.py` — 追赶式预跑引擎（已移植绝大部分）
- `app.py` — PySide6 播放器界面
- `batch_dialog.py` — 批量导出（待移植）
- `model_dialog.py` — 模型下载引导（待移植）

## 技术栈版本
- Rust: 1.98 (stable)
- Tauri: v2 + tauri-plugin-dialog
- whisper-rs: 0.16.0（注意：segment API 是 get_segment(i)/to_str_lossy()，不是旧的 full_get_segment_text）
- llama-cpp-2: 0.1.159（注意：LlamaModelParams 与 LlamaContextParams 分离；LlamaBatch::new(容量,1)+add(token,pos,&[0],logits)；vocab.tokenize/detokenize；get_logits_ith 直接返回切片）
- 前端: Vite + 原生 HTML/CSS/JS（无框架）+ @tauri-apps/api v2
- Node: 24.x
