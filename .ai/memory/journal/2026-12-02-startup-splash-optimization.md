# 2026-12-02 启动首屏：隐藏窗口，初始化完成后显示

## 问题

启动后窗口先黑一段（约 1.5–2 秒）才出现界面，用户明确不接受黑窗口，也不要 splash。

## 尝试 1：双窗口 splash（已回退）

`main` visible:false + 独立 `splash` 窗口 + `app_ready` 切换。
用户实测 splash 一闪而过，之后仍有较长空白，总时长更久。

原因：WebView2 在窗口隐藏时不渲染，`show()` 后才开始首帧合成。
splash 关闭时主窗口还没画面，等于把黑屏挪到后面，还多一次窗口切换。

## 尝试 2：单窗口内联启动画面（已回退）

`index.html` 内联 `#bootSplash`，主窗口 visible:true，DOMContentLoaded 后淡出。
用户明确表示不要 splash，且黑窗口依然存在。

## 最终方案：主窗口隐藏，初始化完成后显示

1. `tauri.conf.json`：`main` 窗口 `"visible": false`，背景 `#0d0f14`。
2. `index.html`：删除所有启动画面 DOM/样式/内联脚本。
3. `src-tauri/src/main.rs`：
   - `app_ready` 命令：`main.show()` + `set_focus()`（幂等）。
   - `setup` 内 spawn 5 秒兜底线程：脚本异常时强制显示，避免进程在跑却看不到窗口。
4. `src/main.js`：
   - `settingsReady.then(...)` 后 `setTimeout(0)` 调 `app_ready`——此时设置已加载、主题已应用、
     首屏 DOM/CSS/脚本初始化完成，窗口一出现就是完整界面。
   - hls.js 按需 `import('hls.js')`；`attachRemoteSource` 改 async 并校验换源。
   - `preload_models` 延后 400ms。

## 结果

- 主包 648KB → 53.8KB（gzip 17KB）；hls 独立 chunk 596.6KB。
- 启动期间不出现任何窗口，Windows 显示等待光标；初始化完成后窗口直接以完整界面出现。

## 验证

- `node --test tests/*.test.mjs`：49/49。
- `npm run build`：成功。
- `cargo check --bin subpilot`：通过（仅 whisper-rs-sys build script 与 models.rs 的原有警告）。

## 补充：show 后仍有短暂黑屏（2026-12-02 二次修复）

用户反馈改为 `visible:false` 后黑屏变短但仍存在。

根因：WebView2 走 Chromium 的原生窗口遮挡检测（`CalculateNativeWinOcclusion`），
窗口 `visible:false` 时判定为不可见 → 暂停渲染 → `show()` 后才开始合成首帧，
这段合成时间就是残留黑屏。

修复：
1. `tauri.conf.json` 的 main 窗口增加 `additionalBrowserArgs`：
   `--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion
    --disable-backgrounding-occluded-windows --disable-renderer-backgrounding`
   （必须保留 wry 默认的前三个 feature 禁用项，自定义参数会整体覆盖默认值。）
2. `app_ready` 改为"置顶 → show → 取消置顶 → 聚焦"，参考用户提供的
   psvmc.cn Tauri 窗口技巧文章，保证首次出现一定在前台。
3. `setup` 里额外 `center()` 一次，兼顾多显示器。

参考文章：https://www.psvmc.cn/article/2026-04-18-tauri-common-window-tips.html
其 `visible:false` + 初始化后 `show()` 的做法本项目已在用；
其"Windows 黑屏=控制台子系统"一节不适用（本项目 main.rs 已声明
`windows_subsystem = "windows"`，PE 头 Subsystem=2）。

若仍残留黑屏，下一步方案：窗口先在屏幕外 show（触发渲染），120ms 后移到居中位置。

## 二次修复无效后的最终方案：屏幕外预渲染（2026-12-02 三次修复）

用户反馈加 `CalculateNativeWinOcclusion` 等参数后仍"先黑屏再出画面"。

判断：该机器 WebView2 在窗口不可见时连渲染进程都不启动，命令行参数压不住。
改为不依赖浏览器行为的结构性方案：

1. `tauri.conf.json`：main 窗口去掉 `center`，改 `"x": -32000, "y": -32000`（屏幕外创建）。
2. `app_ready`：`main.show()`（此时窗口在屏幕外，触发 WebView 真实合成）
   → spawn 线程 sleep 220ms → `main.center()` + `set_focus()`。
   用户看到的第一个画面就是已渲染完成的界面。
3. `setup` 兜底：5 秒后若仍不可见，`show()` + `center()` + `set_focus()`。
4. 删除 setup 里原有的 `center()`（否则窗口会在隐藏状态下被移到屏幕中央，show 时又黑）。

副作用：窗口在屏幕外 show 期间任务栏可能先出现图标约 0.2 秒；窗口是"直接出现"而非淡入。

## 用户要求回归文章方案（2026-12-02 四次修复，当前实现）

用户明确指出屏幕外方案偏离参考文章，要求严格按
https://www.psvmc.cn/article/2026-04-18-tauri-common-window-tips.html 实现。

当前实现：
1. `tauri.conf.json`：main `visible: false`、`center: true`，保留 `additionalBrowserArgs`
   （禁用 occlusion 与后台节流，保证窗口隐藏时 WebView 仍在渲染）。
2. `main.rs` `app_ready`：与文章完全一致——`set_always_on_top(true)` → `show()` → `set_always_on_top(false)`。
3. `main.rs` 新增 `set_window_bg`：show 之前把窗口背景色设为当前主题背景色，
   消除"窗口默认深色 → 页面主题色"之间的色差闪动。
4. `main.js`：`settingsReady`（配置加载 + 主题应用）完成后，先 `set_window_bg` 再 `app_ready`。
5. `setup` 5 秒兜底显示。

## 窗口放大动画（2026-12-02 五次修复，当前实现）

用户提出：既然 show 时必然有一小段空白，能否让窗口从小到大缩放展开，让空白阶段看起来是"窗口在长大"。

Tauri 没有窗口动画 API，实现方式：

- `app_ready` 中先临时 `set_min_size(200×150)`（否则被配置的 960×640 卡住），
  `set_size` 到 55% 尺寸 → `center()` → `show()`。
- spawn 线程逐帧 `set_size` + `center()`，10 帧、每帧 18ms、`easeOutCubic` 缓动，
  从 55% 放大到 1280×800（按 scale_factor 换算物理像素）。
- 动画结束后恢复 `min_size(960×640)` 并 `set_focus()`。
- 动画期间 WebView 完成首帧合成，放大结束正好是完整界面。

未采用 Windows `AnimateWindow`：与 DWM/WebView 组合经常不生效，且会阻塞调用线程。

可调参数：起始比例 `0.55`、`FRAMES = 10`、`18ms`。




## 边界
- WebView2 初始化期（0.3–1s）无法用任何 Web 方案覆盖：此时浏览器进程尚未启动，
  HTML/CSS/JS 都还不存在；Tauri 也没有原生绘制入口。
- 官方 Splashscreen Lab 的 splash 窗口本身也是 WebView，同样要等初始化，盖不住这段。
- 若必须"点开立刻有反馈且不黑"，只能做 Win32 原生 splash（GDI 绘制，非 WebView），
  需要在 Rust 侧直接创建窗口，工作量和维护成本都显著更高。
- 待实测：`show()` 之后是否还有短暂空白帧（取决于 WebView2 在隐藏窗口下是否提前合成）。
- distilled: 2026-12-02
