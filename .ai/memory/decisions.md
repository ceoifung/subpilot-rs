# 决策记录

> 记“为什么”；历史设计以来源注明，不把待修方案写成已实施决策。

## D-001 以当前分支与实测证据为索引基线 (2026-10-14)
- decision: 初始化地图覆盖 main / fd81bdc；历史 CONTEXT、未接入桥接代码、Android 分支工作明确标注边界。
- reason: 旧文档仍称界面未编译、批量导出未实现；与当前代码和运行验证不符，容易让接手者重复搭建或改错模块。
- impact: code-map、active、progress；后续状态变化更新快照，而非覆盖旧证据。

## D-002 用本地 HTTP Range 提供媒体（既有设计） (2026-10-14)
- decision: 当前 main 的 loadVideo 通过 get_media_url 获取 127.0.0.1 服务 URL。
- reason: WebKit 对 file/asset 跨源本地视频有限制；Range 用于流式读取与 seek。
- source: `src-tauri/src/media_server.rs`、`src/main.js`、`src-tauri/src/main.rs`。
- impact: 视频播放问题先路由媒体服务与播放器，不按旧 CONTEXT 的 asset 播放路线排查。

## D-003 按用户要求保留 Android 修改后切回 main (2026-10-14)
- decision: Android 未提交工作完整存入 stash，再切 main 进行只读审计与 GPU 运行测试。
- reason: 用户明确要求检查 main；跨分支混入修改会让测试结论失真。
- impact: Android 工作的恢复位置在 active；本次 code-compass 初始化不恢复 stash、不合并分支。

## D-004 双 ggml 符号隔离: 源码改名 + objcopy 兜底, 按"定义位置"分类 (2026-10-14)
- decision: whisper-rs-sys 本地 fork (third_party/) 两层隔离 — ①android 方案的 -include 符号改名扩展到 .cu/.cuh 与 nvcc; ②编译后 objcopy 按 DWARF 定义位置分类, 只重命名定义在 whisper.cpp 树内的符号(定义+未定义引用成对改)。
- reason: 严格链接无法发现"弱符号/未定义引用被对面同名实现顶掉"的静默串用; 按命名空间黑名单豁免(std/CUB)是打地鼠, 换成"符号是谁定义的"这一不变判据。
- evidence: 三次迭代 — 只改定义→量化函数串用段错误; 全量改→std::vector dtor 空调用静态初始化即崩; 位置分类→联合冒烟通过(详见 journal 2026-10-14-ggml-isolation-cuda-fix.md)。
- impact: 构建依赖 binutils(nm/objcopy)与 -g/-lineinfo; 严禁恢复 --allow-multiple-definition; Windows/MSVC+CUDA 路径需换 llvm-objcopy 后再验。


## D-005 先修seek状态与会话，点播按覆盖窗口抽取 (2026-10-15)
- decision: 不将“JS无解”当确定事实，不强制整片转存MP4；seek保留旧帧并核对目标帧，点播字幕使用有界未覆盖窗口。
- reason: 主动隐藏与恢复竞态已可复现；整片转存会增加首播等待，且不能修掉共享会话状态。点播分窗避免下载远超识别进度及回填重复。
- evidence: 2026-10-15-player-seek-fix journal；16前端桩+5引擎单元+2真实HLS抽取测试通过，未进行GUI渲染验收。
- impact: player-controller、main.js、字幕调度与audio进程；直播媒体时间映射仍单独待做。


## D-006 CPU翻译必须显式排除GPU设备与算子卸载 (2026-10-15)
- decision: CPU权重层数0、设备空列表、KQV/op_offload=false；当时GPU由环境变量启用，应用选择策略已由D-007替代，CPU参数要求仍保留。
- reason: 当前依赖default=-1全GPU，与原“CPU”日志相反；只改0层仍有606MiB CUDA计算缓冲。
- evidence: 实际CPU/GPU前后加载与The End.翻译日志；详见translation-cpu-device-policy journal。
- impact: 翻译策略和设备诊断例；资源错误已修，闪烁因果仍待同环境A/B。

