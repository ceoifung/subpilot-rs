# main CUDA 版双 ggml 符号隔离修复 (移植 android 方案 + objcopy 兜底)

- date: 2026-10-14
- intent: 用户报告 GPU 版打开视频即 `GGML_ASSERT(a->op == GGML_OP_FLASH_ATTN_EXT)` 卡死; 指示按 android 分支的符号隔离方案修复并编译测试。
- files:
  - `third_party/whisper-rs-sys/` (新增, 自 android 分支取回): whisper-rs-sys 0.15.0 本地 fork, `[patch.crates-io]` 接入。
  - `third_party/whisper-rs-sys/build.rs`: 在 android 方案(源码级 -include 符号改名, 3483 符号)之上扩展: ①扫描范围加 .cu/.cuh, CUDA 编译注入 -include (nvcc 对 host/device 两趟生效); ②新增 objcopy 兜底层。
  - `src-tauri/Cargo.toml`: patch 段 + cuda-whisper/cuda-llama 诊断 feature + 更新特性注释。
  - `src-tauri/.cargo/config.toml**: 删除 --allow-multiple-definition / /FORCE:MULTIPLE, 恢复严格链接。
  - `src-tauri/src/translate.rs`: GPU 卸载门槛从固定"≥10GB"改为按模型体积估算(free ≥ file+1.5GB), GPU 加载失败自动回退 CPU。
  - `src-tauri/examples/joint_gpu_smoke.rs` (+whisper_only/llama_only): 联合/单侧冒烟, 回归验证用。
  - `index.html` / `src/main.js` / `src/style.css`: 打开视频弹窗询问源/目标语言(不再默认自动推断), 选择同步顶栏并记忆。
- data: main fd81bdc 工作区; WSL / RTX 4060 Laptop 8GB; CUDA 12.4 local toolkit; whisper-turbo + qwen3-4b-q4km。
- validation: `cargo build --features cuda` 通过(严格链接); 联合冒烟同进程 whisper CUDA 识别(sintel 预告片) + llama CUDA 翻译("The End"→"结局", 42 tok/s)全部成功, 显存 6.4/8GB; tauri dev 应用启动, 双模型预载进同一进程无断言; vite build 通过。
- evidence: nm 抽查二进制 `ggml_flash_attn_ext`(llama 侧) 与 `wsp_ggml_flash_attn_ext`(whisper 侧) 并存。
- debug-journey (三次迭代, 教训都在这):
  1. 只重命名"定义"符号→whisper 未定义引用被链接器解析到 llama 同名实现(量化函数 ABI 不同)→推理段错误; 修复=改名集内的未定义引用一并改。
  2. 全量改名→std::/CUB 头库模板弱实例(进程级共享设施)被改成孤儿, llama 侧 PLT 引用解析为 NULL(`std::vector<std::string>::~vector` 空调用), main 前静态初始化即崩(用 LD_PRELOAD SIGSEGV 捕获器+栈上返回地址 addr2line 定位); 按命名空间黑名单豁免是头疼医头(用户亦指出)。
  3. 终案=按 DWARF 定义位置分类: 定位在 whisper.cpp 树内的符号才改名(统一 -g/-lineinfo 保证定位信息), 系统头文件实例保留共享语义; 202 个无定位符号中仅 5 个与 llama 交集且全是 std::regex 头库弱实例(共享正确), 由严格链接兜底。
- pitfalls:
  - `cargo build ... | tail` 管道会用 tail 的退出码掩盖构建失败, 必须落盘再取 $?。
  - 严格链接抓不到"弱符号被对面定义顶掉"的串用; 静态库符号审计要看"未前缀的未定义引用"是否为 0。
  - ip=0 段错误=空函数指针调用; backtrace() 会被坏帧截断, 从 ucontext 拿 RSP 扫栈上返回地址再 addr2line 才能定位。
  - tauri dev 日志在应用启动即含 llama_context 行, 是预载翻译模型时创建的, 不要误判为已开视频。
- decision-links: D-004。
- follow-ups: 模型弹窗关闭重弹/下载错误丢失/存在性校验问题仍未修(原审计遗留); Windows MSVC + CUDA 路径未实测(objcopy 需换成 llvm 工具或 MSVC 等价物); android 分支尚未合并本次 objcopy 增强; release 构建(全 -g)体积增大可在发版时 strip。
- distilled: 2026-12-02
