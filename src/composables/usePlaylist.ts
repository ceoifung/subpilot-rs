import { reactive } from 'vue';

export interface PlaylistItem {
  path: string;
  name: string;
}

/** 播放列表由 Vue 渲染；main.js 通过 actions 实现后端读写与换源。 */
export const playlistState = reactive({
  open: false,
  items: [] as PlaylistItem[],
  activePath: '',
});

export interface PlaylistActions {
  toggle(): void;
  hide(): void;
  clear(): void;
  play(path: string): void;
  remove(path: string): void;
}

function noopActions(): PlaylistActions {
  return { toggle() {}, hide() {}, clear() {}, play() {}, remove() {} };
}

export const playlistActions: PlaylistActions = noopActions();

export function registerPlaylistActions(actions: Partial<PlaylistActions>): void {
  Object.assign(playlistActions, actions);
}

/**
 * 统一入口：侧边箭头、顶栏、快捷键都走这里。
 * 状态翻转由本函数负责，业务实现只做「拉取最新记录」。
 */
export function togglePlaylistPanel(): void {
  playlistState.open = !playlistState.open;
  playlistActions.toggle();
}

export function resetPlaylistForTest(): void {
  playlistState.open = false;
  playlistState.items = [];
  playlistState.activePath = '';
  Object.assign(playlistActions, noopActions());
}
