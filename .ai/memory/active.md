# Active Context（当前工作焦点）

- last-updated: 2026-10-15（Asia/Shanghai）
- browser-current: 用户授权打开网页真实播放/拖拽；已新增浏览器复现页复用实际main.js/Hls/控制器/CSS，Edge原始流三次拖拽和旧遮罩同帧对照完成。
- browser-status: browser-tested-in-Edge；原始流各一次seek/seeked，采样帧递增；慢速对照直接确认旧遮罩整幅压暗。未完整复现原始流“两次闪”，未验收WSLWebKit。
- browser-repro: http://127.0.0.1:5173/player-repro；测试服务由node tests/browser/repro-server.mjs运行（本次exec会话29673），保留页面且视频已暂停；Tauri/AI为空后端，不占17430。
- current: 在原生 Windows 环境验证 SubPilot 开发启动路径，定位并处理实际构建阻塞。
- status: in-progress；用户已授权安装 LLVM/Clang；Windows MSVC 与 Vite 正常，Tauri 首次构建因 Whisper/llama bindgen 找不到 libclang.dll 退出。
- next: 安装 LLVM，配置 LIBCLANG_PATH 后重试 CPU 版 Windows Tauri 启动。
- open-questions: 此机器没有应用模型和仓库 ffmpeg，验证启动窗口与完整媒体识别需依赖下载模型/安装 ffmpeg。
- startup: 2026-10-15已将Vite/Tauri开发端口1430改为17430；1430落在Windows保留范围1349..1448，WSL镜像网络bind失败。后台Vite HTTP200并关闭，无窗口/无残留。
- context: 修复均在 main 工作区**未提交**；基线 fd81bdc。
- seek-preempt: 拖动暂停/stop/seek均递增epoch中止当前推理；本地和URL点播优先目标，URL点播按未覆盖窗口回填，后一次已覆盖seek也取消旧待处理目标。
- no-gui-rule: 不自动启动Tauri桌面窗口；2026-10-15用户明确授权打开网页做真实播放/拖拽，浏览器操作可以进行。AI引擎仍无界面验证。
- online-video: HLS优先hls.js/MSE，原生fallback解析主清单和ENDLIST；点播最多180秒窗口/30秒WAV，按实际采样累积时间；直播顺序识别且有积压上限，精确浏览器/ffmpeg时间零点尚未统一。
- player-validation: 现Node30/Rust12项通过；此前显式本地HLS2项通过；Vite、CPU/CUDA构建通过。当前任务无UI测试，真实画面零闪仍未验收。
- fix-summary: ①符号隔离=fork whisper-rs-sys(源码改名+objcopy 按 DWARF 定义位置分类); 严格链接。②字幕提前=DTW token 时间戳聚合段边界(注意: whisper.cpp DTW 只写 t_dtw 不改段 t0/t1); ③黏连=split_parts joiner 成对; ④wav 缓存键加路径/大小/mtime; ⑤语言偏好落 `~/.local/share/subpilot/settings.json`(get/set_settings 命令), 播放列表同目录 playlist.json。
- validation: joint_gpu_smoke 同进程 whisper CUDA(sintel 台词识别) + llama CUDA("The End"→"结局", 42 tok/s)；nm 抽查 ggml_flash_attn_ext 与 wsp_ggml_flash_attn_ext 并存；CPU 构建回归通过。
- known-issue(fixed): 打开视频触发 GGML_ASSERT(a->op == GGML_OP_FLASH_ATTN_EXT) 卡死 — 已修复，详见 `2026-10-14-ggml-isolation-cuda-fix.md`（三次迭代教训：未定义引用要一并改名；std/CUB 弱实例不可改名；按定义位置分类是终案）。
- known-issue(open): 下载错误未反馈、模型存在性校验不足（仅is_file）；关闭后重弹已于2026-11-30修复。
- gpu-policy: 默认auto整体估算Whisper×1.5+1GiB、翻译+1.5GiB及播放2GiB，受限优先ASR；CPU两者CPU，GPU尝试两者，查运行时设备/预检state与context，初始化失败CPU回退。应用由设置选择，旧环境变量仅诊断例。
- gpu-validation: 当前机器auto=GPU/CPU，cpu=CPU/CPU，gpu=GPU/GPU；CUDA_VISIBLE_DEVICES=-1下GPU模式CPU/CPU且有注记，真实30秒ASR/翻译成功。强卡30GiB仅策略测试，未5090实测。
- ui-behavior: (2026-11-30起) 语言选择弹窗与“每次询问语言”已移除，打开视频直接用字幕设置语言; 偏好落 settings.json; "仅播放"可跳过引擎; 空状态欢迎语=「闻弦歌 · 知雅意」(衬线+宽字距) + 副行"把世界读给你听 · 本地 AI 双语字幕"。
- verification-limit: 手机轻量实时档未验证；Windows MSVC+CUDA 未实测（objcopy 需换 llvm 工具链）；release 全量 -g 体积增大需发版 strip。
- pending: 提交本次修复；android 分支可回合并 objcopy 增强（其构建无 objcopy 兜底）。
- release-v0.2.0: **已发布完成 (2026-10-16)**。四资产: CPU deb 6.6MB / CPU exe 50.8MB / GPU deb 627.9MB / GPU exe 407.6MB; Release 说明已写; rc1-rc3 Release 已清理。自检终值: PTX 阶梯 61/75/80×269+90×378 两侧齐全、89-SASS、fatbin 918M。GPU 628MB = 现代卡可用 CUDA 地板 (llama 新 ggml 单侧 617MB); v0.1.2 的 359MB 是 sm_52-only 意外、新卡不可用。再瘦身选项: cuda-whisper 单侧 GPU 变体 (v0.2.1)。发版全程见 journal/2026-10-15-gpu-fatbin-slim.md。
- pub-readme: 中英双语已上线(README.md/README.en.md, pub 55bd8f7+5c1cf70); 待补首屏截图/GIF, 用户素材到位后替换 hero 下方占位。
- ci-release-lessons: CUDAARCHS 需 cmake≥3.28 且仅首次检测时读 (pub workflow 已装 PyPI cmake + 构建前清 sys 库 CMakeCache + fatbin 自检进日志); job 级取消无 API, workflow_dispatch 有 only=linux-gpu 单路开关; 本机 grep=ugrep 与 CI GNU grep 行为不同, 二进制取证用 python; rc1-rc3 三个 Release 发布后需清理。
- preserved-work: Android 改动位于分支 android / 7cc05b7 及 stash `3409b7b4e590055205499059045a214264fb7d2f`，名称 `android-mobile-realtime-wip-before-main-review-2026-10-14`；未合入 main。
- branch-caution: 不要自动 apply/pop 该 stash；切回 android 并核对工作区后，按用户当前任务恢复。
- local-runtime: WSL GPU 环境 `/tmp/gpu-env.sh`（本次会话生成, CUDA 12.4 local toolkit + pkg-config 前缀）；原脚本 `/home/ceoifung/localdev/run-subpilot-main-gpu.sh`；最新日志 `/home/ceoifung/ai-work/logs/main-cuda-dev-fix.log`。
- smoke-cmd: `source /tmp/gpu-env.sh && cd src-tauri && cargo run --features cuda --example joint_gpu_smoke -- /tmp/smoke.16k.wav`（wav 由 ffmpeg 从测试视频抽取, 已在 /tmp）。
- android-kotlin: 新私有仓 ceoifung/subpilot-android (~/ai-work/subpilot-android) 2026-10-16 M0 脚手架已推送。栈: Compose+Media3 1.10.1(音频抽头旁路抽16k PCM)+sherpa-onnx 1.13.8(Whisper int8 CPU,AAR走GitHub Release不在Maven)。分工与桌面相反: 识别CPU/翻译GPU(MediaPipe LlmInference预留, GPU档位UI已留)。下一步: 真机跑通 M0.5, sherpa Kotlin API 签名按1.13.8对齐(只需改AsrEngine.kt); 模型=sherpa asr-models的whisper large-v3-turbo onnx包。旧 Tauri android 分支(7cc05b7)此路线不再需要。
- android-kotlin-m1: **whisper.cpp 真机识别全链路跑通 (2026-10-21)**。字幕上屏截屏实锤。终态配置: 官方示例构建结构(FetchContent 静态编入+BUILD_SHARED_LIBS OFF+CMAKE_BUILD_TYPE Release) / whisper.cpp v1.7.4 vendor / turbo q8_0 模型 / NDK r27 / arm64 基线(不加 march)。根因五连: ①q5 量化内核本工具链崩(ggml_vec_dot_q5_* SIGSEGV, q8_0 好且快); ②子目录引入无构建类型=-O0 慢100倍(whisper 只在顶层设默认 Release); ③ggml CPU 后端拆插件 .so 时数值全零(静态编入解决); ④JNI 不可取消→并发 use-after-free(单消费者队列+同锁重建); ⑤探针自身矩阵维度断言 abort 连杀应用三次。诊断工具箱(ROM 屏蔽 logcat): diag 文件 + whisper stderr freopen 重定向 + MIUI tombstone 在 /data/miuilog(dropbox 可读) + adb intent 自检/自动播放(--ez selftest / --es video_path)。性能现状: 4线程 RTF~2.7, 已调6线程待测; 后续优化: KleidiAI(SmolChat/llama.rn 多变体路线)。用户测试素材: sintel_trailer.mp4 + /tmp/selftest.wav。
- android-kotlin-perf: (2026-10-21 晚) encode 占 99% 耗时实锤(24.6s/块 vs decode 0.3s)。已做: 线程 8(A/B 最优)、块 20s(RTF 2.5→1.25)、march 实测反而更慢(34.9s) 弃用、KleidiAI v1.31.0 vendor+编译入产物(38 符号)但**真机收益未验证**(kleidi 加速 int4/int8, whisper f16 encoder 未必吃到)。下一步: 真机 selftest 测 KleidiAI 版耗时; 若无效→考虑 whisper 模型换量化 encoder 或 Vulkan/Adreno。master whisper 已回 vendored(未真机回归, 风险点)。q5 量化内核在 NDK r27 崩溃的教训已写入代码注释。
- android-kotlin-perf-final: **KleidiAI 真机验证通过 (2026-10-22): encode 24.6s→4.7s (5.2×), 自检 15s 音频 6.2s (RTF 0.41), 播放中块耗时 4.2-4.8s/20s块 — 实时识别达成且有余量**。生效路径: master ggml + GGML_CPU_KLEIDIAI + q8_0 量化权重 (kai int8 内核吃满)。字幕与画面同步(截屏实锤)。m1 阶段完整收官: 播放/识别/字幕全链路+实时。
- android-mt: 翻译 Spike 真机跑通(2026-10-23): LiteRT-LM 0.18(litertlm-android, Maven 有, Kotlin 2.4 强制)+Qwen2.5-1.5B q8 .task 格式(原生 GGUF 报 Unsupported file format! 需 litert-community 转换版)+桌面同款提示词(人设/前文参考/JSON数组)。实测: 冷加载5s/热350ms, 2句1.1s 质量正确。解析三级兜底(JSON→编号行→整段, 1.5B 不守 JSON 契约)。模型下载已并入统一弹窗(hf-mirror 多源)。FUSE: shell 推送文件 listFiles 不可见但精确路径可读。待做: Step1 管线(翻译队列+Cue.zh+黄色行) Step2 分阶段加载/后端接线 Step3 双语UI/导出/缓存。

