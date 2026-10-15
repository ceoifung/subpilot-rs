# 播放器seek与会话修复（首轮）

- date: 2026-10-15（Asia/Shanghai）
- intent: 用户要求按独立分析记录依次修复，并明确测试只在后台模拟，禁止启动界面。
- context: main/fd81bdc；保留既有暂存/未暂存修改；本次未提交、未发版；改前快照在/tmp/subpilot-player-before。
- files:
  - src/player-controller.mjs（新增）：播放意图、拖拽取消、seek目标、媒体帧确认和换源取消。
  - src/main.js、src/style.css、index.html：移除隐藏video与1.5秒强播；保留上一帧画布；统一跳转入口、直播seekable窗口、会话编号、HLS实例绑定重试及原生清单分类。
  - src-tauri/src/main.rs：新增stop_subtitle_engine/set_stream_info；播放相关命令校验会话，拒绝旧请求。
  - src-tauri/src/subtitle.rs：会话独立paused/playhead；stop/暂停也抢占推理；URL点播目标重拉、覆盖区间回填及模式就绪发布顺序。
  - src-tauri/src/audio.rs：准确-ss、可限长-t、独立抽取目录、Drop终止/等待子进程/删除目录、抽取失败和积压检查。
  - tests/player-controller.test.mjs、tests/player-session.test.mjs、src-tauri/tests/media_pipeline.rs（新增）：无界面回归入口；subtitle.rs另有5项单元测试。
- data: 用户本地312.041668秒Sintel HLS、H.264/AAC；真实ffmpeg抽取验证0..45秒窗口与280秒起跳尾部。

## 已完成

1. seek不再主动把video隐藏，不用无条件超时恢复播放；保留拖动前播放意图。
2. pointerup/change去重；无变更、取消、失焦、失去捕获都会解除后台暂停。
3. seek时保持上一帧；媒体帧回调每次核对当前帧时间与当前目标，seeked确认后才撤冻结；无该API的环境使用有数据的seeked回退。
4. 选择新视频即停止旧引擎并清字幕；前后端检查会话，旧地址/弹窗/字幕/IPC结果不能污染新视频；HLS重试绑定实例并清定时器。
5. HLS以清单ENDLIST/live能力决定点播；原生fallback有主清单/相对URL/重定向解析。未知清单保守顺序处理，不能据ffprobe失败当直播。
6. 点播抽取只覆盖下一个未识别窗口，最多180秒；seek先目标后回填空洞，已识别段不会重复识别。
7. 分段由实际PCM采样长度累积时间；消费后删除，Drop覆盖错误退出，快速同源重开目录不争用。
8. 直播/未知源的抽取积压超过128MB时明确停止并清理；点播窗口约5.8MB，不因正常长片触发该上限。
9. 终止HLS错误停止字幕；可恢复HLS媒体错误保留播放意图，避免视频error事件抢先重置。

## 验证（全部无界面）

- node --test tests/*.test.mjs：16/16通过，包含目标帧→旧帧→seeked、暂停seek后再播放、连拖、取消、换源/旧弹窗迟到、原生清单分类。
- source /tmp/gpu-env.sh && cd src-tauri && cargo test --features cuda --bin subpilot：5通过；2项HTTP测试默认ignore，不依赖外部服务运行普通unit。
- rustc --edition 2021 --test src-tauri/tests/media_pipeline.rs -o /tmp/subpilot-media-tests && /tmp/subpilot-media-tests --ignored --nocapture：2/2通过；真实本地HLS，验证45秒窗、280秒尾部、同源独立目录、运行中子进程drop回收。
- npm run build、cargo build --features cuda、cargo build：均通过；未改变ggml隔离/链接策略。
- git diff --check：本次相关文件通过。
- 独立Reviewer两轮发现并修正帧匹配锁存、VOD重复回填、长片积压、原生分类、模式发布竞态、迟到播放意图；最终pass-with-notes。

## 边界与后续

- 未启动任何播放器或浏览器窗口。模拟帧事件和后台真实抽取不等于WebKit画面逐帧验收，不能据此宣称“零闪烁”。
- 未重新跑完整真实Whisper+翻译端到端；本次引擎状态与覆盖调度由单元测试验证，CUDA/CPU为链接构建验证。
- 直播仍由浏览器/ffmpeg独立拉流，精确媒体零点/PTS映射未完成；这与本次用户给出的点播拖拽问题分开跟踪。
- 原生HLS主清单保守选首个variant，CORS不允许读清单时只能顺序识别，尚无多音轨/ABR映射保证。
- 无requestVideoFrameCallback的环境回退只能证明seeked与数据就绪，不能证明真实合成帧时间。
- pitfalls: 初稿用帧到达锁存无法防之后旧帧；回填不限定终点会重复字幕；模式就绪发布必须晚于能力写入。均有对应回归或审核修正。
- decision-links: D-005。
- follow-ups: 如用户在真实WebKit仍见交替帧，收集媒体帧时间与同环境最小对照，再决定兼容播放路径；直播精确时间映射另行实现。

distilled: 2026-10-15
