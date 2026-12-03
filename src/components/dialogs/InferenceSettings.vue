<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { setOverlay } from '../../composables/useOverlays.ts';
import DialogShell from './DialogShell.vue';
import { localizeRuntimeMessage } from '../../i18n/index';
import {
  settings,
  inferenceStatus,
  inferenceError,
  saveError,
  pendingSaves,
  setInferenceMode,
  type InferenceMode,
} from '../../composables/useSettings';

const { t } = useI18n();

const modeOptions = computed(() => [
  { value: 'hybrid', label: t('inference.modeHybrid') },
  { value: 'auto', label: t('inference.modeAuto') },
  { value: 'cpu', label: t('inference.modeCpu') },
  { value: 'gpu', label: t('inference.modeGpu') },
]);

const deviceLabels: Record<string, string> = {
  pending: 'devicePending',
  loading: 'deviceLoading',
  cpu: 'deviceCpu',
  gpu: 'deviceGpu',
  error: 'deviceError',
};
const modeKeys: Record<string, string> = {
  hybrid: 'modeHybrid',
  auto: 'modeAuto',
  cpu: 'modeCpu',
  gpu: 'modeGpu',
};

function deviceText(value: string): string {
  const key = deviceLabels[value];
  return key ? t(`inference.${key}`) : value;
}

function modeText(value: string): string {
  const key = modeKeys[value];
  return key ? t(`inference.${key}`) : value;
}

const statusText = computed(() => {
  if (inferenceError.value) return t('inference.readFailed', { error: inferenceError.value });
  const state = inferenceStatus.value;
  if (!state) return t('inference.reading');
  const lines = [
    t('inference.currentRun', { mode: modeText(state.active_mode) }),
    t('inference.asrDevice', { device: deviceText(state.whisper) }),
    t('inference.translateDevice', { device: deviceText(state.translate) }),
  ];
  if (state.plan?.reason) lines.push(localizeRuntimeMessage(state.plan.reason));
  if (state.notes?.length) lines.push(...state.notes.map(localizeRuntimeMessage));
  return lines.join('\n');
});

const noticeText = computed(() => {
  if (saveError.value) return t('inference.saveFailed', { error: saveError.value });
  if (inferenceStatus.value && inferenceStatus.value.active_mode !== settings.inference_mode) {
    return t('inference.restartPending');
  }
  return t('inference.restart');
});

function onModeChange(event: Event) {
  void setInferenceMode((event.target as HTMLSelectElement).value as InferenceMode);
}

function close() {
  setOverlay('inferenceOverlay', false);
}
</script>

<template>
  <DialogShell
    labelled-by="inferenceTitle"
    :title="t('inference.title')"
    panel-class="inference-panel"
  >
    <div class="lang-form">
      <label class="lang-row"><span>{{ t('inference.mode') }}</span>
        <select id="inferenceMode" :disabled="pendingSaves > 0" :value="settings.inference_mode" @change="onModeChange">
          <option v-for="option in modeOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
        </select>
      </label>
      <p class="lang-hint">{{ t('inference.hint') }}</p>
      <p id="inferenceStatus" class="inference-status" aria-live="polite">{{ statusText }}</p>
      <p id="inferenceNotice" class="lang-hint" aria-live="polite">{{ noticeText }}</p>
    </div>
    <template #actions>
      <button id="inferenceClose" class="batch-btn" type="button" @click="close">{{ t('common.close') }}</button>
    </template>
  </DialogShell>
</template>
