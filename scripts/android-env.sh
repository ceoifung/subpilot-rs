#!/bin/bash
# Android 交叉编译环境 (aarch64) — 供 CI/本地/脚本 source 使用
# 用法: source scripts/android-env.sh && cargo ndk -t arm64-v8a --platform 24 build
export JAVA_HOME=$HOME/jdk
export ANDROID_HOME=$HOME/android-sdk
export NDK_HOME=$HOME/android-sdk/ndk/27.0.12077973
export CMAKE_TOOLCHAIN_FILE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/android-toolchain.cmake"
export CMAKE_GENERATOR=Ninja
export CMAKE_BUILD_PARALLEL_LEVEL=${CMAKE_BUILD_PARALLEL_LEVEL:-$(nproc)}
# android-toolchain.cmake 将环境变量转为 NDK 所需的 CMake 变量。
# 直接 export 不会自动变成 CMake 的 -DANDROID_ABI / -DANDROID_PLATFORM。
export ANDROID_ABI=arm64-v8a
export ANDROID_PLATFORM=android-24
export PATH=$JAVA_HOME/bin:$HOME/.cargo/bin:$PATH
# 注意: 全程用绝对路径调用 sdkmanager — /opt/nvidia 下有同名 GUI 工具会抢 PATH
