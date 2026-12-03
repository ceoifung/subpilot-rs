import { reactive } from 'vue';

/**
 * 播放会话的运行时状态（不是展示状态）：会话编号、是否已启动字幕引擎、
 * 在线流的可回拉信息、最近一次字幕键。播放会话模块与状态轮询共用这一份。
 */
export const playbackSession = reactive({
  /** 每次换源自增；旧会话的异步结果一律丢弃。 */
  sessionId: 1,
  /** 后端字幕引擎已按当前会话启动。 */
  subtitleActive: false,
  /** 在线流的可回拉信息（HLS 清单或直链时长）。 */
  streamInfo: null as { seekable: boolean; duration: number } | null,
  /** 上次渲染的字幕键，避免同一句重复写入。 */
  lastSubKey: '',
});

export function nextSession(): number {
  playbackSession.sessionId += 1;
  return playbackSession.sessionId;
}

export function resetPlaybackSessionForTest(): void {
  playbackSession.sessionId = 1;
  playbackSession.subtitleActive = false;
  playbackSession.streamInfo = null;
  playbackSession.lastSubKey = '';
}
