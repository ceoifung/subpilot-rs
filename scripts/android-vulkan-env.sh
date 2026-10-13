#!/bin/bash
# Source after android-env.sh. Install Vulkan-Headers and SPIRV-Headers into
# ANDROID_VULKAN_PREFIX; see README for the host dependencies.
export ANDROID_VULKAN_PREFIX="${ANDROID_VULKAN_PREFIX:-$HOME/android-vulkan/install}"
export VULKAN_INCLUDE_DIR="$ANDROID_VULKAN_PREFIX/include"
export SPIRV_HEADERS_INCLUDE_DIR="$ANDROID_VULKAN_PREFIX/include"
export SPIRV_HEADERS_DIR="$ANDROID_VULKAN_PREFIX/share/cmake/SPIRV-Headers"
export VULKAN_GLSLC="$NDK_HOME/shader-tools/linux-x86_64/glslc"
for required in "$VULKAN_INCLUDE_DIR/vulkan/vulkan.hpp" \
  "$SPIRV_HEADERS_INCLUDE_DIR/spirv/unified1/spirv.hpp" \
  "$SPIRV_HEADERS_DIR/SPIRV-HeadersConfig.cmake" "$VULKAN_GLSLC"; do
  if [ ! -f "$required" ]; then
    echo "缺少 Vulkan 构建依赖: $required (见 README)" >&2
    return 1
  fi
done
export SUBPILOT_ANDROID_VULKAN=1
