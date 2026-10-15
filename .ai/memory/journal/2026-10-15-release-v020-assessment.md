# 2026-10-15 v0.2.0 发版评估（未动代码）

- task: 用户问"怎么发版本、GitHub Action 是否需要改"。只做评估，未改任何文件。
- pipeline 现状: 私有 build-trigger.yml（tag v* → dispatch subpilot-pub）语言无关不需改；pub build.yml 四路矩阵（win cpu/gpu nsis + ubuntu22 cpu/gpu deb）大体覆盖新代码：npm ci 吸收 hls.js 等新依赖、third_party 813 文件已入库、[patch.crates-io] 相对路径 CI 可用、Linux objcopy 兜底有 build-essential、缓存路径 crate 名未变。
- 发现1(must, 仓库侧): tauri.conf.json `resources` 只有 `ffmpeg/bin/*`，无 `cuda/*` → pub workflow 复制到 src-tauri/cuda/ 的 cudart/cublas DLL 根本不会进 NSIS 包，v0.1.2 Windows GPU 版即带此坑（从未实测）。修法: resources 加 `"cuda/*"`。
- 发现2(should, 仓库侧): llama-cpp-sys-2 build.rs:376 硬编码 CMake RelWithDebInfo → v0.1.2 GPU deb 359MB vs CPU 5MB。修法: src-tauri/Cargo.toml 加 `[profile.release] strip = true`（对最终链接产物剥离，deb/nsis 同时受益）。
- 风险: whisper-rs-sys fork 的 Windows MSVC 路径（词法改名 + /FORCE:MULTIPLE, 无 objcopy 层）从未编译过；v0.1.2(10-13) 早于 fork(10-14)。建议先打 v0.2.0-rc* tag 全链路演练（build-trigger 对 v* 自动触发，pub 也支持 workflow_dispatch）。
- 小瑕疵: pub build.yml release notes 末句重复一遍"模型请见…"。
- 发版流程: 版本三处已一致 0.2.0(package.json/tauri.conf/Cargo.toml, 工作区未提交) → commit → tag v0.2.0 → push tag → `gh run watch`。同版本重打 tag 需先删旧 Release（skill pitfall #7）。
- distilled: 发版流程已沉淀至 faq（怎么发版）

## 后续: 修复已落地（同日, 用户同意后）

- 仓库侧两处已改（在工作区, 随用户下次提交）: tauri.conf.json resources 加 "cuda/*"；src-tauri/Cargo.toml 末尾加 [profile.release] strip=true；新建 src-tauri/cuda/.gitkeep（**untracked, commit -a 不会带上, 需显式 git add**）。
- pub 仓库 build.yml 重复文案已删并直推 main（commit 33b36d3, 经 contents API）。
- 校验: JSON/TOML 解析通过; resources=['ffmpeg/bin/*','cuda/*'], strip=True。
- 剩余动作(用户): git add cuda/.gitkeep → 提交 → 打 v0.2.0-rc1 演练（自动触发四路构建, 重点观察 Windows×fork 首次编译）→ 全绿后 v0.2.0。
