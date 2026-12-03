# FAQ（常问问题蒸馏）

> 初始化骨架。后续从 journal 蒸馏重复问题；使用用户原话，单条不超过 10 行。
> 当前运行问题和复现证据见 `.ai/memory/active.md` 及对应 journal。

## archived
<!-- 过时条目移到这里，不删除。 -->

## m3u8 拖拽闪烁能否直接认定播放器后端无解？
- 先查 main.js 的主动隐藏、恢复播放定时器和会话取消；2026-10-15无头桩验证了这些状态缺陷。
- “WebKit旧帧交替/JS无解”尚需实际播放分支、逐帧媒体时间及最小对照证据；MP4转存只是备选策略。
- files: src/composables/usePlayerControls.ts、src/player-controller.ts；journal/2026-10-15-player-seek-audit.md。

## 怎么发版？GitHub Action 要改吗？
- 私有仓库打 tag（v*，版本须与 package.json/tauri.conf.json/Cargo.toml 三处一致）→ build-trigger.yml 自动通知 subpilot-pub 四路构建挂 Release。两个 workflow 本体基本不用改。
- 发版前核对仓库侧两处：tauri.conf.json resources 需含 "cuda/*"（否则 win-GPU 版 CUDA DLL 不进安装包）；src-tauri/Cargo.toml 加 [profile.release] strip=true（llama-cpp-sys-2 硬编码 RelWithDebInfo，GPU deb 曾 359MB）。
- 同版本重打 tag 要先删旧 Release；涉及 third_party fork 的 MSVC 构建路径改动后，先用 v*x-rc tag 演练。
- files: .github/workflows/build-trigger.yml、src-tauri/tauri.conf.json；journal/2026-10-15-release-v020-assessment.md。

## 在线视频能否边播边识别，拖拽后会优先识别吗？
- 当前HTTP(S)均用ffmpeg分段，ASR和翻译为两个线程；旧“先整轨下载”的记录是历史。
- 2026-10-15已修：点播按清单能力优先目标、分窗识别再回填；直播仍需统一浏览器与ffmpeg媒体时间轴。
- files: src-tauri/src/subtitle.rs、src-tauri/src/audio.rs；同上审计journal。

## 修复播放器时怎样不启动界面验证？
- Node控制器/会话桩覆盖事件与IPC时序；Rust引擎单元覆盖暂停/目标/覆盖账本；真实HLS抽取单独显式运行。
- 构建验证与WebKit渲染验证区分；后台通过不等于实际画面零闪烁。
- files: tests/；src-tauri/tests/media_pipeline.rs；journal/2026-10-15-player-seek-fix.md。

## 启动提示1430被占用，但查不到Vite进程怎么办？
- WSL镜像网络下检查Windows `netsh interface ipv4/ipv6 show excludedportrange protocol=tcp`；1430曾落入1349..1448保留范围。
- 当前项目已统一改为17430，必须同时核对vite.config.js和tauri.conf.json的devUrl，不能仅改一处。
- 验证真实bind及后台Vite HTTP响应，验证后关闭，避免测试服务再次阻碍用户启动。
- files: vite.config.js、src-tauri/tauri.conf.json；journal/2026-10-15-dev-port-reservation.md。

## 拖拽时同一个画面变暗再变亮，像闪了两次？
- 先查全屏缓冲提示是否有半透明黑背景：单seek也可经历seeking→seeked→waiting→playing，提示两次show/hide。
- 2026-10-15已将video-loading改为右下角小提示，不再整幅压暗；勿直接认定为WSL或新旧帧交替。
- files: src/style.css、src/composables/useLoadingHint.ts；journal/2026-10-15-buffer-overlay-dimming.md。后台模拟/build通过，真实显示待用户验证。

## 能否自己打开网页播放m3u8、拖拽观察？
- tests/browser/repro-server.mjs生成真实index/main复现页，只替换Tauri后端；记录媒体事件/帧时间，可切旧遮罩作同帧对照。
- 2026-10-15经用户授权在Edge实际操作：三次原始流拖拽各一次seek，有限帧样本递增；旧遮罩暗亮有同帧截图。
- Edge与WSLWebKit结论分开，慢速代理是人为测试条件，不能写成原始URL已完整复现两次闪。
- files: tests/browser/；journal/2026-10-15-browser-player-repro.md。

## 会不会是模型推理导致拖拽闪烁？
- 可能争用CPU/GPU，但需同桌面环境无模型/有推理对照。仅播放仍可能预加载模型，Edge空后端不能替代此对照。
- 2026-10-15证实并修复原“翻译CPU”日志实际37/37层GPU；CPU路径显式0层+空设备+关闭算子/KQV卸载，GPU能力仍保留，现由自动/CPU/GPU设置选择。
- files: translate.rs、examples/translation_device_check.rs；journal/2026-10-15-translation-cpu-device-policy.md。设备配置缺陷不等于闪烁因果已证实。

