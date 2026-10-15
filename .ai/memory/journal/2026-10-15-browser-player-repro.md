# 真实浏览器播放/拖拽及缓冲明暗对照

- date: 2026-10-15（Asia/Shanghai）
- intent: 用户明确要求自己起一个网页、输入流播放并拖拽观察复现，随后要求“继续”。这授权浏览器测试，未授权自动启动Tauri桌面。
- files:
  - tests/browser/repro-server.mjs：读取真实index.html生成/player-repro，注入测试专用Tauri桩；Vite配置请求port0被规范化为5173，实际URL打印在stdout，未修改正式devUrl17430。
  - tests/browser/tauri-stub.js：Tauri命令为空实现，不启动Rust/AI；真实main.js/Hls/PlayerController/CSS保持原样。
  - tests/browser/diagnostics.js：记录实际媒体、range、loading/freeze事件和最多10个帧时间样本；提供旧全屏遮罩开关，正常样式不改。
- data: 用户原始http://127.0.0.1:8765/sintel/index.m3u8；Windows Edge155；本地测试页http://127.0.0.1:5173/player-repro。

## 实际操作与证据

- 通过Computer Use浏览器工具真实输入URL、按回车、用鼠标拖动滑块；没有用脚本设置currentTime或合成seeked来冒充操作。
- 原始流当前样式下，完成约31→249秒、281→94秒、136→203秒三次拖拽，每组日志各一次seeking/seeked，pointerup/change没有造成第二次seek。
- 观测的目标帧时间样本均递增（例如249.333→249.375→...254.500，94.208→94.250→...100.375）；每轮仅有限采样，不能证明全部帧无异常。
- 原始URL这几次操作没有完整复现用户描述的“两次暗闪”，不能写成已完全定位/根治桌面问题。
- 另建明确的慢速对照路由/slow-hls/sintel/...，只代理本地固定白名单资源，TS响应人为延迟5秒；真实HLS请求与解码继续运行，未模拟播放器媒体事件。
- 慢速seek等待期间冻结帧未变、目标currentTime同为249.009且仍seeking；切换“旧全屏遮罩”前后截图直接显示同一标题画面整体变暗/恢复亮度；当前提示只在右下角。这直接验证遮罩效果，但不等于原始流自然触发两次遮罩周期。
- 截图工具的首张有时早于CSS实际合成，连续截图后保存第二张；没有把DOM可见当成已上屏。
- Browser回车可能立即选择语言弹窗默认按钮，复现页start_subtitle_engine仅返回明确测试桩说明，始终无AI计算；此处没有修改正式交互。

## 产物

- C:/Users/ceoifung/.codex/visualizations/2026/10/15/01a13d49-de4e-7b00-8079-2c005c7085e4/player-old-overlay.jpg
- 同目录player-current-indicator.jpg：同一冻结帧的当前样式对照。
- 同目录seek-forward.txt、seek-backward.txt、seek-third.txt：三轮实际浏览器事件与帧时间记录。
- 同目录player-browser-test.jpg：最终测试页截图。
- 页面保留供用户继续操作，视频已暂停；测试服务保持在5173（本次exec session29673），勿将它误作17430的正式Vite服务。

## 验证与边界

- 独立审核pass-with-notes，无P0/P1；16项既有Node回归通过。
- 三个新增脚本node --check通过；测试页真实HTTP/模块加载、HLS播放和鼠标拖拽已完成；生产代码未修改，本次不重新构建Rust。
- 未启动Tauri窗口；用户许可从“后台模拟”扩展到浏览器操作已记入active。
- Edge/Chromium与WSL WebKit/GStreamer是不同渲染路径。不能用本轮Edge未复现来排除WSL问题，不能把慢速对照当原始网络条件。
- 未完整运行Rust识别/翻译；测试页只验证视频播放与前端状态。
- pitfalls: 单帧截图可能滞后DOM状态；rangethumb两端需计入约8px内缩，否则在最大值从rect.right起拖会落在元素外，表现为只有pointerup而无pointerdown。
- follow-ups: 用户可在保留页复核相同感受；若Edge原始流仍正常而桌面持续闪，下一步应做同环境WebKit证据采集，勿反复盲改播放逻辑。

distilled: 2026-10-15
