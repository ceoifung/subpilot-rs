import { createI18n } from 'vue-i18n';
import zhCN from './locales/zh-CN.json' with { type: 'json' };
import enUS from './locales/en-US.json' with { type: 'json' };

export const SUPPORTED_LOCALES = ['zh-CN', 'en-US'] as const;
export type AppLocale = (typeof SUPPORTED_LOCALES)[number];
export type UiLocaleSetting = 'system' | AppLocale;

const messages = {
  'zh-CN': zhCN,
  'en-US': enUS,
};

export const i18n = createI18n({
  legacy: false,
  locale: typeof window === 'undefined' ? 'zh-CN' : resolveUiLocale('system'),
  fallbackLocale: 'zh-CN',
  messages,
  missingWarn: false,
  fallbackWarn: false,
});

/** 把设置值（system / zh-CN / en-US / 浏览器语言标签）归一到已支持的语言。 */
export function resolveUiLocale(value: string | null | undefined): AppLocale {
  if (value === 'zh-CN' || value === 'en-US') return value;
  if (value && value !== 'system') {
    const lower = value.toLowerCase();
    if (lower.startsWith('zh')) return 'zh-CN';
    if (lower.startsWith('en')) return 'en-US';
  }
  const browser = typeof navigator !== 'undefined' ? navigator.language : '';
  return browser.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US';
}

/** 非组件模块（播放会话、状态轮询等）使用的翻译入口。 */
export function t(key: string, params: Record<string, unknown> = {}): string {
  return String((i18n.global as any).t(key, params));
}

const runtimeMessageKeys: Record<string, string> = {
  '引擎启动中...': 'status.engineStarting',
  '批量任务开始': 'batch.started',
  '正在读取AI模型状态…': 'status.readingModels',
  '处理进度': 'status.processingAriaLabel',
  '模型加载进度': 'status.loadingProgress',
  '未加载': 'inference.devicePending',
  '缓冲中…': 'player.loading',
  '定位中…': 'player.seeking',
  '解码缓冲中…': 'player.decoding',
  '重新定位拉流…': 'player.relocating',
  '⟳ 翻译中…': 'subtitle.translationPending',
  'GPU识别 / CPU翻译：识别尝试GPU，无法使用时回退CPU；翻译固定CPU': 'inference.planHybrid',
  'CPU模式：识别和翻译均使用CPU': 'inference.planCpu',
  'GPU模式：尝试GPU，未编译CUDA或模型加载失败时使用CPU': 'inference.planGpu',
  'GPU识别 / CPU翻译：识别尝试GPU，无法使用时回退CPU；翻译固定CPU。': 'inference.planHybrid',
  'CPU模式：识别和翻译均使用CPU。': 'inference.planCpu',
  'GPU模式：尝试GPU，未编译CUDA或模型加载失败时使用CPU。': 'inference.planGpu',
  '加载识别': 'status.loadingRecognitionEngine',
  '加载翻译': 'status.translationLoading',
  '翻译失败': 'status.translationLoadFailed',
  '音轨抽取中...': 'status.extractingAudio',
  '识别引擎加载中...': 'status.loadingRecognitionEngine',
  '开始识别(追赶播放进度)...': 'status.startingRecognition',
  '识别完成, 等翻译收尾...': 'status.recognitionWaitingTranslation',
  '识别完成, 等翻译收尾…': 'status.recognitionWaitingTranslation',
  '翻译模型加载中...': 'status.translationLoading',
  '✓ 字幕全部就绪': 'status.subtitlesReady',
  '一条字幕多次翻译失败, 暂以原文显示': 'status.translationFallback',
  '↻ 已切换识别位置...': 'status.recognitionSwitched',
  '↻ 已切换翻译位置...': 'status.translationSwitched',
  '已取消 (已下载部分保留)': 'status.downloadCanceled',
  '已取消（已下载部分保留）': 'status.downloadCanceled',
  '识别GPU不可用或初始化失败，已回退CPU': 'inference.noteWhisperCpuFallback',
  '翻译GPU不可用或初始化失败，已回退CPU': 'inference.noteTranslateCpuFallback',
  '自动：无法可靠查询显存，使用CPU；可手动选择GPU模式': 'inference.planAutoUnknown',
  '自动：无法可靠查询可用显存，当前使用CPU；也可手动选择GPU模式。': 'inference.planAutoUnknown',
  '待处理': 'batch.pending',
  '处理中': 'batch.processing',
  '已取消': 'batch.cancelled',
  '识别模型 Whisper large-v3-turbo (1.5G)': 'model.asrModelName',
  '翻译模型 Qwen3-4B (2.3G)': 'model.translateModelName',
};

