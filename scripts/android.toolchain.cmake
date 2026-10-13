cmake_minimum_required(VERSION 3.22)

# SubPilot Android aarch64 包装工具链
# 用途: 预设 ABI/平台后包含 NDK 官方工具链 — 不修改 NDK 任何文件,
#       且规避 NDK 工具链在无外部变量时退回 armeabi-v7a+android21 的默认行为
# 使用: CMAKE_TOOLCHAIN_FILE 指向本文件 (scripts/android-env.sh 已配置)
set(ANDROID_ABI arm64-v8a)
set(ANDROID_PLATFORM android-24)
include("$ENV{NDK_HOME}/build/cmake/android.toolchain.cmake")
