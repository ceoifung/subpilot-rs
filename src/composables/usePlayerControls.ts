/**
 * 播放控制：进度条、音量、同步偏移、全屏、视频单击/双击与快捷键。
 * 组件（PlaybackControls / PlayerStage）只调用 playerViewActions。
 */
import { invoke } from '../platform/tauri.ts';
import { playerView, playerViewActions, mediaRefs } from './usePlayerView.ts';
import { getPlayer } from './usePlayerSession.ts';
import { subtitleDelay, setSubtitleDelay, refreshSubtitle } from './useSubtitles.ts';
import { armStallWatchdog, clearStallWatchdog, bufferedAt } from './useRemoteSource.ts';
import { fullscreenChrome, attachFullscreenControls } from './useFullscreenChrome.ts';
import { showLoading, hideLoading, startSlowNetworkHint } from './useLoadingHint.ts';
import { setStatusText } from './useStatus.ts';
import { playbackSession } from './usePlaybackSession.ts';
import { topbarActions } from './useTopbarActions.ts';
import { onLoadedMetadata, onVideoError } from './usePlayerSession.ts';
import { t } from '../i18n/index.ts';

let lastPlayheadReport = 0;
let videoClickTimer: ReturnType<typeof setTimeout> | null = null;
let fullscreenControls: { setFullscreen(enabled: boolean): void; dispose(): void } | null = null;
let detachSlowHint: (() => void) | null = null;

function video(): HTMLVideoElement | null {
  return mediaRefs.video;
}

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec)) return t('player.live');
  const total = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function sliderTarget(value: number): number | null {
  const v = video();
  if (!v) return null;
  const range = getPlayer(v).range();
  return range ? range[0] + (value / 1000) * (range[1] - range[0]) : null;
}

export function adjustDelay(delta: number): void {
  const value = setSubtitleDelay(subtitleDelay + delta);
  playerView.syncLabel = `同步${value >= 0 ? '+' : ''}${value.toFixed(1)}s`;
}

export function setVolume(value: number): void {
  const v = video();
  if (!v) return;
  v.volume = value / 100;
  playerView.volume = value;
  playerView.volFill = value;
}

export function toggleMute(): void {
  const v = video();
  if (!v) return;
  v.muted = !v.muted;
  playerView.muted = v.muted;
  playerView.volFill = v.muted ? 0 : playerView.volume;
}

export async function toggleFullscreen(): Promise<void> {
  try {
    // Native window fullscreen keeps video and playback controls together in WebView2.
    const enabled = await invoke('toggle_fullscreen') as boolean;
    document.body.classList.toggle('player-fullscreen', Boolean(enabled));
    playerView.fullscreen = Boolean(enabled);
    fullscreenControls?.setFullscreen(Boolean(enabled));
  } catch (e) {
    setStatusText(`无法全屏：${e}`);
  }
}

// 视频单击：延迟判定以免双击全屏时先暂停再播放。
function onVideoClick(): void {
  const v = video();
  if (!v || (!v.currentSrc && !v.src)) return;
  if (videoClickTimer) clearTimeout(videoClickTimer);
  videoClickTimer = setTimeout(() => {
    videoClickTimer = null;
    if (video()) getPlayer(video()!).toggle();
  }, 220);
}

function onVideoDblClick(): void {
  if (videoClickTimer) clearTimeout(videoClickTimer);
  videoClickTimer = null;
  void toggleFullscreen();
}

/** 注册控制栏意图；媒体节点尚未挂载时也能安全调用。 */
export function installPlayerViewActions(): void {
  Object.assign(playerViewActions, {
    openVideo: () => topbarActions.openVideoFile(),
    togglePlay: () => {
      const v = video();
      // 空状态下按播放不应把图标切到「暂停」，否则界面会显示一个并不存在的播放会话。
      if (!v || (!v.currentSrc && !v.src)) return;
      getPlayer(v).toggle();
    },
    seekBy: (delta: number) => { const v = video(); if (v) getPlayer(v).seek(v.currentTime + delta); },
    seekToValue: (value: number) => {
      const v = video();
      if (!v) return;
      const controller = getPlayer(v);
      const target = sliderTarget(value);
      if (controller.dragging) controller.endDrag(target);
      else if (target !== null) controller.seek(target);
    },
    beginSeekDrag: () => { const v = video(); if (v) getPlayer(v).beginDrag(); },
    previewSeek: (value: number) => {
      const v = video();
      playerView.seekFill = (value / 1000) * 100;
      const target = sliderTarget(value);
      if (target !== null && v) playerView.timeLabel = fmtTime(target) + ' / ' + fmtTime(v.duration);
    },
    endSeekDrag: (commit?: boolean) => {
      const v = video();
      if (!v) return;
      getPlayer(v).endDrag(commit ? sliderTarget(playerView.seekValue) : null);
    },
    adjustDelay,
    toggleMute,
    setVolume,
    toggleFullscreen: () => { void toggleFullscreen(); },
    videoClick: onVideoClick,
    videoDblClick: onVideoDblClick,
  });
}

function onTimeUpdate(): void {
  const v = video();
  if (!v) return;
  const controller = getPlayer(v);
  const range = controller.range();
  playerView.seekDisabled = !range;
  if (range && !controller.dragging) {
    const ratio = (v.currentTime - range[0]) / (range[1] - range[0]);
    playerView.seekValue = ratio * 1000;
    playerView.seekFill = ratio * 100;
  }
  if (!controller.dragging) playerView.timeLabel = fmtTime(v.currentTime) + ' / ' + fmtTime(v.duration);
  const now = performance.now();
  if (now - lastPlayheadReport > 500) {
    lastPlayheadReport = now;
    invoke('set_playhead', { t: v.currentTime, sessionId: playbackSession.sessionId }).catch(() => {});
  }
  refreshSubtitle(v);
}

