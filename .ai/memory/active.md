# Active Context（当前工作焦点）

## 2026-12-07 弹窗后无法拖拽窗口
- status: awaiting-confirmation
- current: 遮罩恢复铺满整个窗口，弹窗按全窗口居中；顶栏 `z-index: 120` 叠在遮罩上，拖拽不靠缩小遮罩。用户反馈下沿留白会导致弹窗不再全局居中。
- context: `src/style.css`、`tests/window-chrome.test.mjs`
- next: 打开任意弹窗，确认卡片在整个窗口正中，并且顶栏空白处仍能拖动窗口。

## 2026-12-04 v0.2.5 Pages 重复产物失败
- status: fixed；运行 47251890576 四路 build + publish 成功，Release v0.2.5（12 资产）已发布；pages job 因产物名冲突失败两次，删掉两份 `github-pages` 产物后重跑 pages job（attempt 3）成功，站点已是 `v0.2.5`。
- root-cause: 同一 run 内重跑 pages job 会残留上一 attempt 的 `github-pages` 产物，deploy-pages 要求恰好一份 → `Multiple artifacts named "github-pages" ... count is 2`；首次失败则是产物元数据索引延迟（`No artifacts named github-pages`）。
- fix: 提交 `cb3e858`，产物名改 `github-pages-<run_attempt>` + 部署失败自动重试一次；npm test 109/109。未打新 tag，未触发新发布。

## 2026-12-04 换模型能力诊断
- status: diagnosed；未改代码。UI 按钮 disabled，但可手动替换固定文件名 + 重启应用来换模型；不能换任意架构模型，详见 `journal/2026-12-04-model-swap-constraints.md`。

## 2026-12-04 GPU 包资源目录为空
- status: fixed in working tree；release.yml 已补构建前 ffmpeg/CUDA runtime 资源准备步骤，测试 108/108；未提交/未打 tag。详见 `journal/2026-12-04-empty-cuda-ffmpeg-folders.md`。

## 2026-12-04 Pages 部署失败诊断
- status: done；`v*` tag 已放行，attempt 2 四路 build + publish + pages 全部 success，站点已上线（v0.2.3）。
- finding: v0.2.3 运行 47081233395 的 `pages` job 被 `github-pages` 环境的 deployment branch policy 拒绝（只允许 `main` branch，触发 ref 是 tag `v0.2.3`），job 在 2 秒内失败且 steps 为空。
- impact: Release v0.2.3 成功（12 资产），但站点 `https://ceoifung.github.io/subpilot-rs/` 仍 404；`continue-on-error: true` 让 workflow 整体显示 success。
- validation: `curl` 抓取 `https://ceoifung.github.io/subpilot-rs/` 得到 `data-tag="v0.2.3"` 与 0.2.3 版本字样；注意 `--job` 重跑连带依赖，已重跑四路 build+publish，细节见 `journal/2026-12-04-pages-environment-tag-rule.md`。

## 2026-12-03 发布 v0.2.2
- status: in-progress；版本提交与 tag 已推送，GitHub Actions 发布工作流已排队（run 47072906971）。
- request: 同步应用版本元数据，提交并推送版本变更与 `v0.2.2` tag，触发 Release/Pages workflow。
- context: `main` 与 `origin/main` 同步；JS、Rust 与 Tauri 版本元数据已更新为 0.2.2；`v0.2.1` tag 存在但 GitHub Release 不存在，`v0.2.2` 尚未创建。
- validation: npm test 106/106、TypeScript 检查与前端构建通过；本地 cargo check 因缺少 libclang 未完成，release workflow 会安装该依赖。
- next: 工作流完成后核对 Release 资产与 Pages 部署。

## 2026-12-03 启用公开 GitHub Pages
- status: done；用户确认配置与推送完成。
- request: 用 `gh` 更新仓库可见性并配置 Pages 工作流部署；上传内容严格限于 `doc/index.html`。
- changes: Pages job 将生成的 `doc/index.html` 单独复制到 `pages-artifact/` 并断言其中只有一个文件；GitHub 仓库可见性及 Pages workflow source 已通过 `gh` 更新；提交 `844c9d7`、`e9b2f73` 已推送。
- validation: `gh repo view` 确认为 PUBLIC；Pages API 确认 `build_type=workflow`；artifact 目录断言只含一个文件；推送后 `git status` 与 `origin/main` 同步；HEAD 常见凭据格式扫描无命中（非完整安全审计）。
- pending: 实际 Pages 部署在后续 `v*` tag 发布成功后触发。

