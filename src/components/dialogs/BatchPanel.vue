<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { batchActions, batchState, LANG_OPTIONS, TARGET_OPTIONS, type BatchFile } from '../../composables/useBatch';
import { setOverlay } from '../../composables/useOverlays';
import DialogShell from './DialogShell.vue';
import { localizeRuntimeMessage } from '../../i18n/index';

const { t } = useI18n();

const langOptions = computed(() => LANG_OPTIONS.map(o => ({ ...o, label: t(o.labelKey) })));
const targetOptions = computed(() => TARGET_OPTIONS.map(o => ({ ...o, label: t(o.labelKey) })));

function onDefaultLang(event: Event) {
  batchState.lang = (event.target as HTMLSelectElement).value;
}
function stateClass(file: BatchFile): string {
  const st = file.state || t('batch.pending');
  if (st.startsWith('✓')) return 'ok';
  if (st.startsWith('✗')) return 'err';
  if (['处理中', '识别', '翻译', '音轨', 'Whisper'].some(p => st.startsWith(p))) return 'run';
  return '';
}
function stateText(file: BatchFile): string {
  return localizeRuntimeMessage(file.state || t('batch.pending'));
}
const summaryText = computed(() => localizeRuntimeMessage(batchState.summary));
function close() {
  setOverlay('batchOverlay', false);
}
</script>

<template>
  <DialogShell
    labelled-by="batchTitle"
    :title="t('batch.title')"
  >
    <template #header-trailing>
      <span id="batchSummary" class="batch-summary">{{ summaryText }}</span>
    </template>
    <div class="batch-toolbar">
      <label>{{ t('batch.language') }}</label>
      <select id="batchLang" :value="batchState.lang" @change="onDefaultLang">
        <option v-for="option in langOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
      </select>
      <span id="batchTarget" class="batch-target">{{ t('batch.target', { target: batchState.target }) }}</span>
    </div>
    <p class="batch-hint">{{ t('batch.hint') }}</p>
    <div id="batchList" class="batch-list">
      <div
        v-for="file in batchState.files" :key="file.path"
        class="bf" :class="{ sel: file.sel }"
        @click="batchActions.toggleSelect(file)"
      >
        <div style="display:flex;gap:6px;flex:1;min-width:0;align-items:center">
          <span class="name" :title="file.path">{{ file.name }}</span>
          <select
            class="mini" :value="file.lang || ''" :title="t('batch.asrTitle')"
            @click.stop @change="batchActions.setLang(file, ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="option in langOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
          <select
            class="mini" :value="file.target || ''" :title="t('batch.targetTitle')"
            @click.stop @change="batchActions.setTarget(file, ($event.target as HTMLSelectElement).value)"
          >
            <option v-for="option in targetOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
          <span class="del" :title="t('batch.removeItemTitle')" @click.stop="batchActions.removeOne(file)">✕</span>
        </div>
        <span class="st" :class="stateClass(file)" style="width:100%;text-align:right">{{ stateText(file) }}</span>
      </div>
    </div>
    <div class="batch-progress"><div id="batchProgressBar" :style="{ width: `${batchState.progress}%` }"></div></div>
    <template #actions>
      <button id="batchAdd" class="batch-btn" type="button" :disabled="batchState.running" @click="batchActions.add()">{{ t('batch.add') }}</button>
      <button id="batchRemove" class="batch-btn" type="button" :disabled="batchState.running" @click="batchActions.removeSelected()">{{ t('batch.remove') }}</button>
      <span class="spacer"></span>
      <button id="batchStop" class="batch-btn" type="button" :style="{ display: batchState.running ? '' : 'none' }" @click="batchActions.stop()">{{ t('batch.stop') }}</button>
      <button id="batchStart" class="batch-btn primary" type="button" :style="{ display: batchState.running ? 'none' : '' }" @click="batchActions.start()">{{ t('batch.start') }}</button>
      <button id="batchClose" class="batch-btn" type="button" @click="close">{{ t('batch.close') }}</button>
    </template>
  </DialogShell>
</template>