## 2026-11-29 播放崩溃排查
- status: awaiting-confirmation（实现与无界面回归完成；用户桌面播放效果尚待确认，不写 journal/progress 结案）
- branch: main；保留原有 active.md 改动和 tests/video1.mp4，未提交。
- changes: DTW 最后 token 后越过 result_all.end 的原生越界保护；Whisper 共享 context 全推理生命周期加锁并在取得锁后校验 epoch；取消回调 Arc+Mutex 管理所有权消除每块泄漏；翻译 n_batch=n_ctx 避免超过默认2048 token 原生断言；native 源码变更监听/增量覆盖复制；Windows CRLF 测试兼容。
- validation: Node 30/30；Rust 常规13通过（2项原有显式集成未跑）；取消回调 clone/clear/drop 单测通过（fork 自带 nightly test feature，用命令级 RUSTC_BOOTSTRAP=1）；实际2501-token翻译prefill单测通过；npm build 与 CPU cargo build 成功。
- video1: playback_regression 实际CPU模型完整处理174.8秒中文视频，66条识别结果、6次取消后恢复成功，每30秒片段抽样3条译英文成功；日志 playback-fixed.log。并未测试真实桌面拖动、CUDA或并发换源。
- commands: SUBPILOT_MODELS_DIR 显式设置为 %APPDATA%/subpilot/models；LIBCLANG_PATH=E:/subpilot-rs/.local-tools/libclang/clang/native（临时 pip libclang，目录仅本地git exclude）；cargo run --manifest-path src-tauri/Cargo.toml --example playback_regression -- E:/subpilot-rs/tests/video1.mp4；长提示词 cargo test --manifest-path src-tauri/Cargo.toml --bin subpilot long_prompt_does_not_abort_native_decoder -- --ignored --nocapture。
- review: 独立Reviewer两轮无阻塞问题。未改Windows/FORCE:MULTIPLE配置；其既有符号隔离风险不能认为本次已验证消除。
- next: 用户重新构建并验证持续播放/反复快进快退；得到真实反馈后按 Code Compass 写 journal 和进度。

