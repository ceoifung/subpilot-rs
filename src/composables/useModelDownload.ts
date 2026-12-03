/**
 * 模型数据源：下载引导弹窗与「更多 → 模型管理」共用同一份结构化状态。
 * 后端返回模型角色；推理状态提供每个角色当前实际运行的设备。
 */
import { invoke } from '../platform/tauri.ts';
import {
  formatModelSize,
  modelActions,
  modelsReady,
  modelsState,
  registerModelActions,
  resetModelsForTest as resetModelStoreForTest,
  type ModelEntry,
  type ModelRole,
} from './useModels.ts';
import { isOverlayOpen, setOverlay } from './useOverlays.ts';
import { setStatusText } from './useStatus.ts';
import { localizeRuntimeMessage, t } from '../i18n/index.ts';

export interface ModelStatusRow {
  rel: string;
  display: string;
  /** 后端 ModelStatus.role：asr / translate。老版本后端可能没有此字段。 */
  role?: string;
  missing: boolean;
  downloading: boolean;
  done_bytes: number;
  total_bytes: number;
  error: string;
}

export interface InferenceSnapshot {
  whisper?: string;
  translate?: string;
  loading?: { stage?: string; message?: string; completed?: number; total?: number } | null;
}

function normalizeRole(row: ModelStatusRow): ModelRole {
  if (row.role === 'asr' || row.role === 'translate') return row.role;
  const text = `${row.rel || ''} ${row.display || ''}`.toLowerCase();
  if (text.includes('whisper') || text.includes('ggml') || text.includes('asr')) return 'asr';
  if (text.includes('qwen') || text.includes('gguf') || text.includes('translate') || text.includes('llama')) return 'translate';
  return 'other';
}

function deviceForRole(inference: InferenceSnapshot | null, role: ModelRole): string {
  if (!inference) return '';
  if (role === 'asr') return inference.whisper || '';
  if (role === 'translate') return inference.translate || '';
  return '';
}

/** 角色标签：组件与状态文案共用，语言切换后重新渲染即可。 */
export function modelRoleText(role: ModelRole): string {
  const key = role === 'asr' ? 'model.asr' : role === 'translate' ? 'model.translate' : 'model.other';
  return t(key);
}

/** 推理设备原始值（cpu/gpu/loading/pending/error）转成本地化文案。 */
export function modelDeviceText(device: string): string {
  const keys: Record<string, string> = {
    cpu: 'inference.deviceCpu',
    gpu: 'inference.deviceGpu',
    loading: 'inference.deviceLoading',
    pending: 'inference.devicePending',
    error: 'inference.deviceError',
  };
  return t(keys[device] || 'model.deviceUnknown');
}

/** 从原始状态算出模型条目文案，不在组件里复制一套状态判断。 */
export function modelStatusText(entry: ModelEntry): string {
  if (!entry.missing) return t('model.ready');
  if (entry.downloading) return t('model.downloading', { percent: entry.percent.toFixed(1) });
  if (entry.error) return t('model.error', { error: localizeRuntimeMessage(entry.error) });
  if (entry.doneBytes > 0) return t('model.resume', { size: formatModelSize(entry.doneBytes) });
  return t('model.pending');
}

/** 把后端状态、推理设备、模型目录合成两个面板共用的条目列表。 */
export function renderModels(
  rows: ModelStatusRow[],
  inference: InferenceSnapshot | null = null,
  modelsDir = '',
): void {
  let anyDownloading = false;
  modelsState.entries = rows.map<ModelEntry>(m => {
    anyDownloading = anyDownloading || Boolean(m.downloading);
    const doneBytes = Math.max(0, Number(m.done_bytes) || 0);
    const totalBytes = Math.max(0, Number(m.total_bytes) || 0);
    const percent = totalBytes > 0 ? Math.min(100, (doneBytes / totalBytes) * 100) : 0;
    const role = normalizeRole(m);
    const entry: ModelEntry = {
      rel: m.rel,
      name: m.display,
      role,
      missing: Boolean(m.missing),
      downloading: Boolean(m.downloading),
      doneBytes,
      totalBytes,
      error: m.error || '',
      percent,
      status: '',
      state: !m.missing ? 'ok' : (m.error ? 'err' : (m.downloading ? 'run' : '')),
      device: deviceForRole(inference, role),
    };
    entry.status = modelStatusText(entry);
    return entry;
  });
  modelsState.modelsDir = modelsDir || '';
  modelsState.buttonMode = anyDownloading ? 'cancel' : 'start';
  modelsState.buttonLabel = anyDownloading ? t('model.cancelDownload') : t('model.startDownload');
  modelsState.buttonDisabled = false;
}

