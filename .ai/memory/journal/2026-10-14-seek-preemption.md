# seek 抢占式调度 (方案A+B+C) + whisper-rs 上游 bug 修复

- date: 2026-10-14
- intent: 用户批准"拖拽进度条快速响应方案"(抢占中止+空洞回填+动态块大小), 要求实现。
- files:
  - `src-tauri/src/whisper_engine.rs`: `transcribe_clip` 增加 `AbortCheck`(世代号快照)与 `TranscribeError::{Aborted,Fatal}`; 注册 `set_abort_callback_safe`; 中止统一以世代号判定(whisper 返回-6或部分结果都算)。
  - `src-tauri/src/translate.rs`: `translate_batch/generate` 增加 AbortCheck, 逐 token 检查; 约定错误串 `ABORTED`。
  - `src-tauri/src/subtitle.rs`: SubtitleEngine 增 `seek_epoch: Arc<AtomicU64>`(每次 start 重置); `seek_notify` 改用覆盖账本判定+世代号+1; `SubtitleStore` 增 `covered: Vec<(f64,f64)>` 合并账本 + `add_covered/covers/first_gap`; 本地 `run_asr` 重写: 抢占丢弃半成品块(不登记覆盖)→ 取重启点; 线性到头后回填最早空洞, 无缝才算 asr_done; 动态块大小(重启后 12s→30s→领先≥120s 用 60s); `run_translation` 增热批(seek 后首批 2 条)+ABORTED 立即回池不睡。SRT 缓存载入视为全覆盖。
  - `third_party/whisper-rs/` (新增 vendored): **修复上游 0.16.0 `set_abort_callback_safe` 双重装箱 bug**; `[patch.crates-io]` 接入。
  - `src-tauri/examples/seek_preempt_check.rs`: 抢占回归测试。
- data: smoke.16k.wav (52s), RTX 4060。
- validation(全部无界面):
  - cbtest 矩阵: 无回调 OK / 恒false OK / 恒true → -6 正确中止 → 回调机制本身正常;
  - 修复前 flip 模式: 回调 0.5s 读到"已翻转"但 epoch_after=0 → 读到垃圾内存, 实锤上游 bug;
  - 修复后 flip: 回调正确返回 false×N → 2s 翻转 → true → -6 于 2.0s, epoch_after=1;
  - seek_preempt_check: 0.3s 翻转 → **0.49s 返回 Aborted**(整块识别需 1.1s)。
- upstream-bug 细节(重要, 换版本要复验): whisper-rs `set_abort_callback_safe` 把闭包 `Box::new(closure) as Box<dyn>` 再 `Box::new` 双重装箱, 却用 `trampoline::<F>` 按原闭包类型解引用 — 非零捕获闭包读 Box<dyn> 的 (data,vtable) 头部当数据用; ZST 闭包(如 `|| false`)碰巧无害, 这就是上游没炸出来的原因。修复=单层 `Box::into_raw(Box::new(closure))`。
- app-verification-limit: 应用级拖拽体验未实测(用户要求不要自动弹窗); 引擎级已验证。dev 启动遗留 vite 占用 1430 端口问题已清理(pkill vite)。
- design-notes: 字幕顺序=按时间 BTreeMap 存储, 与识别/翻译完成顺序无关(结构性保证); 直播/在线分段模式不参与回填(无法回头拉流), 世代号仅用于本地文件模式。

## 追记: 拖拽卡死根因修复 (对比 Python 仓库 ceoifung/subpilot)
- 现象: m3u8 拖拽整个界面卡死; 本地拖拽 seek 后画面不恢复。
- Python 端对比结论(engine.py): ①翻译默认 CPU("8GB 显存留给识别和视频解码"), GPU 需 XIANSHENG_LLAMA_GPU=1; ②seek 不打断推理 — faster-whisper 段生成器天然按段中断, 无 abort 回调。
- Rust 修复: translate.rs 默认 CPU(SUBPILOT_LLAMA_GPU=1 强制, CPU 线程=cpu-2 clamp[4,32], GPU 时 8); 用户验证不再卡死。
- whisper abort→context 复用无头回归: 中止后两次完整识别 1.1s/0.8s 正常(排除 abort 中毒)。
- seek_notify 对 URL 模式跳过(无法回拉, 不做无谓抢占)。
- m3u8 seek 后画面停滞: hls.js 加固 — fatal 错误分级自愈(NETWORK→startLoad, MEDIA→recoverMediaError), waiting/stalled 4s 看门狗: 当前点无缓冲数据→startLoad(currentTime)。点播 m3u8 本身支持 seek, 只有直播不能回跳。

distilled: 2026-10-15
