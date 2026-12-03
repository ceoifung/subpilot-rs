# 应用体验修复轮: 字幕提前/单词黏连/语言弹窗记忆/配置文件化

- date: 2026-10-14
- intent: 用户实测 GPU 修复版后反馈四问题: ①字幕比说话早 ②英文单词黏连 ③弹窗要"下次不再询问" ④弹窗未关不要播放; 追加要求语言偏好落配置文件, 并询问播放列表存储方式。
- files:
  - `src-tauri/src/whisper_engine.rs`: ctx 启用 DTW(LargeV3Turbo 预设, 与 flash_attn 互斥); 新增 `dtw_segment_bounds` 从 token 的 t_dtw 聚合段边界(t_dtw 全 0 回退原始段时间戳, 末尾+0.5s 补词长)。
  - `src-tauri/src/subtitle.rs`: `split_parts` joiner 按切分方式决定(空格切必须空格拼回, 否则拉丁文黏连); 硬切仅用于无空格 CJK 文本。
  - `src-tauri/src/audio.rs`: wav 缓存键=文件名+路径/大小/mtime 哈希(原来只按文件名, 同名视频串旧音轨)。
  - `src-tauri/src/main.rs`: `AppSettings`(ask_language/source_lang/target_lang) + `get_settings`/`set_settings` 命令, 存 `data_dir()/settings.json`。
  - `src/main.js`/`index.html`/`style.css`: 语言偏好全部走后端配置(弃 localStorage); 弹窗加"记住选择"; 顶栏"每次询问语言"镜像开关; 顶栏语言修改即落盘; 播放移到弹窗关闭后。
  - `src-tauri/examples/whisper_only.rs`: 打印原始+DTW 双时间戳(验证工具)。
- data: 同前轮(RTX 4060 8GB, sintel_trailer 16k wav)。
- validation: DTW 验证 — 原始段时间 0.00-14.22 vs DTW 12.34-15.20; Sintel 预告片前 ~12s 是配乐(能量检测 1.75s 起有声音=环境音非台词), DTW 与真实台词时间吻合, 原始时间戳把片头静音+配乐全并入首句=字幕提前 12s 的元凶。app+前端构建通过, dev 运行正常。
- key-finding: whisper.cpp 的 DTW 只写 token 级 t_dtw, 不更新段级 t0/t1 — 必须自己在 Rust 侧聚合(whisper.cpp whisper.cpp:8802 只设置 tok->t_dtw)。能量检测(silencedetect)只能测"有声音", 不能当台词 ground truth。
- playlist-answer: 播放列表本就是文件持久化 `~/.local/share/subpilot/playlist.json`(main.rs read/write_playlist); settings.json 与之同目录。
- pitfalls:
  - 段级时间戳在音乐/静音开场会整体前移+拉伸, 是 whisper 已知行为; DTW 预设必须匹配模型(turbo 用 LargeV3Turbo), 换模型要同步改。
  - split_parts 这种"切了再拼"的工具函数, 切分方式与拼接分隔符必须成对出现, 拉丁文/CJK 行为不同。
- follow-ups: split_parts 无单元测试(建议补 tests/); subDelay 同步偏移未持久化; 弹窗"仅播放"后顶栏改语言不会自动补启动引擎。

## 追记 (同日): 桌面端空状态欢迎语
- index.html + style.css: dropHint 改为 splash(🎬 + "让每一段视频，都听得懂"(与 Android 端同款) + 副行"本地播放 · AI 双语字幕 · 支持在线视频与直播" + 操作引导), 入场动画, has-video 即隐藏。slogan 字符串在 index.html splash-slogan 一处, 方便日后换文案。
- distilled: 2026-12-02
