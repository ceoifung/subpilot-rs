#!/bin/bash
# SubPilot Android aarch64 编译脚本 (仅 arm64, 不编 armv7)
#
# 用法:
#   ./scripts/build-android.sh check   # 快速类型检查
#   ./scripts/build-android.sh build   # 编译 Rust 库到 aarch64 (默认)
#   ./scripts/build-android.sh apk     # 完整打包 APK (Gradle, 产物在 src-tauri/gen/android/)
#   ./scripts/build-android.sh log     # 看最近一次编译日志尾部
#
# 依赖: 先跑过一次环境安装 (JDK/SDK/NDK 在 ~/jdk ~/android-sdk), 见 scripts/android-env.sh
set -e
cd "$(dirname "$0")/.."
source scripts/android-env.sh
mkdir -p ~/ai-work/logs
LOG=~/ai-work/logs/android-build.log
MODE="${1:-build}"

# 关键: NDK 工具链文件读不到 ANDROID_ABI/ANDROID_PLATFORM 时会退回
# 默认 armeabi-v7a + android21 (POSIX_MADV 报错和 armv7 混入都是这个原因),
# 所以每次都强制确认变量真的在
: "${ANDROID_ABI:=arm64-v8a}"
: "${ANDROID_PLATFORM:=android-24}"
echo "==> NDK:      $NDK_HOME"
echo "==> ABI:      $ANDROID_ABI   PLATFORM: $ANDROID_PLATFORM"
echo "==> 并行度:   $CMAKE_BUILD_PARALLEL_LEVEL"

# 清掉两个 C++ 库的 CMake 缓存 (缓存里会烙死旧 ABI/平台/生成器)
clean_stale() {
  rm -rf src-tauri/target/aarch64-linux-android/debug/build/whisper-rs-sys-*
  rm -rf src-tauri/target/aarch64-linux-android/debug/build/llama-cpp-sys-2-*
}

case "$MODE" in
  check)
    clean_stale
    cd src-tauri
    cargo ndk -t arm64-v8a --platform 24 check 2>&1 | tee "$LOG"
    ;;
  build)
    clean_stale
    cd src-tauri
    cargo ndk -t arm64-v8a --platform 24 build 2>&1 | tee "$LOG"
    ;;
  apk)
    clean_stale
    # tauri android build 内部会用 gradle 打 APK, 需要上面 export 的全部环境
    npx tauri android build --target aarch64 2>&1 | tee "$LOG"
    echo ""
    echo "==> APK 产物: find src-tauri/gen/android -name '*.apk'"
    find src-tauri/gen/android -name "*.apk" 2>/dev/null || true
    ;;
  log)
    tail -50 "$LOG"
    ;;
  *)
    echo "用法: $0 [check|build|apk|log]"
    exit 1
    ;;
esac
