/**
 * 播放器的缓冲/加载提示。300ms 防抖让正常换段不闪遮罩；
 * 遮罩停留超过 3s 且当前点无数据时，明确提示是网络/源的问题（区别于程序卡死）。
 */
import { playerView } from './usePlayerView.ts';
import { bufferedAt, hasHlsPlayer } from './useRemoteSource.ts';
import { t } from '../i18n/index.ts';

let loadingTimer: ReturnType<typeof setTimeout> | null = null;
let loadingShownAt = 0;
let slowTimer: ReturnType<typeof setInterval> | null = null;

export function showLoading(video: HTMLVideoElement, text?: string): void {
  if (loadingTimer) clearTimeout(loadingTimer);
  loadingTimer = setTimeout(() => {
    playerView.loadingText = text || t('player.loading');
    playerView.loading = true;
    loadingShownAt = Date.now();
  }, 300);
}

export function hideLoading(): void {
  if (loadingTimer) clearTimeout(loadingTimer);
  loadingTimer = null;
  playerView.loading = false;
  loadingShownAt = 0;
}

/** 在播放会话启动时调用一次；返回停止函数，便于测试与热更新。 */
export function startSlowNetworkHint(video: HTMLVideoElement): () => void {
  if (slowTimer) clearInterval(slowTimer);
  slowTimer = setInterval(() => {
    if (!loadingShownAt || video.paused) return;
    if (Date.now() - loadingShownAt > 3000 && !bufferedAt(video, video.currentTime)) {
      playerView.loadingText = hasHlsPlayer() ? t('player.slowNetwork') : t('player.decoding');
    }
  }, 1000);
  return () => {
    if (slowTimer) clearInterval(slowTimer);
    slowTimer = null;
  };
}

export function resetLoadingHintForTest(): void {
  if (loadingTimer) clearTimeout(loadingTimer);
  loadingTimer = null;
  loadingShownAt = 0;
  playerView.loading = false;
}
