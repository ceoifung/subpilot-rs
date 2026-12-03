/**
 * 在线视频源：m3u8 走 hls.js/MSE，其余直链交给原生播放器。
 * hls.js 体积较大且只在网络 HLS 时需要，按需 import。
 */
import { playbackSession } from './usePlaybackSession.ts';
import { setStatusText } from './useStatus.ts';
import { playerView } from './usePlayerView.ts';
import { t } from '../i18n/index.ts';

export interface StreamInfo {
  seekable: boolean;
  duration: number;
}

/** 由播放会话注入：把流信息同步给后端并更新播放器 live 标记。 */
let reportInfo: (info: StreamInfo) => void = () => {};
/** 由播放会话注入：清空播放意图并停止字幕引擎。 */
let abortPlayback: () => void = () => {};

export function configureRemoteSource(options: {
  reportStreamInfo?: (info: StreamInfo) => void;
  abortPlayback?: () => void;
}): void {
  if (options.reportStreamInfo) reportInfo = options.reportStreamInfo;
  if (options.abortPlayback) abortPlayback = options.abortPlayback;
}

type HlsModule = typeof import('hls.js').default;
type HlsInstance = InstanceType<HlsModule>;

let HlsCtor: HlsModule | null = null;
let hlsPlayer: HlsInstance | null = null;
let hlsRetryTimer: ReturnType<typeof setTimeout> | null = null;
let sourceAbort: AbortController | null = null;
let stallTimer: ReturnType<typeof setTimeout> | null = null;
let stallRetries = 0;

async function loadHls(): Promise<HlsModule> {
  if (!HlsCtor) HlsCtor = (await import('hls.js')).default as unknown as HlsModule;
  return HlsCtor;
}

export function isHlsUrl(url: string): boolean {
  return /\.m3u8(\?|$)/i.test(url) || /format=m3u8/i.test(url);
}

export function destroyHls(): void {
  if (hlsRetryTimer) clearTimeout(hlsRetryTimer);
  hlsRetryTimer = null;
  if (stallTimer) clearTimeout(stallTimer);
  stallTimer = null;
  if (hlsPlayer) {
    hlsPlayer.destroy();
    hlsPlayer = null;
  }
}

/** 每次换源前调用：中止旧的清单探测并释放 hls 实例。 */
export function resetRemoteSource(): AbortController {
  sourceAbort?.abort();
  sourceAbort = new AbortController();
  destroyHls();
  stallRetries = 0;
  return sourceAbort;
}

export function hasHlsPlayer(): boolean {
  return hlsPlayer !== null;
}