## 2026-11-29 UI 重构
- status: superseded；用户明确反馈偏字幕工具，已按下节改为播放器优先。
- current: 使用 frontend-design 重构 index.html / style.css，保留原有播放器ID与后端接口。
- design: 雾灰工具栏 #edf0f5、深蓝放映区 #142034、鸢尾蓝操作 #5262c6；Segoe UI Variable / Microsoft YaHei UI；文件操作、字幕语言与播放控制分层。统一弹窗与列表，窄屏换行，焦点与减少动画偏好。
- validation: Edge桌面/390px窄屏已截图检查，批量与设备设置弹窗已打开；video1通过HTTP真实播放、快进10秒、快退10秒、暂停均有效且目标帧继续提交。AI后端为测试桩，不代表Tauri推理回归。Node30项与Vite构建通过；独立Reviewer无阻塞，静音按钮aria-pressed建议已落实。
- next: 用户查看UI并反馈视觉偏好；收到真实确认后写 journal/progress。

## 2026-11-29 播放器优先修订
- status: awaiting-confirmation（播放器优先/GPU混合模式及短尾段修补均已实现验证；用户观感反馈待确认）
- feedback: 用户认为上一版偏字幕工具，要求播放器为主，默认GPU识别/CPU翻译。
- changes: 深色48px紧凑顶栏、黑色视频区、底部进度和播放控制；字幕设置移入次级弹窗，批量/设备收进更多菜单；默认不询问语言直接播放；Ctrl+O、F/双击全屏、Escape退出。fullscreen走原生窗口command，按钮焦点上的Escape有回归测试。
- inference: 新增Hybrid默认（GPU识别尝试、失败回退CPU；翻译固定CPU）；Auto/CPU/GPU仍保留，既有显式模式不全局覆盖。AppSettings/ModelCache/前端默认一致。本机settings已备份到.local-tools/settings-before-hybrid.json并切Hybrid/ask_language=false，保留zh→English。
- validation: Node31项、Rust14项通过（3项显式模型/网络测试默认忽略）；Vite和cuda-whisper桌面构建成功；实际video1前30秒中文ASR成功、CPU翻译调用成功，hybrid-infer.log的DEVICE_PLAN=hybrid/whisper:gpu/translate:cpu且DEVICE_MODE_OK，要求GPU断言通过。
- desktop: 已启动新GPU版（CUDA12.9、RTX4060、仅识别启用CUDA）；桌面AX状态明确显示“识别GPU / 翻译CPU”。已观察原生全屏画面与恢复窗口状态。用户正在接管窗口测试，不继续抢操作。
- review: Code Compass独立Reviewer无剩余静态阻塞；全屏Escape前置焦点过滤建议已修复并测试。
- running: 桌面exec session24754，Vite后台PID56332/端口17430；测试服务5173可关闭，不影响桌面。启动环境需CUDA12.9/bin在PATH；npm run dev:gpu/build:gpu提供cuda-whisper入口。首次GPU编译约9分钟，LIBCLANG_PATH仍用.local-tools下的本地DLL。
- next: 用户对播放器优先布局与GPU识别体验反馈后再写journal/progress。

