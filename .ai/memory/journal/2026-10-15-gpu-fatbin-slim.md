# 2026-10-15 GPU deb 613MB→fatbin 解剖与瘦身修复

- task: rc1 GPU deb 613MB (v0.1.2 是 359MB)，用户下载到 /mnt/c/Users/ceoifung/Downloads 提供解剖。
- 解剖结论（用户提供的 deb）:
  - deb 内 usr/bin/subpilot 未压缩 **1.29GB**，其余仅 ffmpeg 0.3MB；
  - `size -A`: **.nv_fatbin = 1.02GB**（占 83%），.text 93MB；二进制已 stripped（**strip=true 生效**，无 .debug 段）；
  - fatbin 内 PTX `.target` 计数: 50×143 52×215 61×143 70×143 75×143 80×143 89×23 90×252；PTX 文本总量仅 ~9MB → 大头是 **~2016 个 SASS cubin**；
  - **sm_52×215 是无架构 nvcc 默认值混入**（正常默认列表不含 52），存在丢架构标志的重复编译。
- 根因两个: ① fork build.rs 调试期遗留 `-lineinfo`（设备端行号表，撑大每个 SASS cubin/PTX）；② ggml 默认 CMAKE_CUDA_ARCHITECTURES 全列表 + 52 混入。
- 更正先前记录: llama-cpp-sys-2 build.rs 的 RelWithDebInfo 只在 cargo debug 构建；release 时为 Release（无 -g）。ELF strip 对 .nv_fatbin 无效是本质，strip=true 仍正确（宿主 -g 被剥掉）。
- 修复（whisper fork build.rs cuda 段）:
  - 删 `-lineinfo`；保留 `-Xcompiler=-fPIC,-g`（objcopy 分类层 `nm -l` 依赖宿主 DWARF，设备端 lineinfo 与它无关）；保留 `-include` 隔离头；
  - 新增 `CMAKE_CUDA_ARCHITECTURES = "61-virtual;75-virtual;80-virtual;86-real;89-real;90-virtual"`（SASS 只编 86/89 主流，其余 PTX 供 JIT；50 Maxwell 弃）。
- 验证手段: CMake **不认** ENV CMAKE_CUDA_ARCHITECTURES（本地实测配置出 52），必须 -D define；llama-cpp-sys-2 无环境注入钩子（仅 GGML_CPU_ARM_ARCH 等）→ llama 侧本次不动，期望回到 v0.1.2 量级；进一步瘦身需 fork llama-cpp-sys-2（后续项）。
- 目标: rc2 GPU deb ≤ v0.1.2 的 359MB。
- distilled: 已蒸馏至 faq「GPU 版体积为什么大/怎么瘦身」

## rc2 复盘: 729MB 反而更大 → rc3 二段修复

- rc2 (729MB > rc1 613MB) 原因链:
  ① whisper 侧生效了: 6 架构 (86r+89r 两个 SASS) 无 lineinfo — 但架构数比 rc1 的单架构 (CMake 默认 sm_52, ggml 守卫被预定义缓存绕过) 多;
  ② llama 侧**没生效**: CUDAARCHS 只在 CMake 首次检测编译器时读取 (CMakeDetermineCUDACompiler.cmake), llama 的 CMakeCache 从缓存还原, 编译器已"检测过"→ 环境变量被无视, 仍按 rc1 的旧架构编。
- 体积模型 (线性): SASS 架构数 × ~100-350MB/个。v0.1.2=3 SASS (whisper 52 + llama 86/89)→359MB; rc1=3 SASS + whisper lineinfo→613MB; rc2=4 SASS (两侧 86/89)→729MB。
- 关键认知: 上游 whisper-rs-sys v0.1.2 只编 CMake 默认单架构 52 — v0.1.2 的小是"意外的单架构"。
- rc3 修复: 两侧统一 **61v;75v;80v;89-real;90v** (每栈 1 个 SASS; 30xx 走 80v-PTX 一次性 JIT 驱动缓存); fork build.rs 改 define + pub workflow CUDAARCHS 同步改值, 并新增步骤 `rm llama-cpp-sys-2-*/out/build/CMakeCache.txt` 强制重新检测读 CUDAARCHS。
- 预期 rc3 deb ~300MB (2 SASS); 达标即打 v0.2.0 (缓存已热, 正式版构建快)。

## rc3 复盘: 628MB, llama 仍未生效 → cmake 版本是根因