/**
 * 把媒体节点事件接到播放会话上。PlayerStage 挂载后调用一次；
 * 返回的清理函数在组件卸载时调用（HMR / 测试）。
 */
export function bindMediaEvents(videoEl: HTMLVideoElement, shell: HTMLElement | null, controls: HTMLElement | null): () => void {
  mediaRefs.video = videoEl;
  getPlayer(videoEl);
  const onSeeking = () => showLoading(videoEl, t('player.seeking'));
  const onWaiting = () => {
    showLoading(videoEl, t('player.loading'));
    armStallWatchdog(videoEl);
  };
  const onStalled = () => {
    showLoading(videoEl, t('player.loading'));
    armStallWatchdog(videoEl);
  };
  const onPlaying = () => {
    hideLoading();
    clearStallWatchdog();
  };
  const onSeeked = () => {
    if (bufferedAt(videoEl, videoEl.currentTime)) hideLoading();
    else showLoading(videoEl, t('player.loading'));
  };
  const onPlay = () => { playerView.playing = true; };
  const onPause = () => { playerView.playing = false; };
  const onEnded = () => { getPlayer(videoEl).pause(); };
  const onError = () => onVideoError(videoEl);
  const onLoaded = () => onLoadedMetadata(videoEl);
  const onBlur = () => getPlayer(videoEl).endDrag();

  videoEl.addEventListener('seeking', onSeeking);
  videoEl.addEventListener('waiting', onWaiting);
  videoEl.addEventListener('stalled', onStalled);
  videoEl.addEventListener('playing', onPlaying);
  videoEl.addEventListener('seeked', onSeeked);
  videoEl.addEventListener('play', onPlay);
  videoEl.addEventListener('pause', onPause);
  videoEl.addEventListener('ended', onEnded);
  videoEl.addEventListener('error', onError);
  videoEl.addEventListener('loadedmetadata', onLoaded);
  videoEl.addEventListener('timeupdate', onTimeUpdate);
  window.addEventListener('blur', onBlur);

  // 用户直接点视频区域（未经过组件事件）也视为「已加载视频」。
  const onDirectClick = () => { if (videoEl.dataset.path) playerView.hasVideo = true; };
  videoEl.addEventListener('click', onDirectClick);

  fullscreenControls?.dispose();
  fullscreenControls = attachFullscreenControls({
    root: document,
    shell,
    controls,
    video: videoEl,
  });

  detachSlowHint?.();
  detachSlowHint = startSlowNetworkHint(videoEl);

  return () => {
    videoEl.removeEventListener('seeking', onSeeking);
    videoEl.removeEventListener('waiting', onWaiting);
    videoEl.removeEventListener('stalled', onStalled);
    videoEl.removeEventListener('playing', onPlaying);
    videoEl.removeEventListener('seeked', onSeeked);
    videoEl.removeEventListener('play', onPlay);
    videoEl.removeEventListener('pause', onPause);
    videoEl.removeEventListener('ended', onEnded);
    videoEl.removeEventListener('error', onError);
    videoEl.removeEventListener('loadedmetadata', onLoaded);
    videoEl.removeEventListener('timeupdate', onTimeUpdate);
    videoEl.removeEventListener('click', onDirectClick);
    window.removeEventListener('blur', onBlur);
    detachSlowHint?.();
    detachSlowHint = null;
    fullscreenControls?.dispose();
    fullscreenControls = null;
    if (mediaRefs.video === videoEl) mediaRefs.video = null;
  };
}

/** 全局快捷键：Ctrl+O 打开、Escape 退出全屏、Space/F/方向键控制播放。 */
export function installKeyboardShortcuts(): () => void {
  const handler = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyO') {
      e.preventDefault();
      topbarActions.openVideoFile();
      return;
    }
    if (e.code === 'Escape' && document.body.classList.contains('player-fullscreen')) {
      e.preventDefault();
      void toggleFullscreen();
      return;
    }
    if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea, button, [contenteditable]')) return;
    const v = video();
    if (!v) return;
    if (e.code === 'Space') { e.preventDefault(); playerViewActions.togglePlay(); }
    else if (e.code === 'KeyF') { e.preventDefault(); void toggleFullscreen(); }
    else if (e.code === 'ArrowLeft') getPlayer(v).seek(v.currentTime - 5);
    else if (e.code === 'ArrowRight') getPlayer(v).seek(v.currentTime + 5);
    else if (e.code === 'ArrowUp') setVolume(Math.min(100, playerView.volume + 10));
    else if (e.code === 'ArrowDown') setVolume(Math.max(0, playerView.volume - 10));
  };
  document.addEventListener('keydown', handler);
  return () => document.removeEventListener('keydown', handler);
}

export function resetPlayerControlsForTest(): void {
  detachSlowHint?.();
  detachSlowHint = null;
  fullscreenControls?.dispose();
  fullscreenControls = null;
  fullscreenChrome.fullscreen = false;
  fullscreenChrome.hidden = false;
  lastPlayheadReport = 0;
  if (videoClickTimer) clearTimeout(videoClickTimer);
  videoClickTimer = null;
}