## 2026-12-03 忽略产品页生成物
- status: done；用户确认取消跟踪并忽略 `doc/index.html` 符合预期。
- request: 避免提交可从模板和版本元数据重新生成的产品页文件，同时保留 GitHub Pages 发布流程。
- changes: `.gitignore` 忽略 `doc/index.html`；`git rm --cached` 仅暂存取消跟踪，不删除本地文件。
- validation: 发布生成器成功；landing-page 测试 6/6；`git check-ignore` 命中；本地 `doc/index.html` 存在；`git diff --check` 通过。
- pending: 无；取消跟踪在本地暂存区，尚未提交。

## 2026-12-03 产品介绍页视觉优化
- status: done；用户确认页面效果与 GitHub 导航图标符合预期，并明确不需要实机截图。
- design: 面向本地视频双语字幕播放器，采用深石青放映室底色、低饱和暖白字幕与青柠播放信号色；Hero 左侧说明价值、右侧展示字幕舞台，避免通用 SaaS 卡片与渐变装饰。
- changes: 「闻弦歌，知雅意」为 Hero 主标题；首页功能文案覆盖双语字幕、本地/HLS 播放、批量 SRT、主题与同步设置；配色改为深蓝、暖橙与青色；导航 GitHub 文本改为可访问的 SVG 品牌图标。按用户最新指示不加入 GPU 实机截图，保留现有 CSS 舞台示意。
- validation: generator 成功；landing-page 测试 6/6；浏览器确认 GitHub 链接无可见文字、包含 aria-label 与 SVG 图标；页面已有中英切换及 390px 无横向溢出验证；`git diff --check` 通过。
- pending: 无；GPU 实机截图按用户要求不加入，舞台区保留 CSS 示意。

## 2026-12-03 产品介绍静态站（doc/ + GitHub Pages）
- status: done（源码、生成脚本、workflow 与测试完成；Pages 启用被当前 private 计划拦截）。
- request: 打 tag 发布时同时生成 `doc/` 下的产品介绍静态页，形态参考 android-ad-cleaner 的 GitHub Pages 单页。
- changes: 新增 `doc/index.template.html`（单页：Hero / 特性 / 三步 / 下载矩阵 / 非商用声明，内置中英切换）；新增 `scripts/generate-landing-page.mjs` 按 tag 注入版本、日期、repo 与 6 个 Release 资产链接，生成 `doc/index.html`；`release.yml` 在 publish 后增加 `pages` job（configure-pages / upload-pages-artifact / deploy-pages）；package.json 加 `generate:landing-page`。
- validation: Node 104/104（新增 landing-page 4 项）；生成物无残留占位符；release.yml 人工核对缩进与 job 依赖。
- pages-blocker: `gh api POST repos/ceoifung/subpilot-rs/pages -f build_type=workflow` 返回 422：当前 plan 不支持 private 仓库 Pages。开源后需在 Settings → Pages 选 GitHub Actions，后续 tag 自动部署；URL 预计 `https://ceoifung.github.io/subpilot-rs/`。
- guard: `pages` job 设 `continue-on-error: true`，未启用 Pages 时 tag 发布仍保持成功，不会出现 Release 已成功但 workflow 变红。
- files: `doc/`、`scripts/generate-landing-page.mjs`、`tests/landing-page.test.mjs`、`.github/workflows/release.yml`、`package.json`、`.ai/index/code-map.md`。

## 2026-12-03 README 重写
- status: done。旧 README 停留在“原生 JS 无框架 + subpilot-pub dispatch 发布”，已按现状重写：Vue 3 + TS + i18n 技术栈、8 套皮肤/中英界面/更多菜单功能表、subpilot-rs 自包含 release.yml 四路构建+汇总发布、CPU/GPU 分源签名更新、下载安装表与首次手动升级提示、开发命令与 WSL 备忘。
- files: README.md。

