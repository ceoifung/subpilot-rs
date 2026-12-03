<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import DialogShell from './DialogShell.vue';
import { setOverlay } from '../../composables/useOverlays.ts';
import {
  updaterState,
  buildVariant,
  checkForUpdate,
  downloadUpdate,
  installAndRestart,
  dismissUpdate,
} from '../../composables/useUpdater.ts';

const { t } = useI18n();

const variantLabel = computed(() =>
  t(buildVariant.value === 'gpu' ? 'update.variantGpu' : 'update.variantCpu'),
);

const statusText = computed(() => {
  const s = updaterState.value;
  switch (s.phase) {
    case 'checking':
      return t('update.checking');
    case 'up-to-date':
      return t('update.upToDate');
    case 'available':
      return t('update.found', { version: s.version });
    case 'downloading':
      return s.percent >= 0 ? t('update.downloading', { percent: s.percent }) : t('update.downloadingUnknown');
    case 'ready':
      return t('update.ready');
    case 'installing':
      return t('update.installing');
    case 'error':
      return t('update.failed', { error: s.error });
    default:
      return '';
  }
});

const showProgress = computed(() =>
  updaterState.value.phase === 'downloading' && updaterState.value.percent >= 0,
);

const progressStyle = computed(() => ({ width: `${Math.max(0, Math.min(100, updaterState.value.percent))}%` }));

function close() {
  void dismissUpdate();
  setOverlay('updateOverlay', false);
}

async function onPrimary() {
  const phase = updaterState.value.phase;
  if (phase === 'available') {
    await downloadUpdate();
  } else if (phase === 'ready') {
    await installAndRestart();
  } else if (phase === 'up-to-date' || phase === 'error') {
    await checkForUpdate(true);
  }
}

const primaryLabel = computed(() => {
  const phase = updaterState.value.phase;
  if (phase === 'available') return t('update.download');
  if (phase === 'ready') return t('update.installRestart');
  if (phase === 'up-to-date' || phase === 'error') return t('update.recheck');
  return '';
});

const showPrimary = computed(() => ['available', 'ready', 'up-to-date', 'error'].includes(updaterState.value.phase));
const primaryDisabled = computed(() => updaterState.value.phase === 'installing');

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') close();
}
</script>

<template>
  <DialogShell
    labelled-by="updateTitle"
    :title="t('update.title')"
    panel-class="update-panel"
    @keydown="onKeydown"
  >
    <div class="update-body">
      <p class="update-variant">{{ t('update.variant', { variant: variantLabel }) }}</p>
      <p v-if="updaterState.currentVersion" class="update-current">{{ t('update.current', { version: updaterState.currentVersion }) }}</p>

      <p class="update-status" aria-live="polite">{{ statusText }}</p>

      <div v-if="showProgress" class="update-progress" role="progressbar" :aria-valuenow="updaterState.percent" aria-valuemin="0" aria-valuemax="100">
        <div class="update-progress-fill" :style="progressStyle"></div>
      </div>

      <p v-if="updaterState.busy && updaterState.phase === 'installing'" class="update-busy">{{ t('update.busy') }}</p>

      <template v-if="updaterState.phase === 'available' || updaterState.phase === 'ready'">
        <p class="update-notes-title">{{ t('update.notes') }}</p>
        <pre class="update-notes">{{ updaterState.notes || t('update.noNotes') }}</pre>
      </template>
    </div>

    <template #actions>
      <button v-if="showPrimary" id="updatePrimary" class="batch-btn" type="button" :disabled="primaryDisabled" @click="onPrimary">{{ primaryLabel }}</button>
      <button id="updateClose" class="batch-btn" type="button" @click="close">{{ t('update.later') }}</button>
    </template>
  </DialogShell>
</template>
