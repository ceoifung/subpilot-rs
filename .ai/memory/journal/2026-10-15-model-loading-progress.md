# 底部翻译进度复用为启动模型加载状态

- date: 2026-10-15（Asia/Shanghai）
- intent: 用户要求“翻译进度条那里，同时复用作为模型加载的进度条，好让用户知道，模型是否加载完毕”。
- branch: main / fd81bdc；保留全部既有暂存/未暂存改动，未提交，不启动UI。
- files: inference.rs新增loading数据，subtitle.rs ModelCache发布阶段；新src/model-loading.mjs与tests/model-loading.test.mjs；main.js底栏轮询、index.html ARIA、style.css光带；inference_device_check例后台观测。

## 实现

- InferenceStatus.loading为pending/preparing/whisper/translate/ready/waiting_models/error，含message/completed/total；DeviceState增加Loading。
- native加载与GPU预检整个期间标记Loading；仅成功装入缓存才计数，两个模型均CPU/GPU就绪后才ready。查询只用短status锁，不等待全局模型加载锁。
- 缺模型/规划等待模型发布waiting_models；真正初始化错误发布error；preload识别失败直接返回，避免get_translate再次重复加载识别和错误闪变。
- 前端立即轮询、800ms刷新，防重叠；加载优先底栏但批量面板继续更新；ready后交还字幕/批量进度，空闲ready只播报一次以保留后续通知。
- 原生封装无逐字节百分比回调；完成模型数底色+活动光带反映真实阶段。失败/缺失停动画，ARIA标注完成数，减少动画偏好下停用光带动画。
- 模型状态查询短暂失败保留已知加载；批量状态查询失败不阻止显示模型状态。

## 验证

- Node30通过（新增9项阶段/错误/交接/查询/批量同步/防重叠/避免重复播报），CPU/CUDA两版Rust12通过（另2网络ignore，新增完成/失败计数测试）。
- Vite、CPU/CUDA构建及git diff --check通过；独立审查pass-with-notes无P0/P1，P2重复写role=status文本已修并补测试。
- 真实后台ModelCache日志/tmp/subpilot-model-loading-real.log：pending0→preparing0→whisper0→translate1→最终ready2；同时预载/翻译先请求，没有重复加载，未启动任何界面。
- 实际自动模式为WhisperGPU/翻译CPU；本轮验证加载阶段，不重复声称闪烁已解决。

## pitfalls与边界

- “模型文件齐全”与“模型初始化完毕”不同，不能用下载面板modelsReady判断推理可用。
- 加载第2个模型不表示已完成2个；翻译加载中仍为1/2完成，ready包括已有GPU state/context预检。
- 加载锁若与状态查询共用会使进度不可见；保持cache→status锁顺序且status只短时更新。
- 真正渲染外观未验收；本轮按用户约定仅后台验证。

distilled: 2026-10-15