## 2026-12-03 Tauri Updater + 分源签名发布
- status: done（源码与本地验证完成；GitHub Secrets 与 CI 首次实跑待用户）。
- request: 开源 subpilot-rs 前接入应用内更新，CPU/GPU 更新源分离，签名私钥仅存 Secret，汇总任务统一发布。
- changes: 加 tauri-plugin-updater/process + 前端包与权限；useUpdater.ts（真实 API，动态 import）+ UpdateDialog + 更多菜单入口 + i18n；updater.cpu/gpu.json 分源 endpoint + desktop.mjs 注入；release.conf.json 仅 CI 生成更新产物；release.yml 四路构建 + 单一 publish 汇总发布；generate-update-manifest.mjs 生成两份清单；build-trigger.yml 改名 .disabled。
- 关键坑: updater 插件无 init()（用 Builder::new().build()）；权限是 process:allow-restart；createUpdaterArtifacts 只在发布构建开，否则本地缺密钥构建失败。
- validation: typecheck / npm test 100/100 / npm run build / cargo check(CPU) 全通过；清单生成脚本用模拟资产验证 CPU/GPU 分离正确。
- secrets: TAURI_SIGNING_PRIVATE_KEY 与 TAURI_SIGNING_PRIVATE_KEY_PASSWORD 已用 gh CLI 配到 ceoifung/subpilot-rs（2026-12-03）；release.yml 显式 contents:write 可创建 Release。
- next(用户): 开源后核对 endpoint repo 名；四路 CI 首跑核对 NSIS/AppImage 更新产物文件名、RUST_TOOLCHAIN=1.94、fatbin 自检；测试版 Release 验证升级/签名失败/离线/取消/重启。
- detail: journal/2026-12-03-tauri-updater-release.md。

- last-updated: 2026-12-03 11:58（Asia/Shanghai）
- current: 界面文案、主题名称与常见运行时状态中英国际化已完成，用户确认效果符合预期。
- status: done；已知固定状态和常见后端文案通过 locale 映射呈现；未知操作系统/底层错误细节仍可能保留原始文本。
- next: 无；任务已记录至 `journal/2026-12-03-hardcoded-text-internationalization.md`。
- architecture: 组件持有 DOM → 只发意图 → `install*Actions()` 注册实现 → 运行时逻辑在 composables（usePlayerSession/useRemoteSource/usePlayerControls/useStatusPoll/useModelDownload/useBatchSession/usePlaylistSession/useTopbarSession）→ Tauri 只在 `platform/`（tauri.ts / window.ts）。
- entry: `index.html` 指向 `/src/main.ts`；`main.ts` 只做启动编排；`.app-root` 用 `:class` 绑定 fullscreenChrome；首帧主题样式改为普通脚本同步注入，避开 Vite 6 `html-inline-proxy` 构建错误。
- tests: 旧切片用例已改为直接 import composable；新增 `tests/status-poll.test.mjs`、`tests/model-manager.test.mjs` 与浏览器冒烟三件套（vue-smoke-server/cdp/interact）+ `shoot-model-panels.mjs`。
- journal: `2026-12-03-pure-vue-migration.md`、`2026-12-03-theme-name-clipping-and-platform-layer.md`（本次模型面板改动记录见 `.workbuddy-ai/memory/2026-12-03.md`）。
- css-fix: 皮肤名截断根因是 `.topbar button` 后代选择器打进弹层（字号/内边距被顶掉，可用宽度 38.5px < 48px）；已改 `.topbar > button`，弹层宽 300px、卡片 12px。回归 `tests/theme-picker-layout.test.mjs`。
- context: 改动均在 main 工作区**未提交**；`.ai/` 与 `tests/video1.mp4` 亦有既有未提交改动。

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

## 2026-12-02 国际化与前端工程化方案讨论
- status: proposed（本轮仅审阅与方案建议，尚未实施或确认选型）
- request: 推荐国际化方案，并评估纯 JS 前端是否引入框架收拢职责。
- context: 当前 main 分支工作区干净；定向审阅 index.html、src/main.js、既有播放器/UI模块、Rust settings及状态文本、player-session测试。
- findings: main.js约千行，混合播放会话/HLS/设置/下载/批量/列表；已有独立PlayerController等模块；UI文本同时来自HTML、JS与Rust；前端按“找不到”中文判断模型缺失；target_lang目前直接保存提示词语言名称，需与界面locale解耦。
- proposal: Vue 3 + TypeScript + Vue I18n；先明确服务边界、语言契约及结构化错误，再从设置面板迁移，最后迁播放器界面；保留现有播放会话/seek/HLS逻辑、主题及启动时序。暂不引入路由/大型UI库。
- next: 用户评估方案；得到实施要求后再建立实施计划与验证基线。历史awaiting-confirmation事项保持原状态。