- runtime-followup: 桌面真实播放曾触发 native abort：median_filter 断言 filter_width < a->ne[2]（hybrid-desktop.log）；DTW入口已跳过 n_frames/2<=medfilt_width 短尾段、保留原段时间戳，独立Reviewer确认维度与<=边界正确。
- tail-validation: 修补已编入GPU桌面程序；hybrid-full-regression.log全174.8秒按60秒窗71segments + CPU抽样英文翻译 + 6次取消PASS；hybrid-player-chunks.log按实际首12秒/后30秒窗覆盖全视频94segments + 6次取消PASS。playback_regression新增--asr-only/--player-chunks与SUBPILOT_CHECK_LANG/CHUNK供复现。
- latest-running: 新修补版GPU桌面已重新启动，PID64104、exec session99901，窗口响应正常；日志hybrid-desktop-fixed.log，无本次断言。旧exec24754已因上述断言退出；Vite17430仍保留。5173测试服务已关闭。
- next: 用户继续手动验证；收到真实反馈后再写journal/progress。

## 2026-11-29 无边框窗口与输入框
- status: awaiting-confirmation（实现/构建/测试及桌面检查完成；用户最终观感待确认，确认前不写journal/progress）
- request: 鼠标点击输入框不出现突兀外框；去系统标题栏，最小化/最大化/关闭整合顶部菜单。
- current: decorations=false；Tauri内置显式bare拖动区域（logo及静态子元素/mediaTitle/header空白）和明确的窗口权限；独立window-chrome管理按钮/最大化状态，保留键盘focus-visible提示。

