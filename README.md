# SubPilot (Rust/Tauri)

SubPilot 双语字幕播放器的 Rust 重写版。

## 架构
- **前端**: HTML/CSS/JS (Vite) — 视频播放器 + 字幕浮层
- **后端**: Rust (Tauri v2) — 追赶式预跑引擎
- **识别**: whisper-rs (规划中)
- **翻译**: llama-cpp-2 (规划中)

## 开发
```bash
npm install
npm run tauri dev
```

## 构建
```bash
npm run tauri build
```
