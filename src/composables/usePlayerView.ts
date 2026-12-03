import { reactive } from 'vue';

/** 播放器 DOM 由组件拥有；这里只保存组件暴露的媒体节点与画布引用。 */
export const mediaRefs = {
  video: null as HTMLVideoElement | null,
  seekFrame: null as HTMLCanvasElement | null,
};

/** 播放会话的展示状态；由播放会话模块写入，组件只读。 */
export interface PlayerViewState {
  playing: boolean;
  hasVideo: boolean;
  timeLabel: string;
  seekValue: number;   // 0..1000
  seekFill: number;    // 0..100
  seekDisabled: boolean;
  loading: boolean;
  loadingText: string;
  seekFrozen: boolean;
  volume: number;      // 0..100
  volFill: number;     // 0..100
  muted: boolean;
  syncLabel: string;
  origText: string;
  origVisible: boolean;
  zhText: string;
  zhVisible: boolean;
  fullscreen: boolean;
}

function defaults(): PlayerViewState {
  return {
    playing: false,
    hasVideo: false,
    timeLabel: '00:00 / 00:00',
    seekValue: 0,
    seekFill: 0,
    seekDisabled: true,
    loading: false,
    loadingText: '缓冲中…',
    seekFrozen: false,
    volume: 85,
    volFill: 85,
    muted: false,
    syncLabel: '同步+0.0s',
    origText: '',
    origVisible: false,
    zhText: '',
    zhVisible: false,
    fullscreen: false,
  };
}

export const playerView = reactive<PlayerViewState>(defaults());

/**
 * 组件只发意图，具体实现由 usePlayerSession 注册。
 * 保留「可替换」形态，便于测试注入桩，不引入循环依赖。
 */
export interface PlayerViewActions {
  openVideo(): void;
  togglePlay(): void;
  seekBy(delta: number): void;
  seekToValue(value: number): void;
  beginSeekDrag(pointerId?: number): void;
  previewSeek(value: number): void;
  endSeekDrag(commit?: boolean, pointerId?: number): void;
  adjustDelay(delta: number): void;
  toggleMute(): void;
  setVolume(value: number): void;
  toggleFullscreen(): void;
  videoClick(): void;
  videoDblClick(): void;
}

function noopActions(): PlayerViewActions {
  return {
    openVideo() {}, togglePlay() {}, seekBy() {}, seekToValue() {},
    beginSeekDrag() {}, previewSeek() {}, endSeekDrag() {}, adjustDelay() {},
    toggleMute() {}, setVolume() {}, toggleFullscreen() {}, videoClick() {}, videoDblClick() {},
  };
}

export const playerViewActions: PlayerViewActions = noopActions();

export function registerPlayerViewActions(actions: Partial<PlayerViewActions>): void {
  Object.assign(playerViewActions, actions);
}

export function resetPlayerViewForTest(): void {
  mediaRefs.video = null;
  mediaRefs.seekFrame = null;
  Object.assign(playerView, defaults());
  Object.assign(playerViewActions, noopActions());
}
