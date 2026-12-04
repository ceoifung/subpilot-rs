# 当前版本换模型的现状与限制

- date: 2026-12-04
- intent: 用户问「现在不可换模型的版本如何换模型、能否换任意模型」。
- finding: UI 上「更多 → 模型管理」只有查看/打开目录/刷新/下载，`ModelManagerPanel.vue:73` 的“更换模型 · 即将开放”按钮 disabled；但引擎按固定文件名从 models 目录加载，所以可手动替换文件。
- paths: ASR `whisper-turbo/ggml-model.bin`（另有 `whisper-large-v3-turbo.bin`、`ggml-large-v3-turbo.bin` 备选）；翻译 `qwen3-4b-q4km.gguf`（另有 `qwen3.5-4b-abliterated.q4km.gguf`）。`SUBPILOT_MODELS_DIR` 环境变量是权威目录；默认 Windows `%APPDATA%\subpilot\models` / Linux `~/.local/share/subpilot\models`。
- constraint: 模型在启动时 preload 进 ModelCache，替换文件后必须重启。UI 只按文件是否存在判断就绪，不校验模型身份/哈希；显示体积来自 MANIFEST。
- constraint: ASR 必须是 whisper.cpp 兼容 GGML，且 DTW 预设硬编码 `LargeV3Turbo`（whisper_engine.rs:86-92），换其他 Whisper 模型需同步改预设，否则时间戳可能漂；非 Whisper 架构不支持。
- constraint: 翻译必须是 llama.cpp GGUF，提示词是 ChatML（`<|im_start|>`）且要求输出 `[{"id":n,"zh":"..."}]`（translate.rs:138-152）；不同 chat template 或 base 模型难以正常工作。context 4096、生成上限 1200 token，显存/内存需容纳两个模型。
- files: 无代码改动；仅诊断与说明。
