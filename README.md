# SubPilot

[English](README.en.md) · 简体中文

> 本项目采用 [CC BY-NC-SA 4.0](LICENSE) 协议，仅限非商业使用。

本地视频双语字幕播放器。播放时自动识别语音（中/英/日/韩等）并实时翻译，字幕跑在播放进度前面（追赶式预跑）。全部 AI 推理在本地完成，无需联网、无需 Python 环境。

- **完全本地**：语音识别与翻译都跑在本机（Whisper + Qwen3 GGUF），模型下载一次后离线可用
- **追赶式字幕**：识别线程按播放位置就近优先补跑，拖动进度条后从目标点继续
- **CPU / GPU 双版本**：默认 GPU 识别 + CPU 翻译，GPU 不可用时自动回退；可在设置中切换设备策略
- **应用内更新**：CPU/GPU 分别使用独立更新源，签名校验后安装，不会串版

## 功能

- 🎬 播放视频自动出双语字幕（译文 + 原文），SRT 缓存二次打开秒出；在线视频支持 HLS
- 📦 批量导出：多文件后台依次生成 SRT，每个文件可单独设置识别语言 / 翻译目标
- 📋 播放列表：播放记录持久化（`%APPDATA%\subpilot` / `~/.local/share/subpilot`），播放器右侧箭头展开
- 💾 导出当前字幕；字幕同步微调、字号/颜色/背景透明度可配置，可只显示译文
- 🌐 界面支持简体中文 / English / 跟随系统
- 🎨 8 套深浅皮肤，全屏静止 2.5 秒自动隐藏控制栏
- ⬇ 首次启动检测模型缺失 → 应用内下载（hf-mirror 直连、断点续传、可取消）
- 🔄 「更多 → 检查更新」：显示版本说明与下载进度，确认后安装重启；批量/模型下载进行中时延后重启

## 下载与安装

从 [Releases](https://github.com/ceoifung/subpilot-rs/releases) 下载对应版本：

| 平台 | CPU 版 | GPU 版 |
|---|---|---|
| Windows | `SubPilot-*-windows-x86_64-cpu-setup.exe` | `...-gpu-setup.exe` |
| Linux | `SubPilot_*_amd64-cpu.deb` / `.AppImage` | `...-gpu.deb` / `.AppImage` |

- GPU 版需要 NVIDIA 显卡与较新驱动（内置 CUDA 运行时）；无独显请选 CPU 版
- GPU 版内置 CUDA Runtime（`cudart` / `cublas` 等）；NVIDIA 驱动只提供驱动 API，不等于安装 CUDA Toolkit，因此用户无需自行安装 Toolkit
- Linux 的 `.deb` 供手动安装；`.AppImage` 支持应用内更新
- 版本 `0.2.1` 及更早没有 updater 代码，**首次升级需手动安装新版本**，之后即可在应用内更新

## 技术栈

```
前端   Vue 3 + TypeScript + Vite + vue-i18n，14 个 SFC 组件 + composables
       src/main.ts 仅做启动编排；界面 DOM 全部由 Vue 持有
       src/platform/ 是前端唯一接触 Tauri API 的位置（按需 import，浏览器可降级）
后端   Rust / Tauri 2
  main.rs           — Tauri 入口与 command 注册
  subtitle.rs       — 追赶式预跑调度 + SRT 缓存 + 幻觉过滤/长句拆分
  whisper_engine.rs — whisper-rs 分块语音识别（CUDA feature 走 GPU）
  translate.rs      — llama-cpp-2 翻译（ChatML / 健壮 JSON 解析）
  audio.rs          — ffmpeg 子进程抽 16k 音轨（Windows 隐藏控制台窗口）
  media_server.rs   — 内置 127.0.0.1 HTTP 媒体服务（Range / seek，绕过 webkit file:// 跨源限制）
  models.rs         — 模型清单 + ureq 下载器（断点续传 / 进度 / 取消）
  paths.rs          — models / ffmpeg / 数据目录跨平台发现
```

原生 ML 推理，无 Python 桥接；唯一常驻子进程是 ffmpeg。whisper 侧 ggml 通过本地 fork 全量加 `wsp_` 前缀，与 llama 侧隔离，避免同进程双 ggml 符号互串（详见 `.ai/memory/journal/2026-10-14-ggml-isolation-cuda-fix.md`）。

## 开发

```bash
npm install
npm run dev:cpu       # 桌面 CPU 版，无需 CUDA
npm run dev:gpu       # 桌面 GPU 识别 / CPU 翻译，需要 CUDA Toolkit
npm test              # Node 测试
npm run typecheck     # TS 类型检查
```

其他命令：`npm run build:cpu` / `build:gpu` 打本地包；`npm run dev:gpu -- --check` 只检查环境不启动窗口；`./run-dev.sh` 是 WSL 的一键启动脚本。

Windows 源码编译的 CPU/GPU 两种模式都需要 MSVC C++ 工具链和 libclang。启动脚本会检测 `LIBCLANG_PATH`、项目本地 `.local-tools/libclang/clang/native`、标准 LLVM 安装目录和 Scoop LLVM。缺少 libclang 时可安装 LLVM，或在项目根运行 `python -m pip install libclang --target .local-tools/libclang`。这只是构建依赖，使用已编译的程序无需安装。

GPU 脚本自动选取标准安装目录中最新的 CUDA Toolkit 并仅对子进程注入 PATH，不修改系统环境变量。可用 `SUBPILOT_CUDA_DIR` 或 `CUDACXX` 指定工具链；`CUDAARCHS` 未设置时尝试检测本机显卡架构。首次编译约 10 分钟（要编 llama.cpp/whisper.cpp），之后增量秒级。

模型放置：`models/whisper-turbo/ggml-model.bin`（large-v3-turbo GGML）+ `models/qwen3-4b-q4km.gguf`，或直接用应用内下载（落到数据目录）。

### WSL 环境备忘（Windows 原生开发无以下问题）

- webkit 头文件 / GStreamer 解码插件解压在 `~/localdev/prefix`（免 sudo），`run-dev.sh` 自动注入
- `WEBKIT_FORCE_SANDBOX=0`：webkit 沙箱会剥离 GST 插件路径环境变量
- WSL 无硬件解码（dxgkrnl 不暴露 NVDEC），拖动卡顿是平台天花板；Windows 包走硬解无此问题

## 开源协议

本项目采用 [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) 协议，完整文本见 [LICENSE](LICENSE)。

- 允许：在非商业场景下署名分享、改编
- 禁止：商业使用
- 要求：保留署名；改编作品需以相同协议共享

Copyright (c) 2026 ceoifung.