## 2026-12-02 Vue + i18n 第一阶段迁移
- status: done（Node 53/53、Vite build、tsc typecheck 通过；GUI 与 Rust 单测待环境验证）
- request: 按用户给定方案，先建 i18n 骨架并迁移设置面板，保持播放核心不变。
- changes: vite.config.js 接 @vitejs/plugin-vue；新增 tsconfig/vite-env；src/i18n（zh-CN/en-US、t()、静态 DOM data-i18n*）；src/composables/useSettings.ts 统一设置/保存队列/设备状态/ui_locale；字幕设置与推理设备面板改 Vue SFC + Teleport；main.js 仅保留浮层开关并从共享 store 读写语言；Rust AppSettings 增 ui_locale（默认 system）。
- validation: Node 53/53（新增 7 项，旧 inference 测试改为直接测 store）；npm run build 成功；npm run typecheck 成功；cargo test 因 libclang 缺失与沙箱策略未跑完，非代码失败。
- open: 桌面构建后确认中英切换观感与面板布局；后续阶段再迁顶栏/列表/控制栏并把 Rust 文案改错误码。

## 2026-12-02 Vue 接入取证与顶栏迁移
- status: done（Node 53/53、Vite build、typecheck、headless DOM 均通过）
- request: 用户反馈运行程序仍像旧版，要求确认是否真正切到 Vue 并继续迁移。
- finding: 源码与 dist 已真实挂载 Vue；用户运行的是 11:44 的旧 release exe，内嵌旧前端 CSS hash，非代码未切换。
- changes: 顶栏改为 src/components/TopBar.vue，经 Teleport 挂到 #topbarMount；main.js 所有顶栏事件移到 vueReady.then；新增 useTopbar.ts 管理媒体标题；测试切片终点改为 $('splashOpen').addEventListener。
- next-for-user: npm run build:gpu 或 npm run build:cpu 重新打包，完全退出旧进程后启动新 exe；后续可迁播放列表/控制栏与 Rust 错误码。

## 2026-12-02 顶栏交互全面 Vue 化
- status: done（Node 53/53、build、typecheck、headless 点击验证通过）
- request: 用户反馈更多/皮肤点击无反应，要求全面转 Vue。
- root-cause: 上一版顶栏由 Vue 渲染，事件仍由 main.js 外部绑定，attachThemePicker 也直接写 DOM；DOM 所有权分裂导致点击不稳定。
- changes: 新增 useOverlays / useTopbarActions / useTheme / useWindowChrome；TopBar.vue 全权处理 @click/@keydown/v-for 主题卡片；main.js 改用 registerTopbarActions 注册业务回调，移除 attachThemePicker/attachWindowChrome 与外挂事件。
- validation: 带 Tauri 桩的 headless 点击验证皮肤展开、主题应用 forest、更多菜单展开；Node 53/53、Vite build、typecheck 通过。
- next: 用户重新 build:gpu/cpu 并启动新 exe；后续迁播放列表/控制栏/状态栏与 Rust 错误码。

## 2026-12-02 前端全量 Vue 化（彻底迁移）
- status: done（Node 53/53、Vite build、tsc typecheck 通过；GUI 实测待用户确认）
- request: 用户反馈“改造成 vue+ts 不彻底”，要求继续。
- finding: 第一阶段只迁了顶栏和两个设置弹窗；播放器主体/控制栏/播放列表/状态栏/批量/下载面板仍是 index.html 静态 DOM + main.js 直接读写，DOM 所有权分裂。
- changes:
  - index.html 精简为 `#app` + 首帧主题脚本；mount.ts 挂载 App.vue 渲染全界面（含四个浮层）。
  - 新增 composables：usePlayerView / usePlaylist / useBatch / useModels / useStatus（含 statusAdapters，兼容 ModelLoadingIndicator 的 DOM 形写入）。
  - 新增组件：PlayerStage.vue、PlaybackControls.vue、PlaylistPanel.vue、StatusBar.vue、dialogs/BatchPanel.vue、dialogs/ModelDownloadPanel.vue；移除废弃 SettingsHost.vue。
  - main.js 退化为编排层：只保留播放会话/HLS/IPC/轮询；通过 registerPlayerViewActions / registerPlaylistActions / registerBatchActions / registerModelActions 注册实现，不再直接写已迁 DOM；快捷键改走 actions。
  - 测试适配新 store 契约，新增 player.playlistEmpty 文案。