- native-check: 已观察无系统标题栏、自定义最大化/还原标签切换与最小化；最小化后用sky恢复。鼠标输入截图无外框；原生退出code0。拖动自动化尚未确认，改用静态标题元素明确标记data-tauri-drag-region自匹配，避免依赖deep；待最终验证。
- extra-request: 用户要求中心恢复“闻弦歌知雅意”、修启动白屏。已加空状态中心格言，播放时随dropHint隐藏；窗口/WebView原生backgroundColor=#000000、Dark主题，HTML在外部CSS前声明深色首帧背景与color-scheme，不延迟显示窗口。

- final-validation: Node36/36、Vite和GPU构建通过；Reviewer两轮无阻塞。原生菜单按钮最大化/还原/最小化已观察，关闭按钮触发后进程正常退出；顶部拖动已观察位置变化但自动化位移不稳定，仍需用户确认手感。
- startup-console: debug分支原先保留CUI子系统，改为Windows平台dev/release都windows_subsystem=windows；重新构建后解析PE头确认Subsystem=2（GUI），不会创建控制台；ffmpeg和nvidia-smi已有CREATE_NO_WINDOW。
- startup-white: 原生window/WebView背景设#000000且Dark主题；HTML在外部CSS之前内联黑色背景/color-scheme；两次启动首屏截图在AI模型尚未就绪时已显示深色和“闻弦歌 · 知雅意”，没有观察到白色初始界面。该格言位于dropHint，播放后不覆盖视频。
- final-running: GPU GUI版桌面已重新启动PID56720；日志chrome-final.log/chrome-final-error.log；Vite17430仍是PID56332。保留给用户自行测试，不再自动抢操作。

