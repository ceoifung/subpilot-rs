import { reactive } from 'vue';

/**
 * 底部状态栏状态。所有写入都走下面的 setStatusText / setStatusProgress，
 * 组件只读这份响应式状态，不再存在「外部脚本直接改 DOM 节点」的中间层。
 */
export const statusState = reactive({
  text: '正在读取AI模型状态…',
  progress: '0%',
  modelLoading: false,
  modelError: false,
  ariaLabel: '处理进度',
  ariaMax: '100',
  ariaNow: '0',
  ariaBusy: 'false',
  ariaText: '',
});

export function setStatusText(text: string): void {
  statusState.text = String(text);
}

export function getStatusText(): string {
  return statusState.text;
}

export function setStatusProgress(percent: number): void {
  const value = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
  statusState.progress = `${Number(value.toFixed(1))}%`;
  statusState.ariaLabel = '处理进度';
  statusState.ariaMax = '100';
  statusState.ariaNow = value.toFixed(1);
  statusState.ariaBusy = 'false';
  statusState.ariaText = '';
}

export function setStatusModelLoading(loading: boolean): void {
  statusState.modelLoading = loading;
}

export function setStatusModelError(error: boolean): void {
  statusState.modelError = error;
}

/** 模型加载进度：分母是模型数量而不是百分比，交给 aria 读屏使用。 */
export function setModelProgress(options: { label: string; max: number; now: number; busy: boolean; text: string }): void {
  const ratio = options.max > 0 ? options.now / options.max : 0;
  statusState.progress = `${Number((ratio * 100).toFixed(1))}%`;
  statusState.ariaLabel = options.label;
  statusState.ariaMax = String(options.max);
  statusState.ariaNow = String(options.now);
  statusState.ariaBusy = String(options.busy);
  statusState.ariaText = options.text;
}

export function resetStatusForTest(): void {
  statusState.text = '正在读取AI模型状态…';
  statusState.progress = '0%';
  statusState.modelLoading = false;
  statusState.modelError = false;
  statusState.ariaLabel = '处理进度';
  statusState.ariaMax = '100';
  statusState.ariaNow = '0';
  statusState.ariaBusy = 'false';
  statusState.ariaText = '';
}
