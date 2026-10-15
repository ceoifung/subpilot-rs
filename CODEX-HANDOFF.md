# Codex 交接:m3u8 拖拽闪烁问题

> 日期 2026-10-15 · 分支 main(基线 fd81bdc 之后全部改动**已暂存未提交**,共 831 新增 + 18 修改)
> 项目记忆在 `.ai/`(路由入口 `.ai/index/code-map.md`,当前状态 `.ai/memory/active.md`)

## 你要解决的唯一问题

**点播 m3u8 视频拖拽进度条时,画面闪烁(新旧帧交替)。**

- 复现:应用顶栏地址框输入下面的本地流地址,播放后来回拖进度条
- 本地测试流(已搭好,排除网络变量):`http://127.0.0.1:8765/sintel/index.m3u8`
  - 服务器:`python3 /home/ceoifung/ai-work/test-videos/hls/serve.py`(127.0.0.1:8765,带 CORS)
  - 素材:Sintel 预告片循环 6 次 = 312s,51 段 TS × 6s

## 根因(已定位,不用再查)

WebKitGTK 的 MSE/GStreamer 后端在 seek 冲洗(seek flush)期间,旧的已解码帧仍会被推给渲染器,与新位置的帧交替上屏。**JS 层无法阻止此行为。**

已试过并失败的两种缓解(代码在 `src/main.js`,可以保留也可以删):

1. 半透明遮罩盖在视频上 → 闪烁隐约透出,用户不满意
2. seek 期间 `video.style.visibility='hidden'` 蒙面 + seeked 后两帧 rAF 恢复 → 变成黑屏闪,用户仍不满意("不能完全避免交替帧吗")

## 推荐方案(已做可行性验证,照此实施)

**点播 m3u8 → 后端转存 MP4 → 原生播放(与本地文件同路径)。** 原生播放路径(非 MSE)的 seek 用户已验证完全不闪。

可行性验证结果(shell 实测):
```
ffmpeg -reconnect 1 -reconnect_streamed 1 -i http://127.0.0.1:8765/sintel/index.m3u8 \
  -c copy -movflags +faststart out.mp4
# → 22MB / 312.04s 时长正确,本地流瞬间完成
ffprobe -v error -show_entries format=duration -of csv=p=0 <m3u8地址>
# → 点播返回数值(312.04);直播返回 N/A 或空 —— 这就是直播/点播判据
```

实施要点:

1. **直播判定**:`prepare_online_video(url)` 先 ffprobe m3u8 的 duration;有数值=点播,进转存流程;N/A=直播,前端保留现有 hls.js + `run_asr_segmented` 路径不动。
2. **转存**:`ffmpeg -y -reconnect 1 -reconnect_streamed 1 -reconnect_delay_max 5 -i <url> -c copy -movflags +faststart <data_dir>/cache/<stem>.<hash>.mp4`,`<hash>` 复用 `src-tauri/src/audio.rs` 里 `cache_stem()` 的 URL 哈希逻辑(改 pub)。完成 后写 `<mp4>.done` 标记;已有 `.done` 直接秒开。
3. **进度**:ffmpeg 加 `-progress pipe:1 -nostats`,后台线程解析 `out_time_ms` / 总时长 → 百分比;AppState 加个 `PrepareState { url, progress: f32, done: bool, path: String, error: Option<String> }`,命令 `prepare_online_video` + `get_prepare_status`,前端轮询(500ms)显示"正在转存 xx%"(可复用现有 `videoLoading` 遮罩,文案换掉)。
4. **转存完成后**:前端 `video.src = await invoke('get_media_url', { path: mp4路径 })`(media_server 现成支持 Range/seek),引擎 `start_subtitle_engine` 直接传 **mp4 本地路径** → 自动走既有本地识别管线(extract_audio_16k 整轨抽取 + 追赶式分块 + seek 抢占),这条链路全部现成且稳定。
5. **注意**:ffmpeg 转存进程要在引擎 stop/换视频时 kill(参考 `audio.rs` SegmentedExtractor 的 kill 模式);Windows 构建记得 CREATE_NO_WINDOW。

## 相关现状(不要动 / 不要回退)

当天已完成的修复,均已验证,**提交时一起进 v0.2.0**:

- ggml 双库符号隔离(third_party 两个 fork:whisper-rs-sys 词法+objcopy、whisper-rs abort 回调装箱 bug);Linux 严格链接,Windows /FORCE:MULTIPLE
- 翻译默认 CPU(`SUBPILOT_LLAMA_GPU=1` 强制 GPU,CPU 线程=核数-2)——拖拽卡死的修复,用户已验证
- whisper DTW token 时间戳(修字幕提前)、seek 世代号抢占(whisper abort 回调,已复测 abort 后 context 复用无残留)、识别节流巡航(领先>180s 停车)
- hls.js 接入(直播/点播现有路径,含错误重试上限 3/2 + seek 看门狗 2 次)
- 语言弹窗/配置文件化(settings.json)/导出另存为/URL 输入框/欢迎语
- 版本号已 bump 0.2.0(Cargo.toml/tauri.conf.json/package.json),lock 已更新

## 构建与验证约定

```bash
source /tmp/gpu-env.sh && cd src-tauri && cargo build --features cuda   # GPU 严格链接
cargo build                                                             # CPU 严格链接
cd .. && npx vite build                                                 # 前端
# 应用启动(用户自己启动,你不要启动):
#   /home/ceoifung/localdev/run-subpilot-main-gpu.sh
```

- **禁止自动启动应用窗口**(用户明确要求,logs 里留了记录);引擎级验证用 `src-tauri/examples/` 下的例子(whisper_only / llama_only / joint_gpu_smoke / seek_preempt_check),全部无头
- 硬约束:严禁恢复 Linux 的 `--allow-multiple-definition`(见 `.ai/memory/journal/2026-10-14-main-gpu-audit.md`)
- 代码注释用中文

## 验收标准

1. 本地流 `http://127.0.0.1:8765/sintel/index.m3u8`:回车 → 转存进度 → 播放;反复拖进度条**画面零闪烁**(与拖本地 mp4 体验一致);字幕识别+翻译正常;二次打开秒开(缓存命中)
2. 直播流判定正确(可用 `https://cph-p2p-msl.akamaized.net/hls/live/2000341/test/master.m3u8` 验证,不走转存)
3. 两种构建(cargo build / --features cuda)+ vite build 全绿
4. 完成后:更新 `.ai/memory/active.md`,并在 `.ai/memory/journal/` 加一条记录(格式参考现有文件);用户验证通过后打 tag `v0.2.0` 推送(触发公开仓库自动构建发版,流程见 `.github/workflows/build-trigger.yml`)
