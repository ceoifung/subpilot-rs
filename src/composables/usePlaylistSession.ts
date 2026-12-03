/**
 * 播放列表持久化：后端 JSON 文件，前端只保存展示用条目。
 */
import { invoke } from '../platform/tauri.ts';
import { playlistActions, playlistState, type PlaylistItem } from './usePlaylist.ts';

function render(list: PlaylistItem[]): void {
  playlistState.items = list.map(entry => ({ path: entry.path, name: entry.name }));
  playlistState.activePath = activePath ?? '';
}

let activePath = '';

/** 当前媒体路径变化时同步高亮项。 */
export function setPlaylistActivePath(path: string): void {
  activePath = path;
  playlistState.activePath = path;
}

export async function loadPlaylist(): Promise<void> {
  try {
    render(await invoke('get_playlist') as PlaylistItem[]);
  } catch {
    /* 忽略 */
  }
}

export async function addToPlaylist(path: string): Promise<void> {
  try {
    render(await invoke('playlist_add', { path }) as PlaylistItem[]);
  } catch {
    /* 记录失败不影响播放 */
  }
}

export function installPlaylistActions(play: (path: string) => void): void {
  Object.assign(playlistActions, {
    // 状态已在 togglePlaylistPanel 翻转，这里只负责拉取最新记录。
    toggle: () => { void loadPlaylist(); },
    hide: () => { playlistState.open = false; },
    clear: async () => {
      try {
        render(await invoke('playlist_clear') as PlaylistItem[]);
      } catch {
        /* 忽略 */
      }
    },
    play,
    remove: async (path: string) => {
      try {
        render(await invoke('playlist_remove', { path }) as PlaylistItem[]);
      } catch {
        /* 忽略 */
      }
    },
  });
}

export function resetPlaylistSessionForTest(): void {
  activePath = '';
}
