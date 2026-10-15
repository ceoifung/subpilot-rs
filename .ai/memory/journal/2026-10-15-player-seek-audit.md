# m3u8 拖拽闪烁与播放器状态独立分析

- date: 2026-10-15（Asia/Shanghai）
- intent: 用户不信任 CODEX-HANDOFF.md，要求先分析本地 m3u8 拖拽闪烁及播放器逻辑，不先实施交接方案。
- files: 定向检查 src/main.js、index.html、src/style.css、src-tauri/src/{main,subtitle,audio,paths}.rs；业务代码未修改。
- context: main / fd81bdc；既有大量暂存变更，main.js/index.html/style.css/subtitle.rs 另有未暂存变更，交接所称“全部暂存”不准确。禁止自动启动应用窗口。
- data: http://127.0.0.1:8765/sintel/index.m3u8 实际可访问；ENDLIST，51 段，TARGETDURATION=12，ffprobe duration=312.041668s，H.264/AAC，起始时间1.483333。段长并非交接所述每段6秒（首段9.333333秒）。环境安装 WebKitGTK 2.52.6、GStreamer 1.24.2；hls.js 1.7.3。
- validation: 提取当前源码事件处理器，在 Node vm 中以媒体/定时器桩执行；无头测试脚本 /tmp/subpilot-player-audit.cjs，仅为本次分析实验，不代表浏览器视频渲染复现。
- pitfalls: 交接把“旧帧进入渲染队列、JS无解”写成确定根因，但未提供逐帧媒体时间、实际播放分支或最小复现对照；不应据此直接更换播放架构。

## 与闪烁直接相关的已确认代码问题

1. main.js:208-224 每次 seeking 立即 visibility:hidden，seeked 后两次 rAF、playing、每秒定时器又可分别恢复 visible。画面主动消失/出现，黑闪是这条路径本身会引入的结果，本地 MP4 同样受影响；这不证明原始新旧帧交替也完全由此造成。
2. main.js:438-452 1.5秒超时无条件执行 resume，未确认 video.seeking/目标/会话。桩测试确认 seeking=true 时仍调用 play；拖拽后用户主动暂停，也会被旧超时重新播放。
3. wasPlayingBeforeDrag 为全局状态。第一次 seek 尚未恢复播放就第二次拖拽，第二次 pointerdown 读取 paused=true，覆盖最初播放意图；桩测试最终维持暂停。
4. pointerdown 暂停视频与处理，只有 change 收尾；无 pointerup/pointercancel/失焦清理。按下但值未改变或操作取消时可能没有 change，视频/识别保持暂停，seeking 标记不清。
5. 两次 rAF 只与页面刷新相关，不能证明新目标视频帧已经呈现。playing 揭面也不验证目标。需要媒体帧时间/目标/会话一致性证据。

## 播放器整体逻辑问题

- loadVideo:348-405 无请求世代或取消机制；异步 get_media_url、语言弹窗、引擎返回、字幕查询可能跨会话。askLanguages 取消旧 Promise 后旧 loadVideo 仍按“仅播放”继续加载旧源。
- 仅播放分支:379-382 不停止旧引擎，后端也未注册停止字幕命令；B视频可能继续显示A字幕、导出A字幕，旧识别继续占用计算。
- subtitle.rs:553-590 新会话替换多数状态但继续共用 paused/playhead；旧拖拽留下的暂停状态和旧播放位置会污染新会话。
- subtitle.rs:701-718 对所有 HTTP(S) URL 的 seek_notify 提前 return；775-778 所有 URL 都按线性分段识别，点播也不能优先识别跳转区域。这是实现限制，不能解释为协议无法回拉。
- 快进/后退按钮:419-420、键盘:716-717 直接改 currentTime，只有进度条调用 seek_notify；相同跳转方式对字幕调度的语义不同。
- 原生HLS/MSE选择:129-131 只要 canPlayType 非空就原生播放，无加载失败后转MSE机制；实际运行选择哪条路径尚未记录，不能直接归咎MSE。
- HLS网络重试:149 用全局 hlsPlayer，换源后旧定时器可能 startLoad 新实例；destroyHls 未清相关定时器。
- 直播/未知时长控制:441、459 仅判 duration 真值；Infinity 会进入百分比seek，未基于 seekable 的实际窗口设计直播拖动。
- 字幕两线程确实并行；set_processing_paused 仅在块/批之间检查，并不立即暂停正在进行的推理；URL识别 abort=None，不可据此承诺拖动时立即释放CPU/GPU。

## 对交接方案的评价与建议顺序

- 转存MP4能绕过HLS/MSE路径，但不是目前已证明的唯一修法；完整下载+faststart会延迟首播并占磁盘，网络慢/长视频时本地22MB样例的速度没有代表性。仍沿用当前前端时，主动隐藏/超时竞态不会消失。
- HLS点播/直播分类应解析选定媒体清单的 ENDLIST/PLAYLIST-TYPE，并处理主清单；ffprobe duration只能辅助，探测失败应为未知而非直接当直播。参考 RFC8216 §4.3.3.4/5。
- 先统一播放会话与seek状态：取消旧回调，保留播放意图，结束/取消拖动必清暂停，所有跳转入口共享调度，换源即停止旧字幕并清理UI。
- 再对照测试：同一流、仅播放/启用AI、原生HLS/MSE、缓冲内/外seek；记录 seeking/seeked/playing/currentTime/目标/帧媒体时间/HLS错误和恢复事件。
- 只有修正前端状态后最小MSE播放器仍在同环境呈现时间倒退/旧帧，才能加强WebKit/GStreamer缺陷结论；再决定MP4兼容模式或后端升级。
- follow-ups: 当前完成分析，不改业务代码、不构建、不发版；应用内闪烁未亲自重现，精确底层根因仍待上述对照证据。

参考：
- https://datatracker.ietf.org/doc/html/rfc8216#section-4.3.3.4
- https://html.spec.whatwg.org/multipage/media.html
- https://hlsjs.video-dev.org/api-docs/hls.js.hls.startload
- https://hlsjs.video-dev.org/api-docs/hls.js.hls.recovermediaerror

## 后端补充审查

- audio.rs:106-109 同URL使用固定分段目录，每次启动删除；subtitle.rs:646-657 只发停止标记后后台收尾。快速重开或批量与播放器并行时旧ffmpeg可能尚未退出，目录/同名块存在争用。
- SegmentedExtractor 无 Drop；subtitle.rs:937 spawn后，940模型加载错误、983-985识别错误用 ? 返回绕过kill，可能留下ffmpeg；已消费块也未删除，长直播磁盘持续增长。
- 直播播放与识别分别由浏览器和ffmpeg独立拉流；后端用k×30秒，没有映射到浏览器播放媒体时间/序列。缺少同步是代码事实，实际偏移需实测。

distilled: 2026-10-15
