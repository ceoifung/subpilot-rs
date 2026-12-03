/**
 * 状态栏轮询：模型初始化优先；就绪后交还字幕/批量任务。
 * 之前这段逻辑直接改 #statusText / #statusBar 的 DOM，现在只写 useStatus 的响应式状态。
 */
import { invoke } from '../platform/tauri.ts';
import { playbackSession } from './usePlaybackSession.ts';
import { isOverlayOpen } from './useOverlays.ts';
import { batchState } from './useBatch.ts';
import { refreshBatchButtons } from './useBatchSession.ts';
import { setStatusProgress, setStatusText } from './useStatus.ts';
import { ModelLoadingIndicator } from '../model-loading.ts';

export const modelLoadingIndicator = new ModelLoadingIndicator();

interface BatchStatus {
  running: boolean;
  total: number;
  done: number;
  failed: number;
  message?: string;
  files: Array<{ name: string; state?: string }>;
}

let batchFinishedAt = 0;
let statusPollBusy = false;

function emptyBatch(): BatchStatus {
  return { running: false, total: 0, done: 0, failed: 0, files: [] };
}

export async function pollStatusBar(): Promise<void> {
  if (statusPollBusy) return;
  statusPollBusy = true;
  try {
    const [b, inference] = await Promise.all([
      invoke('get_batch_status').catch(emptyBatch) as Promise<BatchStatus>,
      invoke('get_inference_status').catch(() => null),
    ]);
    const modelsOwnBar = modelLoadingIndicator.render(inference, playbackSession.subtitleActive || b.running || b.total > 0);
    if (b.running) {
      batchFinishedAt = 0;
      const pct = b.total > 0 ? ((b.done + b.failed) / b.total) * 100 : 0;
      if (!modelsOwnBar) {
        setStatusText(b.message || '');
        setStatusProgress(pct);
      }
      // 面板同步: 按文件名匹配更新行状态
      if (isOverlayOpen('batchOverlay')) {
        for (const bf of b.files) {
          const local = batchState.files.find(f => f.name === bf.name);
          if (local) local.state = bf.state;
        }
        batchState.summary = b.total > 0 ? `${b.done + b.failed} / ${b.total} · 失败 ${b.failed}` : '';
        batchState.progress = pct;
        batchState.running = true;
      }
      return;
    }
    if (isOverlayOpen('batchOverlay')) {
      batchState.summary = b.total > 0 ? `${b.done + b.failed} / ${b.total} · 失败 ${b.failed}` : '';
      if (b.done + b.failed >= b.total && b.total > 0) {
        batchState.progress = 100;
        refreshBatchButtons();
      }
    }
    if (modelsOwnBar) return;
    if (batchFinishedAt > 0 && performance.now() - batchFinishedAt < 10000) return;
    if (b.done + b.failed > 0 && batchFinishedAt === 0 && b.total > 0) {
      batchFinishedAt = performance.now();
      setStatusText(b.message || '');
      setStatusProgress(((b.done + b.failed) / b.total) * 100);
      return;
    }
    batchFinishedAt = 0;
    if (!playbackSession.subtitleActive) return;
    const session = playbackSession.sessionId;
    const st = await invoke('get_engine_status', { sessionId: session }) as {
      current_message?: string;
      total_entries?: number;
      translated?: number;
    };
    if (session !== playbackSession.sessionId || !playbackSession.subtitleActive) return;
    if (st.current_message) setStatusText(st.current_message);
    const pct = st.total_entries ? ((st.translated || 0) / st.total_entries) * 100 : 0;
    setStatusProgress(pct);
  } catch {
    /* 忽略 */
  } finally {
    statusPollBusy = false;
  }
}

export function resetStatusPollForTest(): void {
  batchFinishedAt = 0;
  statusPollBusy = false;
}