- rc3 结果 628MB: rc2→rc3 只降 101MB (≈whisper 去掉 86-SASS 的量), llama 贡献为零。
- 日志铁证: llama "Compiling" 01:36:01 → 主程序 01:36:50, **llama cmake 仅 49 秒**(纯 reconfigure 无重编) — CMakeCache 删了、检测重跑了, 但架构标志没变。
- **根因: ubuntu-22.04 的 apt cmake 是 3.22, 不认 CUDAARCHS 环境变量** (该支持 cmake 3.28 才加入; 本地 3.28.3 能读所以当初验证通过)。cmake 3.22 检测时不预定义 CMAKE_CUDA_ARCHITECTURES → ggml 守卫走默认全列表 → 与缓存中旧配置相同 → 零重编。
- whisper 侧一直生效是因为 build.rs 走 -D 命令行参数 (与 cmake 版本无关)。
- 修复 (pub d6d0a34): ① Linux 装 PyPI 新版 cmake (/usr/local/bin 优先); ② 清缓存步骤扩为两个 sys 库 (cmake 版本变化后旧 CMakeCache 会直接报错); ③ 新增 fatbin 自检步骤: objcopy 抽 .nv_fatbin 后 grep .target 计数直接进日志。
- 教训: **本地验证通过 ≠ CI 生效** — 环境差异(cmake 版本)可以使同一机制一边工作一边失效; 重要机制要在 CI 日志里留自检证据 (即新加的 fatbin 自检步骤)。
- Windows 侧 cmake 是新版 (VS2022 镜像自带 ≥3.29), CUDAARCHS 应已生效 — 待 rc3 win-gpu 产物体积确认 (rc2 412MB → 若 llama 生效应显著下降)。

## 终局结论 (2026-10-16): 修复全部生效, 628MB 是"现代卡可用 CUDA"的地板

- attempt-2 (run 38843764727, linux-gpu 单路) 日志重读: **llama 重编了 ~60 分钟** (03:09:42→04:10, "Compiling subpilot"只是其 build script 启动不算完成) — CUDAARCHS+cmake4.4+双库清缓存链路全部生效。
- 本地基准 (llama_only 示例, 同架构表): llama 单侧 fatbin **617.8MB** (PTX 61/75/80/90×143 + SASS cubin×1732), libggml-cuda.a 346MB — llama-cpp-2 0.1.159 的新版 ggml 本身就这么大。
- CI attempt-2 fatbin 918MB ≈ llama 617 + whisper ~300 ✓ 完全对账。
- **v0.1.2 359MB 之谜**: 旧 cmake 检测默认值 sm_52 — v0.1.2 两侧都是 52-SASS-only(无PTX), 现代卡(RTX30/40)上无代码可跑 → v0.1.2 GPU 版在新卡上 CUDA 很可能从未真正工作过(CPU 回退), 所以小。359MB 不可作为"健康基准"。
- 工具坑: 本机 /usr/bin/grep 是 ugrep(系统级替换), 与 CI 的 GNU grep 二进制扫描行为不同 — CI 自检"PTX=1×sm_52"是 GNU grep 假阴性; 二进制取证一律用 python re。
- cargo 时间线坑: "Compiling X"出现在单元启动(含 build script 编译+运行), 依赖库完成时间要看后续 cargo:warning/下一个依赖单元时间戳, 不能拿主程序行当依赖完成。
- **决策**: rc3 即 v0.2.0 (e302ecc + pub workflow f41ae2c)。GPU deb 628MB = 可用 CUDA 的诚实代价; CPU 版 6.6MB 仍是主下载。再砍一半的选项 = cuda-whisper 单侧 GPU 变体(识别GPU/翻译CPU), 留作 v0.2.1。
- v0.2.0 tag 于 2026-10-16T04:41 触发四路构建 (run 38851945226); 注意 Windows GPU 可能因 llama 首次真重编接近 180 分钟超时, 超时则重跑(缓存已存, 续跑快)。
- rc1/rc2 均 4 路全绿 — 功能无回归; "192 个符号无调试定位"警告 rc1 就有, 非 lineinfo 移除引入。

## 附: 公开仓库 README 重写 (2026-10-16)

- 用户要求: 中英双语(中文主)/爆火向/不提源码。README.md(中文,55bd8f7) + README.en.md(英文,5c1cf70), 顶部互链。
- 结构: hero(闻弦歌·知雅意 + badges) → 对比表(字幕站/云服务/本产品) → 四组特性 → 数字条(6.6MB/99+/0上传/双模型) → 快速开始3步 → 下载表 → 模型两种获取 → FAQ(6条,含GPU体积与30系JIT) → Roadmap(样式/模型/macOS/移动端) → Star 号召。
- 待补: 首屏截图/GIF(用户后续提供); logo 横版 banner 可选。
