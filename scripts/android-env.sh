#!/bin/bash
# Android 交叉编译环境 (aarch64) — 供 CI/本地/脚本 source 使用
# 用法: source scripts/android-env.sh && cargo ndk -t arm64-v8a --platform 24 build
export JAVA_HOME=$HOME/jdk
export ANDROID_HOME=$HOME/android-sdk
export NDK_HOME=$HOME/android-sdk/ndk/27.0.12077973
export CMAKE_TOOLCHAIN_FILE=$NDK_HOME/build/cmake/android.toolchain.cmake
export CMAKE_GENERATOR=Ninja
export CMAKE_BUILD_PARALLEL_LEVEL=${CMAKE_BUILD_PARALLEL_LEVEL:-$(nproc)}
# 工具链文件读这两个变量 (cargo-ndk 的 --platform 只管它注入的 CC 参数, 管不到 CMake)
export ANDROID_ABI=arm64-v8a
export ANDROID_PLATFORM=android-24
export PATH=$JAVA_HOME/bin:$HOME/.cargo/bin:$PATH
# 注意: 全程用绝对路径调用 sdkmanager — /opt/nvidia 下有同名 GUI 工具会抢 PATH