- validation: Node 53/53；npm run build 成功（主包约 210KB/gzip 73KB，hls 分包按需）；npm run typecheck 通过。
- next: 用户 build:gpu/cpu 重新打包并彻底退出旧 exe 后验证全界面；后续可把 Rust 状态文案改为错误码，进一步收敛 i18n。

## 2026-12-02 全量 Vue 化回归修复：main.js 漏导入 attachFullscreenControls
- status: done（浏览器实测复现并修复；Node 55/55、build、typecheck 通过）
- report: 用户用 npm run dev:gpu 实测，界面渲染正常但大量按钮/IPC 功能失效。
- root-cause: 全量 Vue 化重写 main.js 时漏掉 `import { attachFullscreenControls } from './fullscreen-controls.mjs'`；模块顶层第 33 行调用时报 ReferenceError，整个 main.js 中止，导致所有 registerXxxActions 与轮询未注册。Vue DOM 由独立模块挂载，所以界面看起来正常——这正是"有界面无功能"的原因。
- diagnosis: headless Edge + Tauri 桩 + 临时 window.onerror 探针，抓到 `Uncaught ReferenceError: attachFullscreenControls is not defined @ main.js:33`；修复后探针无错误、`window.__sp` 存在、点击 btnSyncEarly 使同步文案由 +0.0s 变 -0.2s（意图链路打通）。
- changes: 补回 import；新增 tests/main-imports.test.mjs 静态校验 main.js 关键外部符号全部导入且五类意图全部注册，防止同类回归。临时探针已删除，repro-server 已还原。
- validation: Node 55/55、Vite build、typecheck 通过；headless dump-dom 确认全部 UI 区块渲染。
- lesson: 模块顶层执行的编排文件，漏 import 不会触发构建/类型检查失败（JS 文件 checkJs=false），必须靠浏览器运行时探针或静态导入校验兜底。

## 2026-12-02 顶栏界面语言切换按钮
- status: done（Node 55/55、build、typecheck、headless 实测通过）
- request: 用户询问是否 Vue 标准写法，并指出缺少软件语言切换按钮（此前只在字幕设置弹窗里有 uiLocaleSelect 下拉）。
- changes: 新增 useLocalePicker.ts（open 状态、system/zh-CN/en-US 选项、activeLocaleLabel、selectLocale）；TopBar.vue 加 #localePicker 按钮与 popover，与主题选择器互斥，支持点击外部/Escape 关闭；i18n 新增 topbar.language/languageTitle/localeMenuAriaLabel；style.css 新增 .locale-* 样式。
- validation: headless 实测：按钮存在 → 点击展开 → 选 English 后 html lang=en-US 且“打开文件”变“Open File”，无运行时错误。临时探针与 repro-server 改动已还原。

## 2026-12-02 播放列表改为播放器右侧悬浮箭头
- status: done（Node 59/59、build、typecheck、headless 实测通过）
- request: 用户希望去掉顶栏「列表」按钮，改为播放器右侧边中心的箭头，点击展开/收起，像主流播放器。
- changes:
  - 新增 src/components/PlaylistToggle.vue：悬浮箭头（视频区右缘垂直居中），aria-expanded 驱动 180° 旋转，有记录时显示数量角标，无视频时隐藏。
  - PlayerStage.vue 内嵌该组件，使箭头锚定视频区右缘；展开时视频区自然收缩、面板推入。
  - TopBar.vue 移除 btnPlaylist 按钮；usePlaylist.ts 新增统一入口 togglePlaylistPanel()，状态翻转收敛为唯一实现。
  - main.js 两处 toggle 改为调用 togglePlaylistPanel()，注册的 toggle 只负责拉取最新记录，不再各自取反。
  - i18n 新增 player.playlistExpand / playlistCollapse；style.css 新增 .playlist-toggle 系列样式。
  - 新增 tests/playlist-toggle.test.mjs 防回归（顶栏按钮已移除、箭头绑统一入口、状态翻转仅一处、CSS 旋转/隐藏规则存在）。
- validation: headless 探针确认顶栏 btnPlaylist 不存在；无视频时箭头 display:none；有视频时 opacity .55 可见；点击 aria-expanded true→面板 flex→标题「收起播放列表」；再次点击恢复；旋转终态 matrix(-1,0,0,-1,0,0)。临时探针已删除，repro-server 已还原。

