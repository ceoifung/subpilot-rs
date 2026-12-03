// 复用底部处理进度。只显示真实加载阶段/已完成模型数，不推算模型内部百分比。
// 直接写 useStatus 的响应式状态，不再通过 classList / setAttribute 之类的 DOM 外观接口绕一圈。
import {
  getStatusText,
  setModelProgress,
  setStatusModelError,
  setStatusModelLoading,
  setStatusProgress,
  setStatusText,
} from './composables/useStatus.ts';

const BUSY_STAGES = ['pending', 'preparing', 'whisper', 'translate'];
const ERROR_STAGES = ['error', 'waiting_models'];

interface LoadState {
  stage?: string;
  message?: string;
  total?: number;
  completed?: number;
}

export interface InferenceSnapshot {
  loading?: LoadState | null;
  whisper?: string;
  translate?: string;
}

function deviceLabel(device: string | undefined): string {
  return ({ cpu: 'CPU', gpu: 'GPU' } as Record<string, string>)[device || ''] || '未加载';
}

function loadingMessage(load: LoadState): string {
  const done = Math.max(0, load.completed || 0);
  const total = Math.max(1, load.total || 2);
  switch (load.stage) {
    case 'pending':
    case 'preparing':
      return `正在准备AI模型（${done}/${total}）`;
    case 'whisper':
      return `正在加载识别模型（${done}/${total}）`;
    case 'translate':
      return `正在加载翻译模型（${done}/${total}）`;
    case 'waiting_models':
      return load.message || '等待模型文件';
    default:
      return load.message || '';
  }
}

export class ModelLoadingIndicator {
  private ownsBar = false;
  private readyAnnounced = false;

  release(): void {
    setStatusModelLoading(false);
    setStatusModelError(false);
    if (this.ownsBar) setStatusProgress(0);
    this.ownsBar = false;
  }

  /** true 表示本次轮询由模型状态占用底栏；hasTask 表示已有字幕或批量任务接管。 */
  render(status: InferenceSnapshot | null, hasTask = false): boolean {
    if (!status) return this.ownsBar; // 查询暂时失败时保留已知加载状态，不能误交还进度条。
    const load = status.loading;
    if (!load) {
      this.release();
      return false;
    }
    if (load.stage === 'ready') {
      this.release();
      if (!this.readyAnnounced && !hasTask) {
        const done = Math.max(0, load.completed || load.total || 2);
        const total = Math.max(1, load.total || 2);
        setStatusText(`✓ AI模型已加载（${done}/${total}） · 识别${deviceLabel(status.whisper)} / 翻译${deviceLabel(status.translate)}`);
        setStatusProgress(100);
      }
      this.readyAnnounced = true;
      return false;
    }
    this.readyAnnounced = false;
    this.ownsBar = true;
    const busy = BUSY_STAGES.includes(load.stage || '');
    const error = ERROR_STAGES.includes(load.stage || '');
    setStatusModelLoading(busy);
    setStatusModelError(error);
    const message = `${error ? '⚠ ' : ''}${loadingMessage(load)}`;
    if (getStatusText() !== message) setStatusText(message);
    const total = Math.max(1, load.total || 2);
    const done = Math.min(total, Math.max(0, load.completed || 0));
    setModelProgress({
      label: '模型加载进度',
      max: total,
      now: done,
      busy,
      text: `${message}，已完成${done}/${total}`,
    });
    return true;
  }
}
