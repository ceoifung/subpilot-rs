# GPU 包里 cuda/ffmpeg 目录为空的原因

- date: 2026-12-04
- intent: 用户发现 v0.2.3 GPU 安装包里 `cuda` 和 `ffmpeg` 文件夹为空，问是不是本次改动导致、为什么以前不这样。
- finding: 不是 `ed2d813`（本次修复）引入。仓库里 `src-tauri/cuda/` 与 `src-tauri/ffmpeg/bin/` 只跟踪 `.gitkeep`（`git ls-files` 确认），本地也只有一个 0 字节 `.gitkeep`。`tauri.conf.json` 的 `bundle.resources` 写的是 `ffmpeg/bin/*`、`cuda/*`，所以构建时只会把空目录打进去。
- root-cause: 自包含 workflow 在 `fbf6df2` 引入时漏掉了 `subpilot-pub/build.yml` 里的「安装前端依赖 + 准备 ffmpeg/CUDA 运行库」步骤：pub 会 `cp "$(command -v ffmpeg)" .../ffmpeg/bin/ffmpeg` 或下载 BtbN `ffmpeg.exe`，Windows GPU 还会把 `cudart64_*.dll`/`cublas64_*.dll`/`cublasLt64_*.dll` 拷进 `src-tauri/cuda/`。当前 release.yml 只有 `npm ci` + CUDA toolkit 安装（编译器），没有任何把运行库拷进资源目录的步骤。v0.2.2 CI 日志也搜不到 ffmpeg/cudart 拷贝痕迹。
- impact: 之前由 pub 打包时资源是运行时填入的；现在自包含打包后，Windows GPU 用户拿不到 CUDA runtime DLL 与 ffmpeg.exe，`paths::find_ffmpeg()` 只能回退到系统 PATH 的 `ffmpeg`，普通用户机器上通常没有。
- fix-direction: 在 release.yml 的 build job 中、构建前恢复资源准备步骤（Linux 拷系统 ffmpeg；Windows 下载 BtbN ffmpeg.exe；Windows GPU 从 CUDA_BIN 拷 cudart/cublas DLL）。Jimver action 未显式设置 `CUDA_BIN`，需确认其 CUDA_PATH/output 或补一个显式路径。
- executed: 已在 release.yml 的 `npm ci` 之后、`Build and sign update artifacts` 之前加「准备 ffmpeg / CUDA 运行库资源」步骤：Linux 拷 `command -v ffmpeg`；Windows 下载 BtbN zip 解出 ffmpeg.exe；Windows GPU 用 `dirname "$(command -v nvcc || command -v nvcc.exe)"` 定位 CUDA bin 并拷 cudart64/cublas64/cublasLt64 DLL。Jimver action 已把 CUDA_PATH/bin 加入 PATH，空 sub-packages 在 Windows network 模式会安装完整 toolkit。
- validation: `npm test` 108/108（新增回归测试断言资源准备在构建之前、包含 ffmpeg 与三类 DLL 拷贝）；抽出该 run 块做 `bash -n` 通过。未提交、未打 tag。
- files: `.github/workflows/release.yml`、`tests/release-workflow.test.mjs`。
- v0.2.4 follow-up: 运行 47250055024 的 `build-ubuntu-22.04-cpu` 在资源准备步骤失败，日志 `cp: cannot stat '': No such file or directory`，即 `command -v ffmpeg` 在 ubuntu-22.04 runner 上取空（当前 apt 依赖列表没装 ffmpeg；pub 的 Linux 依赖列表里有 ffmpeg）。Windows CPU 已成功，说明 Windows 下载分支可用。已在 `Install linux system deps` 的 apt 列表补 `ffmpeg`，并在回归测试里断言该依赖存在；npm test 108/108。改动未提交/未打 tag。
