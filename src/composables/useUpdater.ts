/**
 * 应用内更新：基于 @tauri-apps/plugin-updater 的真实 API。
 *
 * 设计要点：
 * - check() 返回 Update | null（null 表示无更新），不是 { available }。
 * - 事件结构是 { event: 'Started'|'Progress'|'Finished', data }，进度用 chunkLength 累加、contentLength 作总量。
 * - 版本说明是 Update.body，新版本是 Update.version，当前版本是 Update.currentVersion。
 * - 动态 import 插件，浏览器预览/Node 测试里自动降级，不在模块顶层加载 Tauri 包。
 * - 启动后台检查不阻塞、不静默安装；下载完成后由 UI 让用户确认，批量/模型任务忙时延后安装。
 */
import { ref } from 'vue';
import { batchState } from './useBatch.ts';
import { modelsState } from './useModels.ts';
import { invoke } from '../platform/tauri.ts';

export type UpdateEvent =
  | { event: 'Started'; data: { contentLength?: number } }
  | { event: 'Progress'; data: { chunkLength: number } }
  | { event: 'Finished' };

/** 与插件 Update 类对齐的最小结构（避免顶层 import 类型触发运行时加载）。 */
export interface UpdateHandle {
  version: string;
  currentVersion: string;
  date?: string;
  body?: string;
  download(onEvent?: (e: UpdateEvent) => void): Promise<void>;
  install(options?: { restartAfterInstall?: boolean }): Promise<void>;
  close(): Promise<void>;
}

export type UpdaterPhase = 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading' | 'ready' | 'installing' | 'error';

export interface UpdaterView {
  phase: UpdaterPhase;
  /** 新版本号 */
  version: string;
  /** 当前版本号 */
  currentVersion: string;
  /** 版本说明（Release notes） */
  notes: string;
  /** 已下载字节 */
  downloaded: number;
  /** 总字节（未知时为 0） */
  total: number;
  /** 进度 0..100；总量未知时为 -1 */
  percent: number;
  /** 忙：批量导出或模型下载进行中，安装会被延后 */
  busy: boolean;
  error: string;
}

export const updaterState = ref<UpdaterView>({
  phase: 'idle',
  version: '',
  currentVersion: '',
  notes: '',
  downloaded: 0,
  total: 0,
  percent: 0,
  busy: false,
  error: '',
});

/** 当前持有的更新对象与下载游标（模块内部，不进响应式状态）。 */
let currentUpdate: UpdateHandle | null = null;
let downloadedBytes = 0;
let totalBytes = 0;

/** 动态加载插件；浏览器/Node 环境返回 null。 */
async function loadUpdater(): Promise<{ check: (opts?: object) => Promise<UpdateHandle | null> } | null> {
  try {
    return await import('@tauri-apps/plugin-updater') as unknown as { check: (opts?: object) => Promise<UpdateHandle | null> };
  } catch {
    return null;
  }
}

function resetProgress(): void {
  downloadedBytes = 0;
  totalBytes = 0;
  updaterState.value.downloaded = 0;
  updaterState.value.total = 0;
  updaterState.value.percent = 0;
}

/** 批量导出或模型下载是否进行中。 */
export function isUpdateBusy(): boolean {
  const batchBusy = batchState.running;
  const modelBusy = modelsState.entries.some(entry => entry.downloading);
  return Boolean(batchBusy || modelBusy);
}

function refreshBusy(): void {
  updaterState.value.busy = isUpdateBusy();
}

/** 检查更新。manual=true 时把错误写入状态供 UI 展示；silent 时只记录到控制台。 */
export async function checkForUpdate(manual = false): Promise<boolean> {
  if (updaterState.value.phase === 'checking' || updaterState.value.phase === 'downloading' || updaterState.value.phase === 'installing') {
    return false;
  }
  resetProgress();
  if (currentUpdate) {
    await currentUpdate.close().catch(() => {});
    currentUpdate = null;
  }
  updaterState.value.phase = 'checking';
  updaterState.value.error = '';

  const plugin = await loadUpdater();
  if (!plugin) {
    updaterState.value.phase = manual ? 'error' : 'idle';
    if (manual) updaterState.value.error = '当前环境不支持应用内更新（请在桌面应用中检查）';
    return false;
  }

  try {
    const update = await plugin.check();
    if (!update) {
      updaterState.value.phase = 'up-to-date';
      updaterState.value.version = '';
      updaterState.value.notes = '';
      return false;
    }
    currentUpdate = update;
    updaterState.value.phase = 'available';
    updaterState.value.version = update.version;
    updaterState.value.currentVersion = update.currentVersion;
    updaterState.value.notes = (update.body || '').trim();
    return true;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error('[Updater] 检查更新失败:', msg);
    updaterState.value.phase = manual ? 'error' : 'idle';
    if (manual) updaterState.value.error = msg;
    return false;
  }
}

