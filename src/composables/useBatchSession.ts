/**
 * 批量导出面板的运行时实现：选文件、增删、启动/取消。
 * 面板状态在 useBatch，组件只调用 batchActions。
 */
import { invoke, openFile, MEDIA_EXTENSIONS } from '../platform/tauri.ts';
import { batchActions, batchState, type BatchFile } from './useBatch.ts';
import { settings } from './useSettings.ts';
import { setOverlay } from './useOverlays.ts';
import { setStatusText } from './useStatus.ts';
import { t } from '../i18n/index.ts';

export function refreshBatchButtons(): void {
  invoke('get_batch_status')
    .then(b => { batchState.running = Boolean(b?.running); })
    .catch(() => { batchState.running = false; });
}

/** 打开面板时重置目标语言并刷新按钮状态。 */
export function prepareBatchPanel(): void {
  batchState.target = settings.target_lang;
  setOverlay('batchOverlay', true);
  refreshBatchButtons();
}

/** 把面板意图接到真实实现上（启动时调用一次）。 */
export function installBatchActions(): void {
  Object.assign(batchActions, {
    close: () => setOverlay('batchOverlay', false),
    add: async () => {
      const files = await openFile({
        multiple: true,
        filters: [{ name: t('topbar.videoAudioFilter'), extensions: MEDIA_EXTENSIONS }],
      });
      if (!files) return;
      const arr = Array.isArray(files) ? files : [files];
      for (const path of arr) {
        if (!batchState.files.some(f => f.path === path)) {
          batchState.files.push({ path, name: path.split(/[\\/]/).pop() || path, lang: batchState.lang, target: batchState.target });
        }
      }
      refreshBatchButtons();
    },
    removeSelected: () => {
      batchState.files = batchState.files.filter(f => !f.sel);
      refreshBatchButtons();
    },
    removeOne: (file: BatchFile) => {
      batchState.files = batchState.files.filter(f => f !== file);
      refreshBatchButtons();
    },
    start: async () => {
      if (!batchState.files.length) return;
      try {
        const r = await invoke('batch_export', {
          files: batchState.files.map(f => ({
            path: f.path,
            language: f.lang || null,
            target: f.target || settings.target_lang,
          })),
        });
        setStatusText(`📦 ${r}`);
        batchState.files.forEach(f => { f.state = '待处理'; delete f.sel; });
        refreshBatchButtons();
      } catch (e) {
        setStatusText(`⚠ ${e}`);
      }
    },
    stop: () => { invoke('cancel_batch').catch(() => {}); },
    toggleSelect: (file: BatchFile) => { file.sel = !file.sel; },
    setLang: (file: BatchFile, value: string) => { file.lang = value; },
    setTarget: (file: BatchFile, value: string) => { file.target = value; },
  });
}
