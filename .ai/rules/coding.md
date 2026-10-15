# 项目约定与验证边界

- 技术基线：Rust 2021 + Tauri v2；前端为 Vite + 原生 HTML/CSS/JS，无框架。
- 前后端调用使用 Tauri v2 API；新增命令同时核对 `main.rs` 注册和前端参数名。
- 前端构建：`npm run build`；桌面开发：`npm run tauri -- dev`；CUDA：追加 `--features cuda`。
- WSL 开发的 WebKit/GStreamer 环境设置见 `run-dev.sh`；不要假设系统已配置好依赖。
- 模型、node_modules、target、dist 是资源或产物，不作为上下文索引的源码入口。
- 当前 main 与 android 的入口/能力不同；操作前核对分支，保留既有未提交工作和 stash。
- 编译成功、窗口启动、GPU 模型加载、联合推理通过是不同验证阶段，报告时明确区分。
- 两库同名 ggml 符号的兼容性不能用“模型有 Mutex”或“允许重复定义”来证明。
- 历史资料中的状态、路径和 GPU 回退描述须以当前源码与运行日志核验。
- 文档任务检查路径、索引与状态一致性；业务逻辑修改再运行对应构建/运行验证。
