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
