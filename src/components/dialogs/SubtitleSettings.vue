<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { setOverlay } from '../../composables/useOverlays.ts';
import DialogShell from './DialogShell.vue';
import {
  settings,
  saveError,
  saveSettings,
  setAskLanguage,
  setBilingual,
} from '../../composables/useSettings';

const { t } = useI18n();

function onAskLanguageChange(event: Event) {
  setAskLanguage((event.target as HTMLInputElement).checked);
}

function onBilingualChange(event: Event) {
  setBilingual((event.target as HTMLInputElement).checked);
}

function updateNumber(key: 'subtitle_font_size' | 'subtitle_bg_opacity', event: Event) {
  settings[key] = Number((event.target as HTMLInputElement).value);
}

function updateColor(key: 'subtitle_orig_color' | 'subtitle_zh_color', event: Event) {
  settings[key] = (event.target as HTMLInputElement).value;
}

function persistAppearance() {
  saveSettings().catch(() => {});
}

function close() {
  setOverlay('subtitleSettingsOverlay', false);
}
</script>

<template>
  <DialogShell
    labelled-by="subtitleSettingsTitle"
    :title="t('subtitle.title')"
    panel-class="subtitle-settings"
  >
    <div class="subtitle-preview-wrap">
      <span class="subtitle-preview-label">{{ t('subtitle.preview') }}</span>
      <div
        class="subtitle-preview"
        :style="{
          '--subtitle-font-size': `${settings.subtitle_font_size}px`,
          '--subtitle-orig-color': settings.subtitle_orig_color,
          '--subtitle-zh-color': settings.subtitle_zh_color,
          '--subtitle-bg-opacity': settings.subtitle_bg_opacity,
        }"
      >
        <p class="preview-orig">{{ t('subtitle.previewOriginal') }}</p>
        <p class="preview-zh">{{ t('subtitle.previewTranslation') }}</p>
      </div>
    </div>
    <div class="subtitle-style-fields">
      <label class="subtitle-style-field">
        <span>{{ t('subtitle.fontSize') }} · {{ settings.subtitle_font_size }}px</span>
        <input
          type="range" min="16" max="40" step="1" :value="settings.subtitle_font_size"
          @input="updateNumber('subtitle_font_size', $event)" @change="persistAppearance"
        />
      </label>
      <label class="subtitle-style-field">
        <span>{{ t('subtitle.backgroundOpacity') }} · {{ Math.round(settings.subtitle_bg_opacity * 100) }}%</span>
        <input
          type="range" min="0" max="0.9" step="0.05" :value="settings.subtitle_bg_opacity"
          @input="updateNumber('subtitle_bg_opacity', $event)" @change="persistAppearance"
        />
      </label>
      <label class="subtitle-style-field">
        <span>{{ t('subtitle.originalColor') }}</span>
        <input
          type="color" :value="settings.subtitle_orig_color"
          @input="updateColor('subtitle_orig_color', $event)" @change="persistAppearance"
        />
      </label>
      <label class="subtitle-style-field">
        <span>{{ t('subtitle.translationColor') }}</span>
        <input
          type="color" :value="settings.subtitle_zh_color"
          @input="updateColor('subtitle_zh_color', $event)" @change="persistAppearance"
        />
      </label>
    </div>
    <section class="translation-bar" :aria-label="t('subtitle.displayOptions')">
      <label class="chk">
        <input id="bilingual" type="checkbox" :checked="settings.bilingual" @change="onBilingualChange" />
        {{ t('subtitle.showOriginalAndTranslation') }}
      </label>
    </section>
    <label class="chk subtitle-ask-row">
      <input id="askLanguage" type="checkbox" :checked="settings.ask_language" @change="onAskLanguageChange" />
      {{ t('subtitle.askOnLoad') }}
    </label>
    <p v-if="saveError" class="batch-hint subtitle-save-error" role="alert">{{ t('subtitle.saveFailed', { error: saveError }) }}</p>
    <template #actions>
      <button id="subtitleSettingsClose" class="batch-btn" type="button" @click="close">{{ t('common.done') }}</button>
    </template>
  </DialogShell>
</template>
