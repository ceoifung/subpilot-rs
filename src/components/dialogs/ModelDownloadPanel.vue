<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatModelSize, modelActions, modelsReady, modelsState } from '../../composables/useModels';
import { modelRoleText, modelStatusText } from '../../composables/useModelDownload';
import { localizeRuntimeMessage } from '../../i18n/index';
import DialogShell from './DialogShell.vue';

const { t } = useI18n();

const readyCount = computed(() => modelsState.entries.filter(entry => !entry.missing).length);
</script>

<template>
  <DialogShell
    labelled-by="modelTitle"
    :title="t('model.title')"
    panel-class="model-panel model-download-panel"
  >
    <template #header-trailing>
      <span class="model-count">{{ t('model.readyCount', { done: readyCount, total: modelsState.entries.length }) }}</span>
    </template>

    <p class="model-hint">{{ t('model.hint') }}</p>

    <div class="model-summary" :class="{ 'model-summary--ready': modelsReady() }">
      <span class="model-summary__dot" aria-hidden="true"></span>
      <span>{{ modelsReady() ? t('model.readySummary') : t('model.downloadHint') }}</span>
    </div>

    <div id="modelList" class="model-download-list">
      <article v-for="entry in modelsState.entries" :key="entry.rel" class="model-card model-card--compact">
        <div class="model-card__head">
          <span class="model-role" :class="`model-role--${entry.role}`">{{ modelRoleText(entry.role) }}</span>
          <span class="model-card__name" :title="localizeRuntimeMessage(entry.name)">{{ localizeRuntimeMessage(entry.name) }}</span>
          <span class="model-card__size">{{ formatModelSize(entry.totalBytes) }}</span>
        </div>
        <div class="model-card__body">
          <span class="model-status" :class="entry.state">{{ modelStatusText(entry) }}</span>
          <span v-if="entry.missing" class="model-card__percent">{{ entry.percent.toFixed(0) }}%</span>
        </div>
        <div
          class="model-progress"
          :aria-label="t('model.downloading', { percent: entry.percent.toFixed(1) })"
        >
          <div
            class="model-progress__fill"
            :class="{ 'model-progress__fill--ready': !entry.missing }"
            :style="{ width: `${entry.missing ? entry.percent : 100}%` }"
          ></div>
        </div>
      </article>
    </div>

    <template #actions>
      <button id="modelClose" class="batch-btn" type="button" @click="modelActions.close()">{{ t('model.later') }}</button>
      <button id="modelManager" class="batch-btn" type="button" @click="modelActions.openManager()">{{ t('topbar.modelManager') }}</button>
      <button
        id="modelDownload" class="batch-btn primary" type="button"
        :disabled="modelsState.buttonDisabled" :data-mode="modelsState.buttonMode"
        @click="modelActions.download()"
      >{{ modelsState.buttonLabel }}</button>
    </template>
  </DialogShell>
</template>