## 2026-11-29 加载持续缓冲
- status: awaiting-confirmation（实现/原生播放验证完成，用户后续体验反馈待确认）
- evidence: 当前视频文件名含 #...，媒体server path.contains("..")误拒绝正常文件；ffprobe为H264/AAC可正常识别。错误事件未清除缓冲提示。正在修正为ParentDir组件判断并加HTTP回归。

- fix: media_server只拒绝Path::components中的ParentDir，允许合法中文/空格/#/...文件名；main.js媒体error先hideLoading，清理延迟提示计时器和已显示角落缓冲。
- validation: 同HTTP回归在旧判断下稳定403失败、修复后200完整读取和206 Range字节均通过；Node36通过、GPU构建通过、Reviewer无阻塞。原生重新打开用户原视频，AX读到同一文件mediaTitle且00:10/02:02，实际进度已前进，无持续缓冲。
- runtime: 修复版PID58272，buffering-desktop.log/buffering-desktop-error.log；GPU识别CPU翻译、模型目录显式指向APPDATA/subpilot/models。保留原视频播放供用户测试，不再自动操作。

## 2026-11-29 源码启动环境
- status: in-progress
- request: npm run dev:gpu 缺libclang；用户询问是否必须CUDA。CPU无需CUDA但两种构建均需要libclang；此前手动环境注入未写入入口是缺陷。
- changes: scripts/desktop.mjs统一CPU/GPU dev/build环境发现，尊重显式libclang路径，GPU选择新CUDA并仅子进程注入PATH；新增dev:cpu/build:cpu，README纠正“无需补丁”说明。待验证。

## 2026-11-30 启动弹窗精简
- status: awaiting-confirmation（实现与Node回归完成；用户桌面体验待确认，确认前不写journal）
- request: 每次打开都弹各种设置（下载模型、语言等）不合理；只需检测模型存在，缺失才弹下载。
- changes: main.js checkModels({show})——启动检查一次（后端未就绪最多重试10秒），齐全不弹；“稍后再说”后轮询只在面板可见时刷新进度、不再重弹；loadVideo遇“找不到”模型才再弹。删除langOverlay/askLanguages/askLangChk，打开视频直接按字幕设置语言启动字幕；旧settings ask_language=true被前端忽略并在下次保存时写false（后端字段保留以兼容）。
- tests: 新增tests/model-overlay.test.mjs（3项）；player-session改为验证不弹语言直接启动。Node 43/43通过；main.js语法检查通过。WSL下vite build因node_modules为Windows版rollup原生包失败（环境问题，未在Windows构建验证）。

## 2026-11-30 单击暂停与嵌入式播放列表
- status: awaiting-confirmation（Node 44/44通过；WSL下vite因Windows版rollup无法启动，未做画面检查，待用户Windows下确认）
- changes: index.html 新增.stage-row包住videoArea与playlistPanel（列表移入playbackShell，位于控制栏之上）；style.css列表改为flex:0 0 300px并排、.open显示（窄屏200px），去掉fixed悬浮/阴影/滑入；main.js视频单击220ms后player.toggle，dblclick取消待定单击并全屏，无视频源时单击无效。
- tests: player-session新增单击/双击用例；全屏测试切片标记改为“// ===== 播放列表”。

## 2026-12-02 启动弹窗守卫
- status: done（源码与构建产物验证通过；用户旧 exe 需重新构建）
- request: 构建桌面端后启动自动弹出批量导出/推理设备/字幕设置三个面板，用户未点任何按钮。
- finding: 当前源码与 dist 均无自动打开逻辑，headless 首屏截图干净；用户运行的 exe 内嵌前端为旧版本。
- root-cause: `.batch-overlay{display:flex}` 优先级高于 hidden 属性，四个面板只靠内联 display:none 隐藏，内联样式一旦丢失即全部铺开。
- changes: index.html 四个 overlay 加 hidden；style.css 加 `[hidden]{display:none!important}`；main.js 新增 setOverlay 统一开关并在启动时关闭所有面板；测试桩补 setOverlay。
- validation: Node 49/49；npm run build 成功；dist 首屏 headless 无弹窗。
- next: 用户清理旧 dist 后重新构建 exe 验证。

