# 自动/CPU/GPU推理设备设置

- date: 2026-10-15（Asia/Shanghai）
- intent: 用户要求实现跨硬件自动/CPU/GPU选择，不能把当前机器保守策略强加到5090等强显卡；两模型GPU能力保留。
- branch: main / fd81bdc，保留既有暂存/未暂存修改；未提交，未启动桌面/浏览器UI。
- files: 新inference.rs、examples/inference_device_check.rs、tests/inference-settings.test.mjs；main.rs设置/启动/命令、subtitle.rs缓存、whisper_engine.rs/translate.rs设备构造、Cargo.toml raw-api；index/main.js/style设置面板、浏览器空桩。

## 行为与生命周期

- 顶栏「⚙ AI」可选自动（默认）、CPU（两个模型）、GPU（尝试两个模型）；保存后明确重启生效，当前设备配置、预算与回退注记独立显示。
- AppSettings新字段serde(default)，旧语言配置保留；后端成功写盘才修改内存。前端保存队列快照+版本，仅最新失败回滚到最后成功模式；重开面板不解除保存中禁用。
- ModelCache在启动读取设置后构造，策略固定；统一模型锁保证先加载ASR再翻译，预算一次计算，预载/播放/批量共用，无新旧设备Arc重叠。
- auto预算：Whisper文件GiB×1.5+1.0运行余量，翻译文件GiB+1.5KV/计算余量，播放预留2.0GiB；显存受限优先ASR，查不到则CPU。多卡取最小free避免乐观累加，GPU模型配置单卡0；未提供多卡选择/分片。
- 显存nvidia-smi探测超时2秒kill/wait，Windows隐藏控制台；仅CUDA能力且auto才查询。缺模型不冻结自动计划，下载后重试。
- CPU为Whisper use_gpu(false)、llama0层/空设备/禁KQV+op；GPU查运行时设备并预检WhisperState/llama4096context，可恢复初始化失败CPU重试。旧SUBPILOT_LLAMA_GPU仅独立translation_device_check诊断例使用，应用以设置为准。

## 后台验证

- 新策略4单元、设置迁移2单元与原引擎5单元通过（11通过，2网络测试默认忽略）；前端21通过（新增设置5，含独立Reviewer发现的失败+排队语言快照竞态）。
- 最终Vite、CPU/CUDA构建及CPU/CUDA两版单元测试全部通过；本轮没有启动桌面或浏览器，git diff --check通过。
- 实际ModelCache并发preload与翻译先请求，不重复加载（Arc::ptr_eq）。auto可用6.1GiB→WhisperGPU/翻译CPU；cpu→CPU/CPU；gpu→GPU/GPU，分别独立进程释放资源。
- 真实前30秒Sintel音频识别包括“What brings you to the land of the Gatekeepers?”、“I'm searching for someone.”；翻译The End.→结束了。各模式成功。
- CUDA_VISIBLE_DEVICES=-1模拟无GPU，GPU模式实际CPU/CPU并两条回退注记，识别/翻译成功。
- 日志/tmp/subpilot-inference-{auto,cpu,gpu,no-gpu}.log；unit/cpu-tests/cpu-build/cuda-build日志同前缀。强显卡30GiB可用量仅纯策略测试，不是5090硬件实测。
- 独立Reviewer首次fail发现无GPU静默CPU误报、保存失败竞态；已修并复审pass-with-notes，无P0/P1。

## pitfalls与边界

- 注释只是历史意图，不能由“CPU日志不符”推导所有电脑应默认CPU，也不能断言当前机器无法双GPU（实际手动GPU模式已通过）。
- Whisper默认遇无GPU可静默CPU；只看请求参数不够。使用现有隔离fork的raw-api时函数/常量为wsp_前缀，不能误连llama同名ggml。
- rustfmt示例会递归格式化path模块，本轮audio.rs/paths.rs也产生纯格式调整，无行为变更；不重置既有源码改动。
- 预检后外部显存仍可变化，不承诺每次推理都可恢复；native进程级不可恢复错误不在Rust Result回退范围。尚未做5090与桌面画面闪烁因果验收。

distilled: 2026-10-15
