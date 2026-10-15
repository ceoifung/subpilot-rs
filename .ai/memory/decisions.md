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
