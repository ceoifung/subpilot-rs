# 2026-12-02 启动自动弹出三个面板（批量导出/推理设备/字幕设置）

## 现象

用户构建桌面端后启动，未点击任何按钮，依次/同时出现三个面板：
批量字幕导出、AI 推理设备、字幕设置，关掉后才进入播放界面。

## 排查

- 当前源码 `src/main.js` 中三个面板只有 click 监听会打开，没有任何启动自动打开的代码。
- `index.html` 四个 `.batch-overlay` 均有内联 `style="display:none"`。
- `dist/index.html`（2026-11-30 18:01）与压缩后 JS 同样只有点击才打开。
- 用静态服务器 + Chrome headless 截图 `dist` 首屏：干净，无任何弹窗。
- 结论：用户运行的那份 exe 内嵌的前端不是当前 `dist`（更早构建或内联隐藏被改丢）。

## 根因（隐患）

`src/style.css` 的 `.batch-overlay { display: flex }` 是作者样式，优先级高于 `hidden` 属性的
UA 样式 `display:none`。四个面板完全靠内联 `style="display:none"` 隐藏——一旦 HTML 被重写、
压缩或改动时丢掉内联样式，三个面板会在启动时同时铺满屏幕，与用户截图完全一致。

## 修复

1. `index.html`：四个 overlay 增加 `hidden` 属性（内联 display 保留，双保险）。
2. `src/style.css`：新增 `.batch-overlay[hidden], .batch-overlay[aria-hidden="true"] { display:none !important }`。
3. `src/main.js`：新增 `setOverlay(target, open)` 统一开关（同步 `hidden` 与内联 display），
   启动时对所有面板执行一次 `setOverlay(id, false)` 守卫；所有打开/关闭点改用该函数。
4. 测试桩补 `setOverlay`（inference-settings / model-overlay），行为断言不变。

## 验证

- `node --test tests/*.test.mjs`：49/49 通过。
- `npm run build` 成功；产物 index.html 四个 overlay 均带 `display:none hidden`。
- 新 dist 首屏 headless 截图无弹窗。

## 遗留

用户手上的旧 exe 仍会弹，需清理旧 dist 后重新构建（tauri build 的 beforeBuildCommand 会重建 dist）。
未做 Rust 侧改动，未重新打包 exe。
- distilled: 2026-12-02
