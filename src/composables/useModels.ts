import { reactive } from 'vue';

/** 模型用途；后端 ModelStatus.role 直接给出。 */
export type ModelRole = 'asr' | 'translate' | 'other';

/** 单个模型的展示条目：下载面板与模型管理面板共用同一份数据。 */
export interface ModelEntry {
  /** 相对 models/ 的路径，同时作为稳定 key。 */
  rel: string;
  /** 后端给出的展示名。 */
  name: string;
  role: ModelRole;
  missing: boolean;
  downloading: boolean;
  doneBytes: number;
  totalBytes: number;
  error: string;
  /** 0..100 */
  percent: number;
  /** 已本地化的状态文案。 */
  status: string;
  state: 'ok' | 'err' | 'run' | '';
  /** 运行设备（来自推理状态）；未知时为空。 */
  device: string;
}

export const modelsState = reactive({
  entries: [] as ModelEntry[],
  /** 模型目录绝对路径，模型管理面板展示用。 */
  modelsDir: '',
  buttonMode: 'start' as 'start' | 'cancel',
  buttonLabel: '',
  buttonDisabled: false,
  /** 至少成功查询过一次后端。 */
  checked: false,
});

export interface ModelActions {
  /** 下载面板「稍后再说」 */
  close(): void;
  download(): Promise<void>;
  /** 打开模型管理面板（先刷新状态） */
  openManager(): Promise<void>;
  closeManager(): void;
  /** 在系统文件管理器中打开模型目录 */
  openDir(): Promise<void>;
  /** 重新查询模型状态 */
  refresh(): Promise<void>;
}

function noopActions(): ModelActions {
  return {
    close() {},
    async download() {},
    async openManager() {},
    closeManager() {},
    async openDir() {},
    async refresh() {},
  };
}

export const modelActions: ModelActions = noopActions();

export function registerModelActions(actions: Partial<ModelActions>): void {
  Object.assign(modelActions, actions);
}

/** 全部模型就绪（供播放会话判断是否需要提示下载）。 */
export function modelsReady(): boolean {
  return modelsState.entries.length > 0 && modelsState.entries.every(entry => !entry.missing);
}

/** 面板里统一使用的体积文案，避免到处写 GB/MB 换算。 */
export function formatModelSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const gib = bytes / 1073741824;
  if (gib >= 1) return `${gib.toFixed(2)} GB`;
  const mib = bytes / 1048576;
  if (mib >= 1) return `${mib.toFixed(1)} MB`;
  return `${Math.round(bytes)} B`;
}

export function resetModelsForTest(): void {
  modelsState.entries = [];
  modelsState.modelsDir = '';
  modelsState.buttonMode = 'start';
  modelsState.buttonLabel = '';
  modelsState.buttonDisabled = false;
  modelsState.checked = false;
  Object.assign(modelActions, noopActions());
}