## 2026-12-02 播放列表箭头：显示条件与皮肤联动修正
- status: done（Node 60/60、build、typecheck、headless 实测通过）
- request: 用户反馈箭头只在播放视频时可见（有历史但未播放时应可打开列表）；且箭头样式需要跟随皮肤主题变化。
- changes:
  - PlaylistToggle.vue 显示条件由 `!playerView.hasVideo` 改为 `count > 0 || playlistState.open`：只要有播放记录就显示，与当前是否在播放解耦；移除 is-idle 逻辑。
  - 新增 plated prop：PlayerStage 在 !hasVideo 时传 true，箭头铺实色底，避免浮在空状态/亮背景上看不见；有视频时保持半透明玻璃底。
  - 空列表角标 `.is-empty` 隐藏，不再显示「0」。
  - style.css 箭头配色全面走主题变量：描边 --accent-soft、悬停/展开 --accent、底 --bg-panel、光晕 --accent-soft/accent-glow；宽度 26→30px 的展开反馈；浅色三皮肤（light/paper/sakura）单独做实色底与贴合色相投影。
  - main.js 增加 __sp.setPlaylistItems 调试钩子（供自动化验证无视频但有历史）。
  - tests/playlist-toggle.test.mjs 断言改为新契约，新增「颜色跟随主题」检查。
- validation: headless 实测：无记录隐藏 / 有 2 条记录无视频仍可见（角标 2、has-plate）；8 套皮肤描边与光晕随 --accent 变化（midnight #38bdf8、forest #34d399、amber #f59e0b、violet #a78bfa、light #4f46e5、paper #c26d2d、sakura #e14b7b）；展开态颜色 rgb(110,158,255)、宽度 30px、chevron matrix(-1,0,0,-1,0,0)。

## 2026-12-02 顶栏语言菜单弹层
- status: done（用户确认“语言菜单已经好了”）
- request: 用户澄清问题是顶部菜单栏里的语言弹窗点击后布局错乱。
- root-cause: `.locale-popover` 缺少定位与隐藏态样式，展开后进入顶栏正常布局并撑乱菜单。
- changes: 在 `src/style.css` 为语言按钮/弹层/选项补齐定位、尺寸、隐藏与选中态样式；`tests/i18n.test.mjs` 增加弹层布局回归检查。
- validation: 语言菜单打开时脱离顶栏流、正确位于按钮下方；顶栏高度保持46px；关闭后恢复hidden/display:none。聚焦 Node 测试9/9通过，Vite build通过。
- confirmed: 2026-12-02，用户在本会话确认语言菜单已正常。

## 2026-12-02 播放列表箭头浮层定位
- status: done（用户确认“true”，按钮浮层效果符合预期）
- request: 用户要求展开播放列表按钮悬浮于播放器右侧边缘，不能占据播放器宽高。
- changes: `.playlist-toggle` 改为 `.stage-row` 内绝对定位覆盖视频右缘；展开时依据面板宽度对齐，窄屏同步使用200px面板宽。
- files: `src/App.vue`、`src/style.css`、`tests/playlist-toggle.test.mjs`、`.ai/index/code-map.md`。
- validation: Node全套62/62、Vite build、typecheck通过。浏览器实测1024px收起时视频宽1024px（显示按钮前后不变）；展开后视频宽724px、面板300px，按钮右缘与视频右缘一致；600px窄屏面板200px，按钮仍贴合视频右缘。
- confirmed: 2026-12-02，用户确认侧边按钮浮层效果符合预期。

## 2026-12-02 “更多”弹窗与窗口操作优化
- status: done（用户确认“true”，弹窗透明度和窗口拖动正常）
- request: 用户要求优化“更多”面板、使弹窗时仍看清播放器，并恢复窗口拖动。
- decisions: 保留居中对话框；遮罩完全透明（对话框卡片保持可读）；顶栏空白/品牌区可拖，交互控件不拖动。
- changes: 弹窗遮罩设为全透明、卡片保留可读底色；顶栏非交互区域通过 Tauri `startDragging()` 显式拖动，按钮/输入/菜单项排除。
- files: `src/components/TopBar.vue`、`src/composables/useWindowChrome.ts`、`src/style.css`、`tests/window-chrome.test.mjs`。
- validation: Node全套64/64、Vite build、typecheck通过；浏览器computed style为透明遮罩/无blur、面板底色不透明度0.91。原生窗口拖动需用户实际桌面确认。
- confirmed: 2026-12-02，用户确认弹窗时播放器可见且窗口拖动正常。

