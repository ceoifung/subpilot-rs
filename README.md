# SubPilot (Rust/Tauri)

本地视频双语字幕播放器：播放时自动识别语音（英/日/韩等）并实时翻译成中文，字幕跑在播放进度前面（追赶式预跑）。Python 版（`subpilot`）的 Rust 重写，目标：源码保护 + 快启动 + 零运行时依赖。

公开发布通道：[subpilot-pub](https://github.com/ceoifung/subpilot-pub)（双平台 × CPU/GPU 四路自动构建）。

## 功能

- 播放视频自动出双语字幕（黄色译文 + 白色原文），SRT 缓存二次打开秒出
- 📦 批量导出：多文件后台依次生成 SRT，**每个文件可单独设置识别语言/翻译目标**
- 📋 播放列表：播放记录持久化（`%APPDATA%\subpilot` / `~/.local/share/subpilot`）
- 💾 导出当前字幕；拖动进度条 seek 后识别自动从目标点优先补跑
- 首次启动检测模型缺失 → 应用内下载（hf-mirror 直连、断点续传、可取消）
- GPU 版：whisper 识别恒走 NVIDIA 显卡；翻译模型显存自适应（剩余 ≥10GB 才卸载，否则留 CPU）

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
npm install && npm run tauri dev   # Windows 原生: 直接跑, 无需任何补丁
```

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

## Android 真机安装（WSL）

Rust 的 `build` 产物不能作为手机应用安装，需要打包 APK。调试 APK 自动使用本机调试签名：

```bash
./scripts/build-android.sh apk-debug
source scripts/android-env.sh
ADB="$ANDROID_HOME/platform-tools/adb"
"$ADB" devices -l
# 将 SERIAL 替换成上一步显示的设备序列号；同时连接 USB/无线时也要指定。
SERIAL=你的设备序列号
APK=$(find src-tauri/gen/android/app/build/outputs/apk -name '*debug.apk' -print -quit)
"$ADB" -s "$SERIAL" install -r "$APK"
"$ADB" -s "$SERIAL" shell am start -n com.subpilot.app/.MainActivity
```

首次打包会下载 Gradle、Android SDK 和 Maven 依赖。若网络依赖代理，Java/Gradle
需另外设置 `JAVA_TOOL_OPTIONS` 的 `http.proxyHost/Port` 与 `https.proxyHost/Port`；
它们不会自动采用 shell 的 `https_proxy`。模型文件不包含在 APK 中。

### Vulkan 推理测试版

实验状态（2026-10-13，Adreno 840）：可编译安装，Whisper 权重已加载到 Vulkan0，
Llama 已卸载 16/37 层；短音频联合推理触发驱动异常及进程 SIGABRT，尚未通过稳定性验证。
目前手机使用 CPU 版横屏界面，Vulkan 仅保留显式 opt-in 的测试构建，不能视为可用加速版本。

`./scripts/build-android.sh apk-vulkan` 同时启用 Whisper 和 Llama 的 Vulkan 后端。
翻译先请求卸载 16 层，模型加载返回错误时重试 CPU；驱动崩溃或进程被系统终止无法靠此回退恢复。
CPU 版仍用 `apk-debug` 构建。下载方式不变，模型下载后在本机推理。

WSL 构建依赖（宿主头文件与 shader 编译器，不能拿宿主 Vulkan 库链接 Android）：

```bash
mkdir -p ~/android-vulkan
git clone https://github.com/KhronosGroup/Vulkan-Headers.git ~/android-vulkan/Vulkan-Headers
git -C ~/android-vulkan/Vulkan-Headers checkout c46850864f4661461b0f6cb9922c058ffea4915e
git clone https://github.com/KhronosGroup/SPIRV-Headers.git ~/android-vulkan/SPIRV-Headers
git -C ~/android-vulkan/SPIRV-Headers checkout 86f980c731e62ae4eaf383d320449d71687936bf
cmake -S ~/android-vulkan/Vulkan-Headers -B ~/android-vulkan/vk-build -DCMAKE_INSTALL_PREFIX=$HOME/android-vulkan/install
cmake --install ~/android-vulkan/vk-build
cmake -S ~/android-vulkan/SPIRV-Headers -B ~/android-vulkan/spirv-build -DCMAKE_INSTALL_PREFIX=$HOME/android-vulkan/install
cmake --install ~/android-vulkan/spirv-build
./scripts/build-android.sh apk-vulkan
```

脚本使用 NDK 的宿主 `glslc`，并链接 NDK 的 Android `libvulkan.so`。
`whisper-rs 0.16` 的 Vulkan 设备辅助 API 与其底层版本不匹配，因此仅直接启用
同版本 `whisper-rs-sys` 后端，由应用设置 `use_gpu`，不调用旧设备查询接口。
两个引擎各自内嵌 ggml，当前允许重复符号的链接方式仍需真机联合推理验证；
编译成功、系统支持 Vulkan 或检测到设备，都不等于已经验证了加速效果。

Android 界面使用横屏播放器布局，语言/同步/导出放在设置面板，播放时点视频切换控制栏。
