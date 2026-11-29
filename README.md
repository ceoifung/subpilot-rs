# SubPilot (Rust/Tauri)

本地视频双语字幕播放器：播放时自动识别语音（英/日/韩等）并实时翻译成中文，字幕跑在播放进度前面（追赶式预跑）。Python 版（`subpilot`）的 Rust 重写，目标：源码保护 + 快启动 + 零运行时依赖。

公开发布通道：[subpilot-pub](https://github.com/ceoifung/subpilot-pub)（双平台 × CPU/GPU 四路自动构建）。

## 功能

- 播放视频自动出双语字幕（黄色译文 + 白色原文），SRT 缓存二次打开秒出
- 📦 批量导出：多文件后台依次生成 SRT，**每个文件可单独设置识别语言/翻译目标**
- 📋 播放列表：播放记录持久化（`%APPDATA%\subpilot` / `~/.local/share/subpilot`）
- 💾 导出当前字幕；拖动进度条 seek 后识别自动从目标点优先补跑
- 首次启动检测模型缺失 → 应用内下载（hf-mirror 直连、断点续传、可取消）
- GPU 版默认 GPU 识别、CPU 翻译；GPU 不可用时回退 CPU，设置中可选择其他设备策略。

## 架构

```
前端  index.html / src/main.js / src/style.css   (Vite, 原生 JS 无框架)
后端  src-tauri/src/
  main.rs           — Tauri 入口, 全部 command (~20 个)
  subtitle.rs       — 核心: 追赶式预跑调度 + SRT 缓存 + 幻觉过滤/长句拆分
                       ASR 线程(60s 大块, seek 后首块 20s 快速响应)
                       翻译线程(按播放位置就近优先, 带前文上下文, 失败兜底)
  whisper_engine.rs — whisper-rs 封装, 分块识别, 线程封顶 16
  translate.rs      — llama-cpp-2 封装, ChatML/贪心解码/健壮 JSON 解析, 限 8 线程
  audio.rs          — ffmpeg 子进程抽 16k 音轨 (Windows 隐藏控制台窗口)
  media_server.rs   — 内置 127.0.0.1 HTTP 媒体服务器 (webkit 禁止跨源 file://,
                       Range 断点支持, 随机令牌)
  models.rs         — 模型清单 + ureq 下载器 (断点续传/实时进度/取消)
  paths.rs          — models/ffmpeg/数据目录 跨平台发现 (含 deb 安装布局)
```

全部原生 ML（无 Python 桥接）；唯一子进程是 ffmpeg。

## 开发

```bash
./run-dev.sh          # WSL: 一键启动 (含全部环境补丁)
npm install
npm run dev:cpu       # 桌面CPU版，无需CUDA
npm run dev:gpu       # 桌面GPU识别/CPU翻译，需要CUDA Toolkit
```

Windows 源码编译的 CPU/GPU 两种模式都需要 MSVC C++ 工具链和 libclang。启动脚本会检测 `LIBCLANG_PATH`、项目本地 `.local-tools/libclang/clang/native`、标准 LLVM 安装目录和 Scoop LLVM。缺少 libclang 时可安装 LLVM，或在项目根运行 `python -m pip install libclang --target .local-tools/libclang`。这只是构建依赖，使用已编译的桌面程序无需安装 libclang。

GPU 启动脚本自动选取标准安装目录中最新的 CUDA Toolkit，并将其 bin 加入本次进程的 PATH，不修改系统环境变量。可用 `SUBPILOT_CUDA_DIR` 或 `CUDACXX` 明确指定工具链；`CUDAARCHS` 未设置时尝试检测本机显卡架构。`npm run dev:gpu -- --check` / `npm run dev:cpu -- --check` 只检查环境，不打开窗口。`build:gpu` / `build:cpu` 使用相同环境检测打包。

模型放置：`models/whisper-turbo/ggml-model.bin`（large-v3-turbo GGML）+ `models/qwen3-4b-q4km.gguf`，
或直接用应用内下载（落到数据目录）。首次编译 10 分钟（要编 llama.cpp/whisper.cpp），之后增量秒级。

## WSL 环境备忘（Windows 原生开发无以下问题）

- webkit 头文件/GStreamer 解码插件解压在 `~/localdev/prefix`（免 sudo），run-dev.sh 自动注入
- `WEBKIT_FORCE_SANDBOX=0`：webkit 沙箱会剥离 GST 插件路径环境变量
- WSL 无硬件解码（dxgkrnl 不暴露 NVDEC），拖动卡顿是平台天花板；Windows 包走硬解无此问题

## 发版

版本号三处一致（package.json / Cargo.toml / tauri.conf.json）→ `git tag vX.Y.Z && git push origin vX.Y.Z`
→ 自动触发 subpilot-pub 四路构建（win-2022 锁定: CUDA 12.4 不支持更新的 VS）。

模型分发：subpilot-pub 的 `models-v1` Release（GGML + qwen 分卷 + SHA256）。

详细交接文档见 [CONTEXT.md](CONTEXT.md)。