## 2026-12-02 启动首屏优化（最终：隐藏窗口，初始化后显示）
- status: awaiting-confirmation（Node 49/49、Vite 构建、cargo check 通过；待用户构建实测）
- request: 启动后黑窗口持续很久才出界面，要求不要 splash，主窗口初始化完再显示。
- attempt-1(已回退): 双窗口 splash（main visible:false + splash 窗口）→ 用户实测 splash 一闪、之后仍有空白；WebView2 隐藏窗口不渲染，show 后才合成。
- attempt-2(已回退): 单窗口内联启动画面 → 用户明确不要 splash，且黑窗口仍在。
- final: main 窗口 `visible: false`；前端 `settingsReady` 完成后 invoke `app_ready`；Rust 侧置顶→show→取消置顶→set_focus；`setup` 里再 center 一次并加 5 秒兜底。
- root-cause-2: show 后仍有零点几秒黑屏 = WebView2 的 Chromium 遮挡检测（窗口不可见时暂停渲染），show 后才开始合成。
- fix-2: `additionalBrowserArgs` 追加 `CalculateNativeWinOcclusion`、`--disable-backgrounding-occluded-windows`、`--disable-renderer-backgrounding`（保留 wry 默认的 msWebOOUI/msPdfOOUI/msSmartScreenProtection），让隐藏窗口继续渲染。
- fix-3(已回退): 屏幕外预渲染（x:-32000 + 延迟 center）用户明确要求按文章做，已回退。
- final-2(严格按文章): visible:false + center:true；`app_ready` 原样照抄文章（置顶→show→取消置顶）；前端 settingsReady 后先 invoke `set_window_bg`（把窗口背景同步为主题背景色，消除 show 时默认深色一帧）再 invoke `app_ready`；保留 occlusion 参数让隐藏窗口继续渲染；setup 5 秒兜底。
- final-3(已回退): 窗口放大动画（55%→100%，10 帧/18ms）用户实测无效果，已移除。`app_ready` 回到文章的置顶→show→取消置顶。
- ref: 用户提供 https://www.psvmc.cn/article/2026-04-18-tauri-common-window-tips.html ；其 visible:false+show 做法已在用；其"黑屏=控制台子系统"不适用（本项目已是 GUI 子系统）。

- perf: hls.js 按需 import，主包 648KB→53.8KB(gzip 17KB)；preload_models 延后 400ms；窗口背景 #0d0f14。
- limit: WebView2 初始化期无任何 Web 层方案可覆盖（浏览器进程尚未启动，Tauri 无原生绘制入口）；官方 splashscreen lab 的 splash 窗口本身也是 WebView，同样要等初始化。
- next: 用户构建实测"点图标→窗口出现"的时长与 show 后是否还有空白帧；若 show 后仍空白，考虑 show 前多等一帧或评估 Win32 原生 splash。




## 2026-11-30 现代多皮肤 UI 重塑与全屏控制栏自动隐藏
- status: awaiting-confirmation（Node 49/49 与 Vite 构建通过；待用户确认现代化皮肤与播放条视觉效果）
- changes: 按 frontend-design 规范重塑现代播放器 UI：净面曜黑/瓷白基底 + 毛玻璃面板 + 细微高光边框 + 空状态主题氛围光晕（视频播放恒为纯黑底）；8 套现代皮肤（极夜曜黑/深海星蓝/极光森屿/落日流金/霓虹暮紫/云端纯白/暖阳米白/落樱微醺，兼容 dark/light）；皮肤选择器改为 4 列双色球形色卡浮层；底部播放条升级为矢量 SVG 图标、胶囊式字幕同步微调与主题色渐进填充进度/音量轨道；全屏 2.5s 静止自动隐藏底部控制栏。
