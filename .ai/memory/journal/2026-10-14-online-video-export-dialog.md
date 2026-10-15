# 在线视频播放 + 导出另存为对话框

- date: 2026-10-14
- intent: 用户要求 ①输入在线视频流地址边播边识别翻译 ②导出字幕弹保存对话框(原来静默写缓存目录, 用户不知道文件在哪)。
- files:
  - `src/main.js`: 顶栏新增 URL 输入框(回车播放); loadVideo 自动识别 http(s) 直链(浏览器直连播放, 不经媒体服务器); 导出改为 get_srt_content + save() 另存为对话框 + write_text_file。
  - `index.html`/`src/style.css`: url-input 输入框(focus 展开)。
  - `src-tauri/src/paths.rs`: srt_cache_path 支持 URL → data_dir/srt/<stem>.<hash>.xs.srt。
  - `src-tauri/src/audio.rs`: URL 输入加 ffmpeg -reconnect 系列(断线重连)。
  - `src-tauri/src/subtitle.rs`: SubtitleStore.srt_text() 抽出(save_srt 复用), 引擎新增 srt_text()。
  - `src-tauri/src/main.rs`: get_srt_content / write_text_file 命令。
  - `src-tauri/capabilities/default.json`: 补 dialog:allow-save。
- data: w3.org sintel trailer mp4 作为在线流测试源。
- validation: ffmpeg URL 抽取实测 51.9s 音频完整(与本地文件抽取一致); cuda 构建+vite 通过; dev 重启正常。
- design-notes:
  - 在线"边播边识别"=VOD 直链追赶式: 后台 ffmpeg 拉全音轨 → 既有 60s 分块追赶流水线照常工作; 播放由浏览器直连 URL(无 CORS 需求, 不用 media_server)。
  - m3u8/HLS 直播流未支持: 无限流会让整轨抽取永不结束(表现为一直无字幕); 如需真直播要做增量分片抽取, 属后续大项。
  - 导出对话框默认文件名=视频名(在线视频取 URL 末段); write_text_file 自建父目录。
- follow-ups: 真直播流(增量抽取)未做; URL 播放的 seek_notify 在 ASR 水位外仍可触发重启识别(行为同本地); 导出后缓存仍写 srt_cache_path(再打开秒出)。

distilled: 2026-10-15
