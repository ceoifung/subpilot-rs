# NDK expects CMake variables, not shell environment variables. whisper-rs-sys
# forwards CMAKE_* but not ANDROID_*; bridge them before loading the NDK file.
set(ANDROID_ABI "$ENV{ANDROID_ABI}" CACHE STRING "Android ABI" FORCE)
set(ANDROID_PLATFORM "$ENV{ANDROID_PLATFORM}" CACHE STRING "Android API" FORCE)
if(NOT ANDROID_ABI OR NOT ANDROID_PLATFORM OR NOT DEFINED ENV{NDK_HOME})
  message(FATAL_ERROR "Source scripts/android-env.sh before configuring Android")
endif()
include("$ENV{NDK_HOME}/build/cmake/android.toolchain.cmake")

if("$ENV{SUBPILOT_ANDROID_VULKAN}" STREQUAL "1")
  # whisper-rs-sys only forwards CMAKE_*/GGML_* environment variables. Supply
  # FindVulkan's mixed-case variables here; llama-cpp-sys configures its own.
  set(Vulkan_INCLUDE_DIR "$ENV{VULKAN_INCLUDE_DIR}" CACHE PATH "Vulkan headers" FORCE)
  set(Vulkan_LIBRARY "${CMAKE_SYSROOT}/usr/lib/aarch64-linux-android/24/libvulkan.so" CACHE FILEPATH "Android Vulkan loader" FORCE)
  set(Vulkan_GLSLC_EXECUTABLE "$ENV{VULKAN_GLSLC}" CACHE FILEPATH "Host shader compiler" FORCE)
endif()
