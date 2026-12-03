<script setup lang="ts">
import { computed } from 'vue';
import { statusState } from '../composables/useStatus';
import { localizeRuntimeMessage } from '../i18n/index';

const statusText = computed(() => localizeRuntimeMessage(statusState.text));
const ariaLabel = computed(() => localizeRuntimeMessage(statusState.ariaLabel));
const ariaText = computed(() => statusState.ariaText ? localizeRuntimeMessage(statusState.ariaText) : undefined);
</script>

<template>
  <div
    id="statusBar" class="status-bar"
    :class="{ 'model-loading': statusState.modelLoading, 'model-load-error': statusState.modelError }"
    :style="{ '--progress': statusState.progress }"
  >
    <span id="statusText" role="status">{{ statusText }}</span>
    <div
      id="statusProgress" class="status-progress" role="progressbar"
      aria-valuemin="0"
      :aria-label="ariaLabel"
      :aria-valuemax="statusState.ariaMax"
      :aria-valuenow="statusState.ariaNow"
      :aria-busy="statusState.ariaBusy"
      :aria-valuetext="ariaText"
    ></div>
  </div>
</template>
