import { reactive } from 'vue';

export interface BatchFile {
  path: string;
  name: string;
  lang?: string;
  target?: string;
  state?: string;
  sel?: boolean;
}

export const LANG_OPTIONS = [
  { value: '', labelKey: 'subtitle.autoDetect' },
  { value: 'zh', labelKey: 'subtitle.langZh' },
  { value: 'en', labelKey: 'subtitle.langEn' },
  { value: 'ja', labelKey: 'subtitle.langJa' },
  { value: 'ko', labelKey: 'subtitle.langKo' },
  { value: 'fr', labelKey: 'subtitle.langFr' },
  { value: 'de', labelKey: 'subtitle.langDe' },
  { value: 'ru', labelKey: 'subtitle.langRu' },
];

export const TARGET_OPTIONS = [
  { value: '简体中文', labelKey: 'subtitle.targetSimplified' },
  { value: '繁體中文', labelKey: 'subtitle.targetTraditional' },
  { value: 'English', labelKey: 'subtitle.targetEnglish' },
];

/** 批量面板状态；列表、按钮与进度条全部由 Vue 渲染。 */
export const batchState = reactive({
  files: [] as BatchFile[],
  lang: '',
  target: '简体中文',
  summary: '',
  progress: 0,
  running: false,
});

export interface BatchActions {
  close(): void;
  add(): void;
  removeSelected(): void;
  removeOne(file: BatchFile): void;
  start(): void;
  stop(): void;
  toggleSelect(file: BatchFile): void;
  setLang(file: BatchFile, value: string): void;
  setTarget(file: BatchFile, value: string): void;
}

function noopActions(): BatchActions {
  return {
    close() {}, add() {}, removeSelected() {}, removeOne() {}, start() {}, stop() {},
    toggleSelect() {}, setLang() {}, setTarget() {},
  };
}

export const batchActions: BatchActions = noopActions();

export function registerBatchActions(actions: Partial<BatchActions>): void {
  Object.assign(batchActions, actions);
}

export function resetBatchForTest(): void {
  batchState.files = [];
  batchState.lang = '';
  batchState.target = '简体中文';
  batchState.summary = '';
  batchState.progress = 0;
  batchState.running = false;
  Object.assign(batchActions, noopActions());
}
