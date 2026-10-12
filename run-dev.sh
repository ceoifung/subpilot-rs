#!/bin/bash
# SubPilot 开发模式一键启动
# 封装 WSL 环境的全部补丁: webkit头文件(免sudo编译) / gstreamer解码插件(H.264) / webkit沙箱关闭(环境继承)
# 首次编译约10分钟; 之后增量秒级. 模型在 models/ 目录 (gitignore, 不随仓库分发)
set -e
cd "$(dirname "$0")"

P="$HOME/localdev/prefix"   # 免sudo解压的头文件/插件目录 (由 AI 助手搭建, 可重建)

# --- 编译环境 (libclang 头文件兜底 + webkit dev 包) ---
export PKG_CONFIG_PATH=$P/usr/lib/x86_64-linux-gnu/pkgconfig:/usr/lib/x86_64-linux-gnu/pkgconfig
export BINDGEN_EXTRA_CLANG_ARGS="-isystem /usr/lib/gcc/x86_64-linux-gnu/13/include"
export LIBCLANG_PATH=/usr/lib/x86_64-linux-gnu

# --- 运行环境 (H.264 视频解码: libav + plugins-bad) ---
export GST_PLUGIN_PATH_1_0=$P/usr/lib/x86_64-linux-gnu/gstreamer-1.0
export LD_LIBRARY_PATH=$P/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}

# webkit 默认的 bubblewrap 沙箱会剥离 GST 插件路径导致视频无法解码, 必须关闭
export WEBKIT_FORCE_SANDBOX=0

npm install --no-audit --no-fund
npm run tauri dev
