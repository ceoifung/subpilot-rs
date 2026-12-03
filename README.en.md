# SubPilot

English · [简体中文](README.md)

> Licensed under [CC BY-NC-SA 4.0](LICENSE), for non-commercial use only.

A local video player with bilingual subtitles. Speech is recognized (Chinese / English / Japanese / Korean, etc.) and translated in real time while you watch, with subtitles generated slightly ahead of playback (catch-up pre-rolling). All AI inference runs locally — no network required, no Python environment needed.

- **Fully local**: speech recognition and translation run on your machine (Whisper + Qwen3 GGUF); after the one-time model download, it works offline
- **Catch-up subtitles**: the recognition worker prioritizes segments closest to the current playback position and resumes from the target point after seeking
- **CPU / GPU builds**: GPU recognition + CPU translation by default, with automatic fallback when a GPU is unavailable; the device policy is configurable in settings
- **In-app updates**: CPU and GPU builds use separate signed update feeds, so a user never gets switched to the wrong variant

## Features

- 🎬 Automatic bilingual subtitles (translation + original) while playing; SRT cache makes reopening instant; HLS supported for online videos
- 📦 Batch export: generate SRT files for multiple videos in sequence, with per-file recognition language and translation target
- 📋 Playlist: playback history persisted in (`%APPDATA%\subpilot` / `~/.local/share/subpilot`); expand it from the arrow on the right of the player
- 💾 Export current subtitles; adjustable subtitle delay, font size, color and background opacity; translation-only display supported
- 🌐 UI available in Simplified Chinese / English / Follow system
- 🎨 8 light and dark skins; controls auto-hide after 2.5 seconds of inactivity in fullscreen
- ⬇ Missing models detected on first launch → in-app downloader (direct hf-mirror connection, resumable, cancellable)
- 🔄 **More → Check for updates**: shows release notes and download progress, installs and restarts after confirmation; installation is deferred while a batch export or model download is running

## Download & installation

Download the matching build from [Releases](https://github.com/ceoifung/subpilot-rs/releases):

| Platform | CPU build | GPU build |
|---|---|---|
| Windows | `SubPilot-*-windows-x86_64-cpu-setup.exe` | `...-gpu-setup.exe` |
| Linux | `SubPilot_*_amd64-cpu.deb` / `.AppImage` | `...-gpu.deb` / `.AppImage` |

- The GPU build requires an NVIDIA GPU and a recent driver (CUDA runtime bundled); choose the CPU build if you do not have a discrete NVIDIA GPU
- The GPU build bundles the CUDA runtime (`cudart` / `cublas`, etc.). An NVIDIA driver only provides the driver API, not the CUDA Toolkit, so users do not need to install the Toolkit separately
- Linux `.deb` files are for manual installation; `.AppImage` supports in-app updates
- Versions `0.2.1` and earlier do not contain updater code — **the first upgrade must be installed manually**; in-app updates work from the next version onward

## Tech stack

```
Frontend  Vue 3 + TypeScript + Vite + vue-i18n, 14 SFC components + composables
          src/main.ts only wires up startup; all UI DOM is owned by Vue
          src/platform/ is the only frontend layer that touches Tauri APIs
          (imported on demand, with browser fallbacks)
Backend   Rust / Tauri 2
  main.rs           — Tauri entry point and command registration
  subtitle.rs       — catch-up pre-roll scheduling + SRT cache + hallucination filtering / long-sentence splitting
  whisper_engine.rs — chunked speech recognition via whisper-rs (CUDA feature enables GPU)
  translate.rs      — translation via llama-cpp-2 (ChatML / robust JSON parsing)
  audio.rs          — ffmpeg subprocess extracts a 16k audio track (console window hidden on Windows)
  media_server.rs   — built-in 127.0.0.1 HTTP media server (Range / seek, works around webkit file:// CORS restrictions)
  models.rs         — model manifest + ureq downloader (resume / progress / cancellation)
  paths.rs          — cross-platform discovery of models / ffmpeg / data directories
```

Native ML inference with no Python bridge; ffmpeg is the only long-running child process. The whisper-side ggml is fully prefixed with `wsp_` in a local fork to isolate it from the llama-side ggml, avoiding duplicate ggml symbol clashes in the same process (see `.ai/memory/journal/2026-10-14-ggml-isolation-cuda-fix.md`).

## Development

```bash
npm install
npm run dev:cpu       # desktop CPU build, no CUDA required
npm run dev:gpu       # desktop GPU recognition / CPU translation, CUDA Toolkit required
npm test              # Node tests
npm run typecheck     # TypeScript type check
```

Other commands: `npm run build:cpu` / `build:gpu` create local packages; `npm run dev:gpu -- --check` only checks the environment without opening a window; `./run-dev.sh` is a one-liner for WSL.

Building from source on Windows requires the MSVC C++ toolchain and libclang for both CPU and GPU modes. The startup script checks `LIBCLANG_PATH`, the project-local `.local-tools/libclang/clang/native`, standard LLVM install locations, and Scoop LLVM. If libclang is missing, install LLVM or run `python -m pip install libclang --target .local-tools/libclang` from the project root. This is a build-only dependency; using a prebuilt program does not require it.

The GPU script automatically picks the newest CUDA Toolkit from standard install locations and injects its PATH into the child process only, without modifying system environment variables. You can specify a toolchain with `SUBPILOT_CUDA_DIR` or `CUDACXX`; when `CUDAARCHS` is unset, it tries to detect the local GPU architecture. The first build takes about 10 minutes (llama.cpp / whisper.cpp are compiled), while incremental builds are usually seconds.

Model placement: `models/whisper-turbo/ggml-model.bin` (large-v3-turbo GGML) + `models/qwen3-4b-q4km.gguf`, or simply use the in-app downloader (files go to the data directory).

### WSL notes (not applicable to native Windows development)

- webkit headers / GStreamer decoding plugins are extracted to `~/localdev/prefix` (no sudo), injected automatically by `run-dev.sh`
- `WEBKIT_FORCE_SANDBOX=0`: the webkit sandbox strips the GST plugin path environment variable
- WSL has no hardware decoding (dxgkrnl does not expose NVDEC), so seeking stutter is a platform limitation; Windows packages use hardware decoding and do not have this issue

## License

This project is licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). The full text is in [LICENSE](LICENSE).

- Allowed: share and adapt with attribution, for non-commercial purposes only
- Prohibited: commercial use
- Required: keep attribution; share adaptations under the same license

Copyright (c) 2026 ceoifung.