export async function checkModels({ show = false }: { show?: boolean } = {}): Promise<ModelStatusRow[] | null> {
  try {
    const [st, inference, dir] = await Promise.all([
      invoke('get_model_status'),
      invoke('get_inference_status').catch(() => null),
      invoke('get_models_dir').catch(() => ''),
    ]);
    if (!Array.isArray(st) || st.length === 0) return null; // 后端未就绪，不判定

    renderModels(st as ModelStatusRow[], (inference as InferenceSnapshot | null) || null, typeof dir === 'string' ? dir : '');
    modelsState.checked = true;

    if (modelsReady()) {
      // 缺模型弹窗在模型齐全后自动退场；模型管理面板是用户主动打开的，保持打开。
      if (isOverlayOpen('modelOverlay')) setOverlay('modelOverlay', false);
    } else if (show || isOverlayOpen('modelOverlay')) {
      if (show) {
        invoke('diag_log', {
          msg: `模型自检: ${st.map((m: ModelStatusRow) => (m.missing ? '缺' : '有') + m.rel.split('/').pop()).join(', ')} => 弹下载面板`,
        }).catch(() => {});
        setOverlay('modelOverlay', true);
      }
    }
    return st as ModelStatusRow[];
  } catch {
    return null; // 调用失败保持未知，不误判为缺模型
  }
}

/** 兼容旧调用方。 */
export function areModelsReady(): boolean {
  return modelsReady();
}

/** 把面板按钮接到真实实现上（启动时调用一次）。 */
export function installModelActions(): void {
  registerModelActions({
    close: () => setOverlay('modelOverlay', false),
    download: async () => {
      if (modelsState.buttonMode === 'cancel') {
        modelsState.buttonDisabled = true;
        modelsState.buttonLabel = t('model.canceling');
        invoke('cancel_download').catch(() => {});
        await new Promise(resolve => setTimeout(resolve, 600));
        await checkModels();
        return;
      }
      // 立即反馈，不等 1.2s 轮询
      modelsState.buttonDisabled = true;
      modelsState.buttonLabel = t('model.starting');
      try {
        await invoke('download_models');
      } catch (error) {
        setStatusText(`⚠ ${error}`);
      }
      await checkModels();
      modelsState.buttonDisabled = false;
    },
    openManager: async () => {
      await checkModels();
      setOverlay('modelManagerOverlay', true);
    },
    closeManager: () => setOverlay('modelManagerOverlay', false),
    openDir: async () => {
      try {
        await invoke('open_models_dir');
      } catch (error) {
        setStatusText(`⚠ ${error}`);
      }
    },
    refresh: async () => {
      await checkModels();
    },
  });
}

/** 启动时只做一次模型存在性检查：齐全则不弹任何窗口；后端暂未就绪时短暂重试。 */
export async function bootstrapModelCheck(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    if (await checkModels({ show: true })) return;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}

/** 面板打开期间刷新下载进度；关闭后不再轮询、不会重弹。 */
export function startModelOverlayPolling(intervalMs = 1200): () => void {
  const timer = setInterval(() => {
    if (isOverlayOpen('modelOverlay') || isOverlayOpen('modelManagerOverlay')) void checkModels();
  }, intervalMs);
  return () => clearInterval(timer);
}

export function resetModelsForTest(): void {
  resetModelStoreForTest();
}
