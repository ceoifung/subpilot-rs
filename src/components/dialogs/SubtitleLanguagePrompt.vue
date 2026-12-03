<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  resolveSubtitleLanguageChoice,
  subtitleLanguagePrompt,
} from '../../composables/useSubtitleLanguagePrompt.ts';
import type { SubtitleLanguageChoice } from '../../composables/useSubtitleLanguagePrompt.ts';
import DialogShell from './DialogShell.vue';

const { t } = useI18n();

const sourceOptions = computed(() => [
  { value: '', label: t('subtitle.autoDetect') },
  { value: 'zh', label: t('subtitle.langZh') },
  { value: 'en', label: t('subtitle.langEn') },
  { value: 'ja', label: t('subtitle.langJa') },
  { value: 'ko', label: t('subtitle.langKo') },
  { value: 'fr', label: t('subtitle.langFr') },
  { value: 'de', label: t('subtitle.langDe') },
  { value: 'ru', label: t('subtitle.langRu') },
]);

const targetOptions = computed(() => [
  { value: '简体中文', label: t('subtitle.targetSimplified') },
  { value: '繁體中文', label: t('subtitle.targetTraditional') },
  { value: 'English', label: t('subtitle.targetEnglish') },
]);

function confirm() {
  const choice: SubtitleLanguageChoice = {
    source: subtitleLanguagePrompt.source,
    target: subtitleLanguagePrompt.target,
  };
  resolveSubtitleLanguageChoice(choice);
}
</script>

<template>
  <DialogShell
    labelled-by="languagePromptTitle"
    :title="t('subtitle.promptTitle')"
    panel-class="language-prompt"
  >
    <p class="batch-hint language-prompt-hint">{{ t('subtitle.promptHint') }}</p>
    <div class="language-prompt-fields">
      <label class="lang-row">
        <span>{{ t('subtitle.sourceLanguage') }}</span>
        <select v-model="subtitleLanguagePrompt.source" autofocus>
          <option v-for="option in sourceOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
        </select>
      </label>
      <label class="lang-row">
        <span>{{ t('subtitle.translateTo') }}</span>
        <select v-model="subtitleLanguagePrompt.target">
          <option v-for="option in targetOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
        </select>
      </label>
    </div>
    <template #actions>
      <button class="batch-btn" type="button" @click="resolveSubtitleLanguageChoice(null)">{{ t('subtitle.cancel') }}</button>
      <button class="batch-btn language-confirm" type="button" @click="confirm">{{ t('subtitle.startVideo') }}</button>
    </template>
  </DialogShell>
</template>
