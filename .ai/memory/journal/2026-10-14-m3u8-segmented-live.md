# m3u8/直播流分段识别 + 识别翻译并行性确认

- date: 2026-10-14
- intent: 用户问 ①为什么不支持 m3u8(分段式流很常见)能否改 ②识别和翻译是否并行。
- files:
  - `src-tauri/src/audio.rs`: 新增 `SegmentedExtractor`(ffmpeg `-f segment -segment_time 30` 边下边切 16k wav 块); `cache_stem` 抽出复用; `read_wav_16k` 开放 pub。
  - `src-tauri/src/subtitle.rs`: `run_asr` 对 http(s) 输入改走 `run_asr_segmented`(逐块识别, 时间轴=块号×30s+块内 DTW 时间; 块 k+1 出现=k 已封口; 流结束收尾; 0 块即失败报"地址无法访问或不含音轨"); 分段模式丢弃 seek 重启请求(无法回头拉流)。
  - `src/main.js`/`index.html`: 提示文案改为支持直链/m3u8/直播。
- validation: mux.dev 测试 m3u8 → 25s 内产出 5 个完整 30s 块; c00000.wav 喂 whisper 识别正常(DTW 6.78-12.88 "*sad music*", Big Buck Bunny 开头, 正确)。cuda 构建+vite 通过。
- parallel-answer: **识别与翻译是并行的** — start() 起两个线程: run_asr(识别)与 run_translation(翻译); 翻译线程轮询字幕池, 每批取 4 条"离播放位置最近"的未译条目, 识别每落一条/一块就立即被翻译线程拿走, 不等全部识别完; 前文译文作为后续批次上下文保持术语一致。
- design-notes:
  - 直播流字幕延迟 ≈ 1 个分段(30s)+识别耗时; 想更低延迟可减 SEGMENT_SEC(切词风险增大)。
  - m3u8 播放端依赖 WebKitGTK/GStreamer 的 HLS demux; 抽取端 ffmpeg 原生支持, 若用户反馈播放黑屏而字幕在出, 即播放端插件缺失, 需 media_server 加 m3u8 代理(后续项)。
  - 分段抽取每次打开重新拉流(直播内容在变), 不复用旧块; 本地文件仍走整轨抽取+wav 缓存。
- follow-ups: m3u8 播放兼容性(WebKitGTK HLS)未实测用户环境; 直播回跳(seek 已播区域)不支持; SEGMENT_SEC 可做配置项。

## 追记 (同日): 播放端 hls.js + GPU 节流巡航
- 用户实测 m3u8: 抽取/翻译正常但视频不播 — 本机 GStreamer 有 libgsthls.so 但播不出(缺配套), 弃用原生路线。
- 前端接 hls.js (MSE): loadVideo 对 .m3u8 优先 canPlayType 原生→回退 Hls.isSupported(); attachRemoteSource/destroyHls; 三个测试流 CORS 已验证放行(* 或回显)。
- 用户反馈"识别翻译阻塞播放体感差": 根因=持续满载 CUDA 挤占 WSLg 视频合成(视频软解但合成走 GPU)。
- 节流巡航(run_asr + run_asr_segmented): 领先 playhead >180s 停车待命(2s 轮询), 60-180s 每块歇 800ms, ≤60s 全速(仅 120ms 间隔); 回填模式(补已看过区域, since_restart>0)固定 3s/块慢速; 刚 seek 豁免慢速。

distilled: 2026-10-15
