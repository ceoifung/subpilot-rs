/**
 * 播放会话：打开视频/URL → 建立会话编号 → 换源 → 启动字幕引擎 → 播放列表记录。
 * 所有 IPC 走 platform/tauri 桥接，媒体节点来自组件暴露的引用（mediaRefs.video）。
 */
import { invoke } from '../platform/tauri.ts';
import { PlayerController } from '../player-controller.ts';
import { playerView, mediaRefs } from './usePlayerView.ts';
import { playbackSession, nextSession } from './usePlaybackSession.ts';
import {
  attachRemoteSource, configurePlayIntent, configureRemoteSource, resetRemoteSource, isHlsUrl, hasHlsPlayer,
} from './useRemoteSource.ts';
import { clearSubtitleView } from './useSubtitles.ts';
import { setMediaTitle } from './useTopbar.ts';
import { setStatusText } from './useStatus.ts';
import { settings, saveSettings } from './useSettings.ts';
import { requestSubtitleLanguageChoice } from './useSubtitleLanguagePrompt.ts';
import { addToPlaylist, setPlaylistActivePath } from './usePlaylistSession.ts';
import { hideLoading } from './useLoadingHint.ts';
import { checkModels } from './useModelDownload.ts';
import { t } from '../i18n/index.ts';

let player: PlayerController | null = null;
let processingQueue: Promise<void> = Promise.resolve();

/** 播放器控制器在媒体节点就绪后创建（只创建一次）。 */
export function getPlayer(video: HTMLVideoElement): PlayerController {
  if (player) return player;
  player = new PlayerController(video, {
    processing: (p: boolean) => {
      const sessionId = playbackSession.sessionId;
      processingQueue = processingQueue.catch(() => {}).then(() => invoke('set_processing_paused', { p, sessionId }));
      processingQueue.catch(() => {});
    },
    notify: (time: number) => { playerInvoke('seek_notify', { t: time }).catch(() => {}); },
    freeze: () => {
      const canvas = mediaRefs.seekFrame;
      if (playerView.seekFrozen || !video.videoWidth || video.readyState < 2 || !canvas) return;
      try {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d')!.drawImage(video, 0, 0);
        playerView.seekFrozen = true;
      } catch {
        playerView.seekFrozen = false;
      }
    },
    thaw: () => { playerView.seekFrozen = false; },
  });
  return player;
}

export function playerInvoke(command: string, args: Record<string, unknown> = {}): Promise<any> {
  return invoke(command, { ...args, sessionId: playbackSession.sessionId });
}

export function reportStreamInfo(info: { seekable: boolean; duration: number }): void {
  playbackSession.streamInfo = info;
  if (player) player.live = !info.seekable;
  if (playbackSession.subtitleActive) playerInvoke('set_stream_info', info).catch(() => {});
}

function requireVideo(): HTMLVideoElement | null {
  return mediaRefs.video;
}

/** 流加载失败/媒体错误：清空播放意图并停止字幕引擎。 */
export function abortPlayback(): void {
  const video = requireVideo();
  player?.reset();
  playbackSession.subtitleActive = false;
  playerInvoke('stop_subtitle_engine').catch(() => {});
  if (video) video.pause();
}

export function installPlaybackSession(): void {
  configureRemoteSource({ reportStreamInfo, abortPlayback });
  configurePlayIntent(() => Boolean(player?.wantPlay));
}

/** ===== 加载视频 (本地路径或 http/https 直链) ===== */
export async function loadVideo(path: string): Promise<void> {
  const video = requireVideo();
  if (!video) return;
  const controller = getPlayer(video);
  let choice = { src: settings.source_lang || null, target: settings.target_lang };
  let languageSaveError = '';
  if (settings.ask_language) {
    const selected = await requestSubtitleLanguageChoice(settings.source_lang, settings.target_lang);
    if (!selected) return;
    choice = { src: selected.source || null, target: selected.target };
    settings.source_lang = selected.source;
    settings.target_lang = selected.target;
    try {
      await saveSettings();
    } catch (error) {
      languageSaveError = String(error);
    }
  }
  const session = nextSession();
  resetRemoteSource();
  playbackSession.subtitleActive = false;
  playbackSession.streamInfo = null;
  controller.reset();
  controller.live = false;
  hideLoading();
  video.removeAttribute('src');
  video.load();
  video.dataset.path = path;
  const mediaTitle = path.split(/[\\/]/).pop()!.split('?')[0] || t('app.mediaTitle');
  setMediaTitle(mediaTitle, path);
  setPlaylistActivePath(path);
  clearSubtitleView();
  playerView.playing = false;
  playerView.seekValue = 0;
  playerView.seekFill = 0;
  const remote = /^https?:\/\//i.test(path);
  try {
    // 后端也检查会话编号，过期启动/暂停/查询不能影响新视频。
    await playerInvoke('stop_subtitle_engine');
    if (session !== playbackSession.sessionId) return;
    const src = remote ? path : await invoke('get_media_url', { path });
    if (session !== playbackSession.sessionId) return;
    if (remote) await attachRemoteSource(video, path);
    else video.src = src;
    playerView.hasVideo = true;
    controller.play();
    setStatusText('引擎启动中...');
    const result = await playerInvoke('start_subtitle_engine', {
      videoPath: path, language: choice.src, target: choice.target,
    });
    if (session !== playbackSession.sessionId) return;
    playbackSession.subtitleActive = true;
    await playerInvoke('set_playhead', { t: video.currentTime });
    if (session !== playbackSession.sessionId) return;
    if (playbackSession.streamInfo) await playerInvoke('set_stream_info', playbackSession.streamInfo);
    if (session !== playbackSession.sessionId) return;
    setStatusText(`✓ ${result}${languageSaveError ? ` · ${t('subtitle.saveFailed', { error: languageSaveError })}` : ''}`);
    addToPlaylist(path).catch(() => {});
  } catch (e) {
    if (session !== playbackSession.sessionId) return;
    setStatusText(`⚠ ${e}`);
    if (String(e).includes('找不到')) {
      checkModels({ show: true }); // 真正需要模型时才提示下载
    }
  }
}

/** 视频元数据就绪：普通直链由有限时长确认可回拉；HLS 以选定媒体清单的 live 标记为准。 */
export function onLoadedMetadata(video: HTMLVideoElement): void {
  const path = video.dataset.path || '';
  if (/^https?:/i.test(path) && !hasHlsPlayer()) {
    if (isHlsUrl(path)) return;
    reportStreamInfo({
      seekable: Number.isFinite(video.duration) && video.duration > 0,
      duration: Number.isFinite(video.duration) ? video.duration : 0,
    });
  }
}

/** 视频加载失败提示 (缺解码器/文件不存在)。 */
export function onVideoError(video: HTMLVideoElement): void {
  hideLoading();
  if (hasHlsPlayer()) return; // 交给 HLS 有限次恢复，不能提前丢掉播放意图。
  player?.reset();
  playbackSession.subtitleActive = false;
  playerInvoke('stop_subtitle_engine').catch(() => {});
  const code = video.error ? video.error.code : '?';
  setStatusText(`⚠ 视频加载失败(code ${code}): 可能缺少解码器或文件不可访问`);
}

export function resetPlaybackSessionForTest(): void {
  player = null;
  processingQueue = Promise.resolve();
}
