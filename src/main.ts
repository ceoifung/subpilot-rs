/**
 * 应用启动编排：挂载 Vue → 加载配置 → 绑定媒体事件与意图 → 启动后台轮询 → 显示窗口。
 * 这里是 main.js 的全部内容：不再有任何 DOM 查询，界面 DOM 完全由 Vue 组件拥有。
 */
import { invoke, onDragDrop } from './platform/tauri.ts';
import { mountVue, reportBootFailure } from './settings/mount.ts';
import { settings, loadSettings } from './composables/useSettings.ts';
import { applyTheme } from './composables/useTheme.ts';
import { attachNativeWindow, refreshWindowState } from './composables/useWindowChrome.ts';
import { loadPlaylist } from './composables/usePlaylistSession.ts';
import { installTopbarActions } from './composables/useTopbarSession.ts';
import { installPlayerViewActions, installKeyboardShortcuts } from './composables/usePlayerControls.ts';
import { installPlaybackSession, loadVideo } from './composables/usePlayerSession.ts';
import { installBatchActions } from './composables/useBatchSession.ts';
import { bootstrapModelCheck, installModelActions, startModelOverlayPolling } from './composables/useModelDownload.ts';
import { pollStatusBar } from './composables/useStatusPoll.ts';
import { bootstrapUpdater } from './composables/useUpdater.ts';

/** 应用启动：所有副作用都在挂载完成后按依赖顺序接线。 */
export async function bootstrap(): Promise<void> {
  await mountVue();

  // 意图注册：组件只发意图，实现集中在这里。
  installPlaybackSession();
  installPlayerViewActions();
  installTopbarActions();
  installBatchActions();
  installModelActions();

  // 首帧后再预载模型, 避免模型加载和首屏抢磁盘/GPU。
  setTimeout(() => { invoke('preload_models').catch(() => {}); }, 400);

  // 原生窗口拖放：可拿到绝对路径。
  onDragDrop(paths => { if (paths[0]) loadVideo(paths[0]); }).catch(() => {});

  // 应用配置：后端 settings.json（与 playlist.json 同目录）。
  const settingsReady = loadSettings();
  await settingsReady;
  applyTheme(settings.theme, false);

  // 播放列表历史：让侧边箭头在有记录时立即显示。
  loadPlaylist();

  attachNativeWindow();
  window.addEventListener('resize', () => { refreshWindowState().catch(() => {}); });

  // 模型存在性检查与下载面板进度轮询。
  bootstrapModelCheck();
  startModelOverlayPolling();

  // 状态栏轮询：模型初始化优先，就绪后交还字幕/批量任务。
  pollStatusBar();
  setInterval(pollStatusBar, 800);

  installKeyboardShortcuts();

  // 启动后静默检查更新（非阻塞，不会影响启动）。
  bootstrapUpdater();

  // 首屏初始化完成：同步窗口背景色后显示窗口（窗口以 visible:false 创建）。
  const bg = getComputedStyle(document.body).backgroundColor;
  invoke('set_window_bg', { color: bg })
    .catch(() => {})
    .finally(() => { invoke('app_ready').catch(() => {}); });
}

bootstrap().catch(error => {
  // 启动失败至少让用户看到原因，而不是一个空白窗口。
  console.error('[SubPilot] 启动失败', error);
  reportBootFailure(error);
});