## D-007 跨硬件设备选择，启动冻结模型组合 (2026-10-15)
- decision: 设置提供自动/CPU/GPU，默认自动；CPU同时关闭识别/翻译GPU，GPU尝试两者；自动整体估算Whisper权重×1.5+1GiB、翻译权重+1.5GiB及2GiB播放余量，优先ASR。
- reason: 默认CPU不能作为强显卡的最终策略；原“GPU竞争导致闪烁”未证实。stop后台join仍持旧Arc，热切换会重叠模型，因此保存后明确重启生效。
- lifecycle: 先读设置再建共享缓存；一次预算、统一加载锁、ASR先加载，播放/批量/预载共用。查询显存超时2秒回收；不可靠查询时auto CPU，手动GPU仍可尝试。
- fallback: 查运行时设备避免静默CPU误报；GPU试建WhisperState/LLM context，初始化返回错误时CPU重试；不可恢复native错误与后续外部显存变化不保证自动恢复。
- evidence: 后台真实auto=GPU/CPU、cpu=CPU/CPU、gpu=GPU/GPU；CUDA_VISIBLE_DEVICES=-1下gpu回退CPU/CPU，实际ASR/翻译均成功；独立复审无P0/P1。

## D-008 模型加载以阶段与完成模型数复用处理底栏 (2026-10-15)
- decision: 缓存发布真实加载阶段和完成数；底栏活动光带表示处理中，ready后交还字幕/批量进度，错误/缺失停止动画。
- reason: 原生加载封装没有字节级百分比，不能以时间推算；初始化状态必须可查询，不能让加载长锁阻塞状态短锁。

## D-009 Vue 作为界面 DOM 与交互的唯一所有者 (2026-12-02)
- decision: Vue 组件负责渲染界面与处理交互；业务编排模块通过 composable 注册 action 并更新共享响应式状态，不直接维护同一 UI 节点。
- reason: Vue 与外部脚本同时绑定/修改同一 DOM 会造成交互状态分裂；main.js 顶层执行错误还可能阻断后续 action 注册，需用运行时验证补足构建检查。
- impact: `src/App.vue`、`src/components/`、`src/composables/`、`src/main.js`；新增 UI 行为应覆盖状态契约、导入注册与实际浏览器布局。

## D-010 弹窗共用固定操作栏外壳 (2026-12-03)
- decision: 字幕设置、语言确认、推理、批量任务和模型下载共用 DialogShell 的标题栏、滚动内容区与固定底栏；内容区可滚动但隐藏滚动条。
- reason: 各弹窗底部按钮此前位置不一致；短视口下内容滚动不能挤掉完成/关闭操作。
- impact: `src/components/dialogs/DialogShell.vue` 与各弹窗内容组件；保持各面板自身宽高/内容样式可定制。

## D-011 迁移完成标准：删除「假 DOM 适配器」与源码切片测试 (2026-12-03)
- decision: 判定「Vue 迁移完成」不看界面是否由 Vue 渲染，而看三件事：①组件外无 `getElementById`/`textContent=`/`setAttribute`；②入口只做启动编排；③Tauri 只出现在 `platform/tauri.ts` 桥接层。业务逻辑必须是可 import 的 composable。
- reason: D-009 之后界面确已由 Vue 渲染，但 `main.js` 仍按 id 取节点、用 `statusAdapters` 伪造 `textContent`/`style.setProperty`/`setAttribute` 骗过旧模块，把 DOM 所有权问题藏了起来；测试靠字符串切片执行源码，重构时不断改边界，掩盖了耦合。
- impact: `src/main.ts`、`src/composables/*`、`src/platform/tauri.ts`、`src/model-loading.mjs`、`tests/*`。新增功能应写 composable + 直接 import 的测试，不得再引入 DOM 形适配器或源码切片用例。
- evidence: journal/2026-12-03-pure-vue-migration.md；Node 73/73 + typecheck + build + CDP 浏览器冒烟零错误。

## D-012 固定运行时状态集中映射，未知错误保留原文 (2026-12-03)
- decision: 界面固定文案使用 locale keys；Rust 返回的已知固定/参数化状态由 `localizeRuntimeMessage()` 映射，未知错误文本保持原样。
- reason: 现有后端 API 返回自由文本，任意操作系统或底层错误无法安全地靠翻译覆盖；保留原文可避免丢失诊断细节。
- impact: `src/i18n/index.ts` 与中英文语言包；新增长期稳定的错误契约时优先迁移到结构化错误码和参数。
