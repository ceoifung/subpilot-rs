# 模型推理争用排查：翻译CPU策略实际仍全GPU

- date: 2026-10-15（Asia/Shanghai）
- intent: 用户问“有没有可能是接入了模型推理导致的问题呢”；沿既有闪烁修复任务核查实际设备配置，不启动桌面UI。
- files:
  - src-tauri/src/translate.rs：CPU模式显式n_gpu_layers=0、with_devices(&[])、context关闭KQV/算子卸载；forceGPU重新构建自动设备参数；GPU加载失败使用同一CPU helper；删除重复CUDA策略块。
  - src-tauri/examples/llama_only.rs：同步真实CPU默认及context配置，避免诊断例重复同样错误。
  - src-tauri/examples/translation_device_check.rs（新增）：调用实际TranslateEngine加载/可选--translate，独立后台设备验证。
- evidence: 当前llama-cpp-2/sys 0.1.159默认n_gpu_layers=-1（native函数将负值解释为全部层）；Rust默认参数未覆盖。原代码打印CPU，但未显式指定0层，回退亦如此。

## 后台真实运行（无窗口）

- before: env -u SUBPILOT_LLAMA_GPU cargo run --features cuda --example translation_device_check。应用打印两次CPU，native实际offloaded37/37，CUDA0模型2375.91MiB；/tmp/subpilot-translation-device-before.log。
- 中间实验：只加0层权重仍分配CUDA0计算缓冲606.03MiB，说明仅模型权重CPU并不等于整条推理CPU；/tmp/subpilot-translation-device-after.log。
- after: 显式0层+空GPU设备+禁用KQV/算子卸载，实际offloaded0/37，CPU KV576MiB，CPU compute306.75MiB，没有CUDA计算缓冲。真实翻译The End.→结束了。；/tmp/subpilot-translation-device-cpu-only.log。
- opt-in: SUBPILOT_LLAMA_GPU=1同例--translate，实际37/37、CUDA0模型2375.91MiB/compute301.75MiB，翻译成功；/tmp/subpilot-translation-device-force-gpu.log。
- Node16与引擎5单元通过；cargo build与cargo build --features cuda通过；git diff --check通过；GPU失败回退未人为诱发，路径由独立审查核对。
- 独立Reviewer pass-with-notes，无P0/P1；核对空devices是非null终止数组，native语义为显式不选GPU，不是恢复默认自动选择。

## 因果与边界

- 配置缺陷和额外GPU资源使用已由真实引擎日志证明；“导致这次闪烁”尚未证明。CPU/GPU负载可延长缓冲或影响合成，但缺少同一WSLWebKit、同一视频、同一拖拽位置的无模型/有推理对照。
- Whisper在CUDA构建仍使用GPU。翻译CPU修复不会自动消除所有GPU竞争，CPU推理自身也可争用CPU资源。
- main.js启动就invoke preload_models，ModelCache::preload加载Whisper与翻译；仅播放不运行字幕推理，但不等于完全不加载模型。对照基线必须禁用预载或另用无模型构建。
- Edge复现页的Tauri/AI为空实现且渲染器不同，不能用其正常播放排除桌面模型影响。
- 未改变预载策略或CPU线程数；未启动Tauri桌面，未宣称闪烁已根治。
- pitfalls: 不能以应用自写“CPU”日志证明设备；依赖默认参数可能变更，应结合实际offloaded层数、计算缓冲及真实推理。只把权重设为0层还不够。
- follow-ups: 用户重新启动编译后的程序验证；同桌面环境模型A/B仍待进行。

## 用户澄清：保留高端硬件双GPU推理能力

- 用户质疑是否受CPU注释误导，强调当前机器与5090等强显卡应区别处理；默认CPU不能作为所有硬件的最终策略。
- 再核对实际代码：CUDA构建、SUBPILOT_LLAMA_GPU=1、剩余显存≥GGUF文件大小+1.5GiB三条件同时满足才用GPU；否则CPU。现有阈值仅经验判断，未完整预算Whisper/视频/并发开销。
- 因此当前不是永远CPU，但不自动按显卡选择；大显卡未设置变量仍CPU。应将真实设备配置缺陷与产品默认策略区分，不能因发现CPU日志错误就证明GPU方案不合理或闪烁因果。
- 本轮只解释并记录，未新增自动选择逻辑；自动/CPU/GPU可配置为后续方向，不冒称已实现或已在5090实测。

distilled: 2026-10-15
