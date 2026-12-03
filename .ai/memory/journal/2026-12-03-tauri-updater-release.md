# 2026-12-03 接入 Tauri Updater + CPU/GPU 分源签名发布

## 背景
用户规划开源 subpilot-rs，希望接入应用内更新；现状是 build-trigger.yml dispatch 到 subpilot-pub 四路构建，无 updater。要求：CPU/GPU 更新源分离、签名私钥仅存 Secret、汇总任务统一发布、Windows 保留 NSIS + 更新产物、Linux 加 AppImage。

## 已实现
- 依赖：Rust 侧 tauri-plugin-updater 2 + tauri-plugin-process 2；JS 侧 @tauri-apps/plugin-updater ^2.14.1 + @tauri-apps/plugin-process ^2（运行时依赖）。
- 注意 API：updater 插件无 `init()`，必须用 `tauri_plugin_updater::Builder::new().build()`；权限是 `process:allow-restart`（不是 allow-relaunch）。cargo check 已捕获并修正这两点。
- `src/composables/useUpdater.ts`：按真实 API 实现 check() 返回 null 判无更新；下载事件 Started(contentLength)/Progress(chunkLength)/Finished 累加；版本说明取 Update.body；动态 import 插件（浏览器/Node 降级）；启动 3s 后静默检查不弹窗不安装；批量/模型下载忙时延后安装；install() 后 process.relaunch()（Windows 上安装器自行退出）。
- UI：TopBar「更多」加“检查更新”项（后台发现新版显示小圆点）；UpdateDialog.vue（DialogShell）展示版本说明、进度、确认安装重启；useOverlays 加 updateOverlay；App.vue 挂载；i18n 中英文 update.* 与 topbar.checkUpdate。
- CPU/GPU 分源：src-tauri/updater.cpu.json 与 updater.gpu.json 各写 latest-cpu.json / latest-gpu.json endpoint；scripts/desktop.mjs 在 build 时按 mode 注入 --config；默认 tauri.conf.json 的 endpoint 指向 latest-cpu.json 作兜底。Rust get_build_variant 命令按 cuda-whisper feature 返回 cpu/gpu 供 UI 展示。
- 签名：本地 `tauri signer generate` 生成密钥对，公钥写入 tauri.conf.json；私钥与密码在 gitignore 的 .tauri-keys/（本地留档，需上传 GitHub Secret）。
- 发布：新增 .github/workflows/release.yml（打 tag 触发，四路矩阵 build + 单一 publish 汇总）。createUpdaterArtifacts 放 src-tauri/release.conf.json，仅 CI（SUBPILOT_RELEASE_BUILD=1）叠加，避免本地缺密钥构建失败。scripts/generate-update-manifest.mjs 生成两份清单，签名内容内联。旧 build-trigger.yml 改名为 .disabled 避免与自包含发布双触发。

## 验证
- npm run typecheck、npm test（100/100）、npm run build 全部通过。
- cargo check（CPU 默认 feature）通过（仅 models.rs 原有 unused_mut 警告）。
- generate-update-manifest.mjs 用模拟资产验证 CPU/GPU 清单的 signature/url 正确内联、互不串版。
- 新增 tests/updater.test.mjs（10）与 tests/release-workflow.test.mjs（8）锁定 API 契约与发布结构。

## GitHub 侧配置（已由 gh CLI 完成，2026-12-03）
- 通过 gh 在 ceoifung/subpilot-rs 设置两个 Secrets：TAURI_SIGNING_PRIVATE_KEY（来自 .tauri-keys/updater.key）、TAURI_SIGNING_PRIVATE_KEY_PASSWORD（来自 .tauri-keys/password.txt）。gh secret list 已确认（2026-12-03T07:08Z）。
- 仓库默认 workflow 权限 read，但 release.yml 显式 `permissions: contents: write` 可创建 Release；Actions enabled/allowed_actions=all。
- 保留原有 PUB_TRIGGER_TOKEN secret（build-trigger.yml.disabled 已停用，留作回退）。

## 待验证
- GitHub Secrets 已配置完成（见上）。
- 仓库开源后 endpoint 的 repo 名需与实际一致（当前 ceoifung/subpilot-rs）。
- RUST_TOOLCHAIN 设为 1.94（updater 插件 MSRV），需在四路 CI 首次实跑确认可用；win-2022 + CUDA 12.4 的 fatbin 自检沿用既有 pub workflow 经验。
- Windows NSIS / Linux AppImage 更新产物的实际文件名需首次 CI 用真实产物核对 Collect 步骤的 find 模式。
- 真机升级链路（签名失败/离线/取消/重启）与 0.2.1→新版首次手动升级需测试版 Release 验证。