## 强显卡能否同时GPU识别/翻译，是否永远CPU？
- 顶栏「⚙ AI」选择自动/CPU/GPU，保存到settings.json，重启应用生效；旧配置默认自动，应用不再依赖旧翻译GPU环境变量。
- 自动按两模型+播放余量整体预算，受限优先ASR；CPU关闭两模型GPU；GPU尝试两者，不可用或可恢复初始化失败则CPU并显示注记。
- 当前机器真实双GPU推理也通过；自动采取保守预算不等于硬件无法同时GPU。30GiB可用显存的双GPU选择仅策略测试，非5090实测。
- files: inference.rs、subtitle.rs的ModelCache、main.rs设置段、examples/inference_device_check.rs；journal/2026-10-15-inference-modes.md。

## 启动自动加载模型，能复用翻译进度条显示是否加载完毕吗？
- 底栏启动显示检查设备→加载识别（1/2）→加载翻译（2/2）→AI模型已加载（2/2）；未开视频也轮询，全部初始化完毕才ready。
- 光带表示阶段处理中，底色只反映已完成模型数（0/2、1/2、2/2），不是模型内部字节百分比；缺失/失败停止动画并提示。
- 加载优先占用底栏，批量面板仍同步；ready后交还字幕/批量进度，空闲仅提示一次，慢查询不重叠。
- files: src/model-loading.ts、composables/useStatusPoll.ts、inference.rs与subtitle.rs；journal/2026-10-15-model-loading-progress.md。

## GPU 同进程运行 Whisper 和 llama 时出现 ggml 断言或崩溃怎么办？
- 两套 native 库可能带不同版本的同名 ggml 符号；模型 Mutex 不能解决链接期符号串用。
- 先审计实际符号定义/未定义引用，按库隔离命名并保持严格链接，不要用允许重复定义掩盖问题。
- files: `third_party/whisper-rs-sys/build.rs`、`src-tauri/.cargo/config.toml`；journal/2026-10-14-ggml-isolation-cuda-fix.md、D-004。

## Vue 改动在桌面端没显示或点击无反应怎么办？
- Tauri 生产窗口加载嵌入的 `dist`；源码变更后需重新 build 并启动新 exe，不能用旧安装包判断。
- 若界面已更新但交互失效，先查运行时控制台；`main.js` 顶层缺失 import 会中止后续 action 注册，常规 Vite build 未必发现。
- 保持 Vue 单一 DOM/事件所有权；用 `tests/main-imports.test.mjs` 与浏览器行为验证交叉检查。
- files: `src/main.ts`、`src/settings/mount.ts`、`src/components/`、`src/composables/`；journal/2026-12-02-full-vue-migration.md、2026-12-03-pure-vue-migration.md。

## Vue 菜单或弹层遮住播放器、展开后挤乱布局怎么办？
- 菜单用相对锚点 + 绝对定位脱离顶栏流；播放器侧按钮用绝对定位，避免作为 flex 子项挤占视频尺寸。
- 遮罩与对话框卡片分开设色/透明度；若作者样式覆盖原生 `[hidden]`，必须显式定义隐藏态。
- 顶栏独立弹出菜单需显式做互斥和点击外部关闭；原生 `<details>` 不会在点到任意其他控件时自动收起。
- 容器按钮样式优先限定到直接子项（如 `.topbar > button`），避免后代选择器污染弹层内部按钮。
- 用浏览器测打开/关闭后的 topbar、video、panel 几何尺寸，并覆盖窄屏；build/test 不能代替实际布局验证。
- files: `src/style.css`、`src/App.vue`、`src/components/TopBar.vue`；journal/2026-12-02-locale-popup-layout.md、2026-12-02-playlist-toggle-overlay.md、2026-12-02-startup-overlay-guard.md。

## 怎么补齐中英文界面文案与运行时状态？
- 用户可见静态文案使用稳定 Vue I18n key；检查 key 在 `zh-CN`/`en-US` 均存在且插值占位符一致。
- Rust 返回的固定状态可在 `localizeRuntimeMessage()` 做集中映射；未知系统或底层错误保留原文，避免丢失诊断信息。
- 为常见带参数状态补回归测试；不要让业务逻辑依赖某种语言的展示字符串。
- files: `src/i18n/index.ts`、`src/i18n/locales/*.json`、`tests/i18n.test.mjs`；journal/2026-12-02-vue-i18n-phase1.md、2026-12-03-locale-menu-translation.md、2026-12-03-hardcoded-text-internationalization.md。