/** 下载更新（不安装）。进度写入 updaterState。 */
export async function downloadUpdate(): Promise<boolean> {
  if (!currentUpdate || updaterState.value.phase !== 'available') return false;
  updaterState.value.phase = 'downloading';
  updaterState.value.error = '';
  resetProgress();

  try {
    await currentUpdate.download((event: UpdateEvent) => {
      if (event.event === 'Started' && typeof event.data.contentLength === 'number') {
        totalBytes = event.data.contentLength as number;
      } else if (event.event === 'Progress') {
        downloadedBytes += event.data.chunkLength;
      }
      updaterState.value.downloaded = downloadedBytes;
      updaterState.value.total = totalBytes;
      updaterState.value.percent = totalBytes > 0
        ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
        : -1;
    });
    updaterState.value.percent = 100;
    updaterState.value.phase = 'ready';
    return true;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error('[Updater] 下载更新失败:', msg);
    updaterState.value.phase = 'error';
    updaterState.value.error = msg;
    return false;
  }
}

/** 等待批量/模型任务空闲。返回 false 表示调用方应放弃安装。 */
function waitUntilIdle(shouldAbort: () => boolean, onBusy: () => void, intervalMs = 1500): Promise<boolean> {
  refreshBusy();
  if (!isUpdateBusy()) return Promise.resolve(true);
  onBusy();
  return new Promise<boolean>(resolve => {
    const timer = setInterval(() => {
      refreshBusy();
      if (shouldAbort()) {
        clearInterval(timer);
        resolve(false);
      } else if (!isUpdateBusy()) {
        clearInterval(timer);
        resolve(true);
      }
    }, intervalMs);
  });
}

/** 安装更新并重启。Windows 由安装器处理重启；Linux/macOS 需 process.relaunch()。 */
export async function installAndRestart(): Promise<boolean> {
  if (!currentUpdate || updaterState.value.phase !== 'ready') return false;
  updaterState.value.phase = 'installing';
  updaterState.value.error = '';

  // 批量导出/模型下载进行中时延后安装，直到空闲或弹窗关闭。
  const ok = await waitUntilIdle(
    () => updaterState.value.phase !== 'installing',
    () => { updaterState.value.busy = true; },
  );
  if (!ok) {
    updaterState.value.phase = 'ready';
    return false;
  }

  try {
    // Windows: install() 启动安装器后自行退出（restartAfterInstall 让安装器结束后拉起新版本），
    //          因此下面的 relaunch() 在 Windows 上通常不会执行到。
    // macOS/Linux: install() 返回后需前端主动 relaunch() 才能运行新版本。
    await currentUpdate.install({ restartAfterInstall: true });
    try {
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    } catch (error) {
      // Windows 安装器接管时进到这里属正常；真正需要重启的平台会提示手动重启。
      console.error('[Updater] 自动重启未触发，请手动重启应用:', error);
    }
    return true;
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.error('[Updater] 安装更新失败:', msg);
    updaterState.value.phase = 'error';
    updaterState.value.error = msg;
    return false;
  }
}

/** 放弃当前更新（关闭弹窗时调用，重置到 idle 并释放资源）。 */
export async function dismissUpdate(): Promise<void> {
  if (updaterState.value.phase === 'installing') return;
  if (currentUpdate) {
    await currentUpdate.close().catch(() => {});
    currentUpdate = null;
  }
  resetProgress();
  updaterState.value.phase = 'idle';
  updaterState.value.error = '';
}

/** 当前构建变体（cpu/gpu），用于 UI 展示；由 Rust feature 决定。 */
export const buildVariant = ref<'cpu' | 'gpu'>('cpu');

/** 读取构建变体（桌面端走 Rust 命令，浏览器保持默认 cpu）。 */
export async function loadBuildVariant(): Promise<'cpu' | 'gpu'> {
  try {
    const value = await invoke('get_build_variant');
    buildVariant.value = value === 'gpu' ? 'gpu' : 'cpu';
  } catch {
    buildVariant.value = 'cpu';
  }
  return buildVariant.value;
}

/** 启动时后台静默检查：不弹窗、不安装，仅把状态置为 available 供 UI 提示。 */
export function bootstrapUpdater(): void {
  setTimeout(() => {
    void loadBuildVariant();
    void checkForUpdate(false);
  }, 3000);
}