## 2026-12-02 原生下拉框样式
- status: done（用户确认“true”，下拉样式与菜单互斥符合预期）
- request: 用户反馈下拉框选中时外边框强调色突兀、下拉选项样式需要优化；“更多”菜单在切换其他菜单/点击顶栏其他按钮时未收起。
- changes: select 聚焦取消强调色外圈、采用低对比主题边框；option 面板文字/背景/选中/悬停态使用主题变量，精简批量列表小型 select 间距；“更多”菜单点击外部、切换语言/皮肤及 Escape 时关闭。
- files: `src/style.css`、`src/components/TopBar.vue`、`tests/theme.test.mjs`、`tests/i18n.test.mjs`。
- validation: 全套 Node 测试66/66、Vite build、typecheck通过。浏览器实测“更多”与语言/皮肤互斥、点击顶栏其他按钮关闭；select focus 无outline，选项默认/选中背景分别用 `--bg`/`--bg-selected`。Tauri API 保存错误只发生于普通浏览器预览。
- confirmed: 2026-12-02，用户确认下拉框样式及更多菜单开合符合预期。

## 2026-12-02 进度条与字幕语言/样式体验
- status: done（2026-12-03，用户确认公共弹窗与字幕设置布局合适）
- request: 修复进度条悬停导致播放器画面跳动；默认不询问语言，提供每次加载新视频时询问语言的可选项；字幕增加可配置底色/文字外观。
- decisions: 语言提示在切换媒体前弹出，取消则保留当前视频；确认后所选语言用于本视频并更新后续默认值。语言设置不再常驻字幕设置窗；在原字幕设置窗提供逐视频询问开关与字幕样式预览/设置。所有弹窗共用 DialogShell 的标题/内容/操作栏，内容滚动且底部操作栏固定；字幕设置内保持适当间距并让操作栏与推理设置统一。“每次加载新视频时询问语言”排在“同时显示原文和译文”选项下方。
- scope: `.seek-bar` 固定布局高度；统一 `loadVideo` 入口处理询问；字幕外观保存至 settings.json；中英文界面同步更新。
- implementation: 加入共享 `DialogShell.vue`，字幕设置、语言确认、推理、批量任务与模型下载窗口使用同一标题/内容/底栏结构。字幕设置控件增加间距，按钮固定在弹窗底部；字号预览仅改变文字大小。进度条用固定布局盒和独立轨道，避免hover位移且加强轨道对比。
- validation: Node 72/72、typecheck、Vite build、Rust settings tests 2/2通过。浏览器实测720/480px视口内容无滚动；360px视口内容区滚轮可滚动、隐藏滚动条，完成按钮仍可见。浏览器预览无Tauri运行环境，未验证真实IPC/桌面播放效果。
- confirmed: 2026-12-03，用户确认统一弹窗壳、底栏固定和当前留白效果符合预期。

## 2026-12-03 顶栏语言菜单翻译缺失
- status: done（2026-12-03，用户确认菜单文本正常）
- request: 用户截图反馈顶栏语言菜单显示 `subtitle.uiLocaleSystem` 等原始翻译 key。
- root-cause: `useLocalePicker.ts` 引用 `subtitle.uiLocale*`，这些字幕设置专用文案在上一轮移除，界面语言菜单因此暴露 key。
- changes: 选项翻译改归 `topbar.locale*`，中英文语言包补齐“跟随系统/简体中文/English”；i18n 测试校验所有菜单 labelKey 均有翻译。
- validation: Node 73/73、typecheck、Vite build通过。浏览器实测打开菜单显示“跟随系统 / 简体中文 / English”，不再显示原始 key；浏览器预览的Tauri API初始化报错不影响该菜单渲染检查。
- confirmed: 2026-12-03，用户确认语言菜单文本显示正常。

## 2026-12-03 进度条滑块垂直对齐
- status: done（用户已确认滑块居中，问题解决）
- request: 用户反馈底部播放进度条圆形滑块相对轨道向下偏移。
- root-cause: 自定义 WebKit range track 高4px、thumb高12px，但未设置负 margin 将滑块居中对齐。
- change: WebKit seek/volume slider thumb 添加 `margin-top: -4px`；新增样式回归测试。
- validation: Node 74/74、typecheck、Vite build通过。浏览器中进度设为50%并截图检查，滑块中心与4px轨道对齐。
- confirmed: 2026-12-03，用户确认“已居中，问题解决”。
