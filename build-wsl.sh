#!/bin/bash
# SubPilot — WSL Ubuntu 构建脚本
# 用法: ./build-wsl.sh [dev|build]

set -e
cd "$(dirname "$0")"

# 安装系统依赖 (首次, 需要 sudo)
if ! command -v clang &>/dev/null || ! pkg-config --exists webkit2gtk-4.1 2>/dev/null; then
  echo "安装编译依赖 (需要 sudo)..."
  sudo apt-get update -qq && sudo apt-get install -y -qq \
    build-essential clang libclang-dev cmake pkg-config libssl-dev \
    libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libxdo-dev \
    libayatana-appindicator3-dev
fi

# 安装 Rust (首次)
if ! command -v cargo &>/dev/null; then
  echo "安装 Rust..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  source ~/.cargo/env
fi
source ~/.cargo/env 2>/dev/null || true

# 安装 Node (首次)
if ! command -v node &>/dev/null; then
  echo "安装 Node.js..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y -qq nodejs
fi

# 前端依赖
npm install --no-audit --no-fund

MODE="${1:-dev}"
case $MODE in
  dev)
    echo "启动开发模式..."
    # Tauri dev 需要 GUI; 在 WSL2 + WSLg 下可直接运行
    npm run tauri dev
    ;;
  build)
    echo "构建 Release..."
    npm run tauri build
    echo "产物: src-tauri/target/release/subpilot (deb 在 target/release/bundle/deb)"
    ;;
  *)
    echo "用法: $0 [dev|build]"
    exit 1
    ;;
esac