const runtimeMessagePatterns: Array<{
  pattern: RegExp;
  key: string;
  params: (match: RegExpExecArray) => Record<string, unknown>;
}> = [
  { pattern: /^准备加载AI模型（(\d+)\/(\d+)）$/, key: 'status.modelsPreparing', params: m => ({ done: m[1], total: m[2] }) },
  { pattern: /^正在准备AI模型（(\d+)\/(\d+)）$/, key: 'status.modelsPreparing', params: m => ({ done: m[1], total: m[2] }) },
  { pattern: /^AI模型已加载（(\d+)\/(\d+)）$/, key: 'status.modelsReady', params: m => ({ done: m[1], total: m[2] }) },
  { pattern: /^AI模型已加载（(\d+)\/(\d+)） · 识别(.+) \/ 翻译(.+)$/, key: 'status.modelsReadyDevices', params: m => ({ done: m[1], total: m[2], whisper: m[3], translate: m[4] }) },
  { pattern: /^正在检查模型和推理设备（(\d+)\/(\d+)）$/, key: 'status.modelsPreparing', params: m => ({ done: m[1], total: m[2] }) },
  { pattern: /^正在加载识别模型（(\d+)\/(\d+)）$/, key: 'status.loadingAsr', params: m => ({ done: m[1], total: m[2] }) },
  { pattern: /^正在加载翻译模型（(\d+)\/(\d+)）$/, key: 'status.loadingTranslate', params: m => ({ done: m[1], total: m[2] }) },
  { pattern: /^识别模型已加载，准备加载翻译模型（(\d+)\/(\d+)）$/, key: 'status.loadingTranslate', params: m => ({ done: m[1], total: m[2] }) },
  { pattern: /^✓ 使用已有字幕缓存 \((\d+)\)$/, key: 'status.subtitleCache', params: m => ({ count: m[1] }) },
  { pattern: /^使用已有字幕缓存 \((\d+)\)$/, key: 'status.subtitleCache', params: m => ({ count: m[1] }) },
  { pattern: /^翻译 (\d+) 条\.\.\.$/, key: 'status.translationCount', params: m => ({ count: m[1] }) },
  { pattern: /^↻ 跳转, 优先识别 (\d{2}:\d{2}) 处$/, key: 'status.prioritizeRecognition', params: m => ({ time: m[1] }) },
  { pattern: /^跳转, 优先识别 (\d{2}:\d{2}) 处$/, key: 'status.prioritizeRecognition', params: m => ({ time: m[1] }) },
  { pattern: /^补齐识别 (\d{2}:\d{2}) 处\.\.\.$/, key: 'status.backfillRecognition', params: m => ({ time: m[1] }) },
  { pattern: /^识别已领先 ([\d.]+) 分钟, 待命\.\.\.$/, key: 'status.recognitionAhead', params: m => ({ minutes: m[1] }) },
  { pattern: /^识别在线流 ([\d.]+) 秒处\.\.\.$/, key: 'status.recognitionOnline', params: m => ({ seconds: m[1] }) },
  { pattern: /^识别错误:\s*(.+)$/, key: 'status.recognitionError', params: m => ({ error: m[1] }) },
  { pattern: /^翻译错误:\s*(.+)$/, key: 'status.translationError', params: m => ({ error: m[1] }) },
  { pattern: /^翻译批次失败重试:\s*(.+)$/, key: 'status.translationRetry', params: m => ({ error: m[1] }) },
  { pattern: /^⏹ 批量已取消: 成功 (\d+), 失败 (\d+)$/, key: 'batch.cancelledSummary', params: m => ({ done: m[1], failed: m[2] }) },
  { pattern: /^✓ 批量完成: 成功 (\d+), 失败 (\d+)$/, key: 'batch.completedSummary', params: m => ({ done: m[1], failed: m[2] }) },
  { pattern: /^批量任务已启动: (\d+) 个文件$/, key: 'batch.startedCount', params: m => ({ count: m[1] }) },
  { pattern: /^✗ 导出失败 \((.+)\)$/, key: 'batch.failedFile', params: m => ({ error: m[1] }) },
  { pattern: /^✓ (\d+)秒, (\d+)条 → (.+)$/, key: 'batch.completedFile', params: m => ({ seconds: m[1], count: m[2], path: m[3] }) },
  { pattern: /^(\d+) \/ (\d+) · 失败 (\d+)$/, key: 'batch.summary', params: m => ({ done: m[1], total: m[2], failed: m[3] }) },
  { pattern: /^自动：可用显存([\d.]+)GiB；识别预算([\d.]+)、翻译预算([\d.]+)、播放预留([\d.]+)GiB$/, key: 'inference.planAutoBudget', params: m => ({ free: m[1], asr: m[2], translate: m[3], playback: m[4] }) },
  { pattern: /^找不到 Whisper 模型(?: \((.+)\))?$/, key: 'status.missingAsrModel', params: () => ({}) },
  { pattern: /^找不到翻译模型(?: \((.+)\))?$/, key: 'status.missingTranslateModel', params: () => ({}) },
  { pattern: /^(?:识别|翻译)模型加载失败：(.+)$/, key: 'status.modelLoadFailed', params: m => ({ model: m[0].startsWith('识别') ? t('model.asr') : t('model.translate'), error: m[1] }) },
  { pattern: /^✗ (.+)$/, key: 'batch.failedFile', params: m => ({ error: m[1] }) },
  { pattern: /^网络错误:\s*(.+)$/, key: 'status.networkError', params: m => ({ error: m[1] }) },
  { pattern: /^服务器返回 (.+?)\s*,\s*请稍后重试$/, key: 'status.serverError', params: m => ({ code: m[1] }) },
  { pattern: /^(?:创建文件失败|写入失败|保存失败|无法创建模型目录|无法打开模型目录):\s*(.+)$/, key: 'status.operationFailed', params: m => ({ error: m[1] }) },
  { pattern: /^下载中断:\s*(.+) \(可续传\)$/, key: 'status.downloadInterrupted', params: m => ({ error: m[1] }) },
  { pattern: /^大小校验失败 \((\d+)\/(\d+)\), 已重置重新下载$/, key: 'status.sizeCheckFailed', params: m => ({ downloaded: m[1], total: m[2] }) },
  { pattern: /^无法全屏：(.+)$/, key: 'status.fullscreenFailed', params: m => ({ error: m[1] }) },
  { pattern: /^地址需要以 http:\/\/ 或 https:\/\/ 开头$/, key: 'status.urlMustHttp', params: () => ({}) },
  { pattern: /^视频加载失败\(code (.+)\): 可能缺少解码器或文件不可访问$/, key: 'status.videoLoadFailed', params: m => ({ code: m[1] }) },
  { pattern: /^⚠ 当前环境不支持 HLS 播放 \(缺 MSE\)$/, key: 'status.hlsUnsupported', params: () => ({}) },
  { pattern: /^⚠ HLS 网络错误, 第 (\d+)\/3 次重试\.\.\.$/, key: 'status.hlsNetworkRetry', params: m => ({ attempt: m[1] }) },
  { pattern: /^⚠ HLS 媒体错误, 恢复 (\d+)\/2\.\.\.$/, key: 'status.hlsMediaRecovery', params: m => ({ attempt: m[1] }) },
  { pattern: /^⚠ 流加载失败 \(网络过慢或地址不可达\), 可更换地址或稍后重试$/, key: 'status.hlsLoadFailed', params: () => ({}) },
  { pattern: /^⏳ 定位中, 重新拉流 \((\d+)\/2\)\.\.\.$/, key: 'status.streamRelocating', params: m => ({ attempt: m[1] }) },
  { pattern: /^⚠ 流响应过慢 \(网络或源受限\), 建议更换地址$/, key: 'status.streamSlow', params: () => ({}) },
  { pattern: /^字幕已保存: (.+)$/, key: 'status.subtitleSaved', params: m => ({ path: m[1] }) },
  { pattern: /^引擎已启动: (.+)$/, key: 'status.engineStarted', params: m => ({ path: m[1] }) },
  { pattern: /^同步([+-]\d+\.\d+s)$/, key: 'player.syncValue', params: m => ({ value: m[1] }) },
];

/** Translate known user-facing status strings returned by the Rust runtime. */
export function localizeRuntimeMessage(message: string): string {
  if (i18n.global.locale.value !== 'en-US') return message;
  const marker = /^(📦\s*|[⚠✓⏳↻⏹]\s*)/.exec(message)?.[1] || '';
  const body = marker ? message.slice(marker.length) : message;
  const key = runtimeMessageKeys[message] || runtimeMessageKeys[body];
  if (key) return `${marker}${t(key)}`;
  for (const item of runtimeMessagePatterns) {
    const match = item.pattern.exec(message) || item.pattern.exec(body);
    if (match) return `${marker}${t(item.key, item.params(match))}`;
  }
  return message;
}

/** 切换实际显示语言并同步 <html lang>。界面文案全部由组件用 useI18n 渲染，无需再扫描 DOM。 */
export function setAppLocale(value: string | null | undefined): AppLocale {
  const locale = resolveUiLocale(value);
  (i18n.global as any).locale.value = locale;
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
  return locale;
}
