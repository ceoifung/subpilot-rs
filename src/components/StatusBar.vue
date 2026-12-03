<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { statusState } from '../composables/useStatus';

const { t } = useI18n();
</script>

<template>
  <div
    id="statusBar" class="status-bar"
    :class="{ 'model-loading': statusState.modelLoading, 'model-load-error': statusState.modelError }"
    :style="{ '--progress': statusState.progress }"
  >
    <span id="statusText" role="status">{{ statusState.text }}</span>
    <div
      id="statusProgress" class="status-progress" role="progressbar"
      aria-valuemin="0"
      :aria-label="statusState.ariaLabel"
      :aria-valuemax="statusState.ariaMax"
      :aria-valuenow="statusState.ariaNow"
      :aria-busy="statusState.ariaBusy"
      :aria-valuetext="statusState.ariaText || undefined"
    ></div>
  </div>
</template>