// 原生 HLS 也解析媒体清单，不能用 duration 把直播窗口当作完整点播。
export async function inspectNativeHls(
  url: string,
  session: number,
  signal: AbortSignal,
  depth = 0,
): Promise<void> {
  if (depth > 4) throw new Error('HLS主清单嵌套过深');
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HLS清单加载失败: ${response.status}`);
  const text = await response.text();
  if (text.length > 1024 * 1024 || !text.trimStart().startsWith('#EXTM3U')) throw new Error('无效HLS清单');
  const lines = text.split(/\r?\n/).map(line => line.trim());
  const variant = lines.findIndex(line => line.startsWith('#EXT-X-STREAM-INF:'));
  if (variant >= 0) {
    const uri = lines.slice(variant + 1).find(line => line && !line.startsWith('#'));
    if (!uri) throw new Error('HLS主清单缺少媒体地址');
    return inspectNativeHls(new URL(uri, response.url || url).href, session, signal, depth + 1);
  }
  if (session !== playbackSession.sessionId || signal.aborted) return;
  const ended = lines.includes('#EXT-X-ENDLIST');
  const duration = lines
    .filter(line => line.startsWith('#EXTINF:'))
    .reduce((sum, line) => sum + (Number.parseFloat(line.slice(8)) || 0), 0);
  reportInfo({ seekable: ended && duration > 0, duration: ended ? duration : 0 });
}

export async function attachRemoteSource(video: HTMLVideoElement, url: string): Promise<void> {
  destroyHls();
  if (!isHlsUrl(url)) {
    video.src = url; // 直链 (mp4/webm...) 交给原生播放
    return;
  }
  // 按需加载 hls.js；加载期间可能已经切换到别的视频。
  const abort = sourceAbort;
  const Hls = await loadHls();
  if (abort !== sourceAbort) return;
  if (!Hls.isSupported() && video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = url;
    const session = playbackSession.sessionId;
    const signal = sourceAbort!.signal;
    const timer = setTimeout(() => {
      if (session === playbackSession.sessionId) sourceAbort?.abort();
    }, 10000);
    inspectNativeHls(url, session, signal)
      .catch(() => {
        // 清单未知时保持顺序识别，不误判为可回拉点播。
        if (session === playbackSession.sessionId) reportInfo({ seekable: false, duration: 0 });
      })
      .finally(() => clearTimeout(timer));
    return;
  }
  if (!Hls.isSupported()) {
    setStatusText('⚠ 当前环境不支持 HLS 播放 (缺 MSE)');
    return;
  }
  const session = playbackSession.sessionId;
  const hls = new Hls({
    maxBufferLength: 60,
    backBufferLength: 90,
    enableWorker: true,
    lowLatencyMode: false,
  });
  hlsPlayer = hls;
  // 错误自愈设上限: 无限重试会在源不可达时形成重试风暴拖死界面
  let netRetries = 0;
  let mediaRetries = 0;
  hls.on(Hls.Events.ERROR, (_event, data) => {
    if (session !== playbackSession.sessionId || hls !== hlsPlayer) return;
    if (!data.fatal) return;
    if (data.type === Hls.ErrorTypes.NETWORK_ERROR && netRetries < 3) {
      netRetries += 1;
      setStatusText(`⚠ HLS 网络错误, 第 ${netRetries}/3 次重试...`);
      hlsRetryTimer = setTimeout(() => {
        if (session === playbackSession.sessionId && hls === hlsPlayer) hls.startLoad(video.currentTime);
      }, 2000);
    } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
      mediaRetries += 1;
      setStatusText(`⚠ HLS 媒体错误, 恢复 ${mediaRetries}/2...`);
      hlsPlayer.recoverMediaError();
    } else {
      setStatusText('⚠ 流加载失败 (网络过慢或地址不可达), 可更换地址或稍后重试');
      abortPlayback();
      destroyHls();
    }
  });
  // 有数据到达即重置重试计数 (网络恢复了)
  hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
    if (session === playbackSession.sessionId && hls === hlsPlayer) {
      reportInfo({ seekable: !data.details.live, duration: data.details.live ? 0 : data.details.totalduration });
    }
  });
  hls.on(Hls.Events.FRAG_BUFFERED, () => {
    netRetries = 0;
    mediaRetries = 0;
  });
  hls.on(Hls.Events.MEDIA_ATTACHED, () => {
    if (session === playbackSession.sessionId && hls === hlsPlayer && wantPlayback()) video.play().catch(() => {});
  });
  hls.loadSource(url);
  hls.attachMedia(video);
}

/** 由播放会话注入的「用户是否想播放」，MEDIA_ATTACHED 时用于恢复播放。 */
let wantPlayback: () => boolean = () => false;
export function configurePlayIntent(read: () => boolean): void {
  wantPlayback = read;
}

// ===== seek 自愈看门狗 =====
// 拖拽/快进到未缓冲位置后, 若 4 秒仍取不到当前点的数据
// (WebKit MSE 偶发衔接停滞, 画面停在上一帧), 让 hls 从当前点重新定位拉流 (最多 2 次)
export function bufferedAt(video: HTMLVideoElement, time: number): boolean {
  const b = video.buffered;
  for (let i = 0; i < b.length; i++) {
    if (time >= b.start(i) && time <= b.end(i)) return true;
  }
  return false;
}

export function armStallWatchdog(video: HTMLVideoElement): void {
  if (!hlsPlayer) return;
  if (stallTimer) clearTimeout(stallTimer);
  const hls = hlsPlayer;
  const session = playbackSession.sessionId;
  stallTimer = setTimeout(() => {
    if (session !== playbackSession.sessionId || hls !== hlsPlayer || !video.currentTime) return;
    if (bufferedAt(video, video.currentTime)) return; // 有数据, 单纯解码慢
    if (stallRetries < 2) {
      stallRetries += 1;
      setStatusText(`⏳ 定位中, 重新拉流 (${stallRetries}/2)...`);
      playerView.loadingText = t('player.relocating');
      hls.startLoad(video.currentTime);
    } else {
      setStatusText('⚠ 流响应过慢 (网络或源受限), 建议更换地址');
      playerView.loadingText = t('player.slowNetwork');
    }
  }, 4000);
}

export function clearStallWatchdog(): void {
  if (stallTimer) clearTimeout(stallTimer);
  stallTimer = null;
  stallRetries = 0;
}

/** 测试用：清空模块级缓存。 */
export function resetRemoteSourceForTest(): void {
  destroyHls();
  sourceAbort?.abort();
  sourceAbort = null;
  stallRetries = 0;
  reportInfo = () => {};
  abortPlayback = () => {};
  wantPlayback = () => false;
}
