/**
 * 字幕刷新：播放位置变化时向后端取当前字幕。
 * 防 invoke 风暴——上一帧未返回则跳过本次。
 */
import { invoke } from '../platform/tauri.ts';
import { playbackSession } from './usePlaybackSession.ts';
import { playerView } from './usePlayerView.ts';
import { settings } from './useSettings.ts';

let busy = false;

/** 字幕同步偏移（秒，正=延后），由播放控制栏调整。 */
export let subtitleDelay = 0;

export function setSubtitleDelay(value: number): number {
  subtitleDelay = Math.max(-5, Math.min(5, value));
  return subtitleDelay;
}

export function resetSubtitleDelay(): void {
  subtitleDelay = 0;
}

interface SubtitleEntry {
  start?: number;
  orig?: string;
  zh?: string;
}

export async function refreshSubtitle(video: HTMLVideoElement): Promise<void> {
  if (!video.src || busy || !playbackSession.subtitleActive) return;
  const session = playbackSession.sessionId;
  busy = true;
  const time = video.currentTime - subtitleDelay;
  try {
    const sub = await invoke('get_subtitle_at', { timeSec: time, sessionId: session }) as SubtitleEntry | null;
    if (session !== playbackSession.sessionId || !playbackSession.subtitleActive) return;
    const key = sub ? `${sub.start}|${sub.orig}|${sub.zh}` : '';
    if (key === playbackSession.lastSubKey) return;
    playbackSession.lastSubKey = key;
    if (sub) {
      playerView.origText = settings.bilingual ? (sub.orig || '') : '';
      playerView.zhText = sub.zh || '⟳ 翻译中…';
      playerView.origVisible = Boolean(settings.bilingual && sub.orig);
      playerView.zhVisible = true;
    } else {
      playerView.origText = '';
      playerView.zhText = '';
      playerView.origVisible = false;
      playerView.zhVisible = false;
    }
  } catch {
    // Rust 后端未就绪时静默
  } finally {
    busy = false;
  }
}

export function clearSubtitleView(): void {
  playbackSession.lastSubKey = '';
  playerView.origText = '';
  playerView.zhText = '';
  playerView.origVisible = false;
  playerView.zhVisible = false;
}

export function resetSubtitleViewForTest(): void {
  busy = false;
  subtitleDelay = 0;
  clearSubtitleView();
}
