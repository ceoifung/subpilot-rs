<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatModelSize, modelActions, modelsState } from '../../composables/useModels';
import { modelDeviceText, modelRoleText, modelStatusText } from '../../composables/useModelDownload';
import { localizeRuntimeMessage } from '../../i18n/index';
import DialogShell from './DialogShell.vue';

const { t } = useI18n();

const readyCount = computed(() => modelsState.entries.filter(entry => !entry.missing).length);

function close() {
  modelActions.closeManager();
}
function statusText(entry: (typeof modelsState.entries)[number]) {
  return modelStatusText(entry);
}
</script>

<template>
  <DialogShell
    labelled-by="modelManagerTitle"
    :title="t('model.managerTitle')"
    panel-class="model-panel model-manager-panel"
  >
    <template #header-trailing>
      <span class="model-count">{{ t('model.readyCount', { done: readyCount, total: modelsState.entries.length }) }}</span>
    </template>

    <p class="model-hint">{{ t('model.managerHint') }}</p>

    <div v-if="!modelsState.checked" class="model-empty">{{ t('model.empty') }}</div>
    <template v-else>
      <div class="model-manager__meta">
        <span class="model-manager__caption">{{ t('model.currentModels') }}</span>
        <span class="model-manager__dir">
          <em>{{ t('model.modelsDir') }}</em>
          <code :title="modelsState.modelsDir">{{ modelsState.modelsDir || '—' }}</code>
        </span>
      </div>

      <div id="modelManagerList" class="model-manager__list">
        <article v-for="entry in modelsState.entries" :key="entry.rel" class="model-card">
          <div class="model-card__head">
            <span class="model-role" :class="`model-role--${entry.role}`">{{ modelRoleText(entry.role) }}</span>
            <span class="model-card__name" :title="localizeRuntimeMessage(entry.name)">{{ localizeRuntimeMessage(entry.name) }}</span>
            <span class="model-status" :class="entry.state">{{ statusText(entry) }}</span>
          </div>
          <div class="model-card__meta">
            <span><em>{{ t('model.device') }}</em>{{ modelDeviceText(entry.device) }}</span>
            <span><em>{{ t('model.size') }}</em>{{ formatModelSize(entry.totalBytes) }}</span>
            <span class="model-card__file">
              <em>{{ t('model.file') }}</em>
              <code :title="entry.rel">{{ entry.rel }}</code>
            </span>
          </div>
          <div
            v-if="entry.missing && (entry.downloading || entry.doneBytes > 0)"
            class="model-progress"
            :aria-label="t('model.downloading', { percent: entry.percent.toFixed(1) })"
          >
            <div class="model-progress__fill" :style="{ width: `${entry.percent}%` }"></div>
          </div>
        </article>
      </div>
    </template>

    <template #actions>
      <button id="modelManagerClose" class="batch-btn" type="button" @click="close">{{ t('common.close') }}</button>
      <button id="modelManagerDir" class="batch-btn" type="button" @click="modelActions.openDir()">{{ t('model.openDir') }}</button>
      <button id="modelManagerRefresh" class="batch-btn" type="button" @click="modelActions.refresh()">{{ t('model.refresh') }}</button>
      <button class="batch-btn model-change-soon" type="button" disabled :title="t('model.changeSoon')">{{ t('model.changeSoon') }}</button>
    </template>
  </DialogShell>
</template>
