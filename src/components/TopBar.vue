<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { updaterState } from '../composables/useUpdater.ts';
import { topbarState } from '../composables/useTopbar';
import { topbarActions } from '../composables/useTopbarActions';
import { modelActions } from '../composables/useModels';
import { applyTheme, closeThemePicker, themeGroups, themeState, toggleThemePicker } from '../composables/useTheme';
import {
  activeLocaleLabel, closeLocalePicker, isCurrentLocale, localeOptions, localePicker,
  selectLocale, toggleLocalePicker,
} from '../composables/useLocalePicker';
import {
  closeWindow, minimizeWindow, startWindowDragging, toggleMaximizeWindow, windowState,
} from '../composables/useWindowChrome';

const { t } = useI18n();
const toolsMenu = ref<HTMLDetailsElement | null>(null);

/** 后台检查发现新版本后，在“检查更新”项上显示小圆点提示（不弹窗打扰）。 */
const updateAvailable = computed(() => updaterState.value.phase === 'available');

function closeToolsMenu() {
  if (toolsMenu.value) toolsMenu.value.open = false;
}

function runTool(action: () => void) {
  action();
  closeToolsMenu();
}

function onUrlKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter') return;
  const input = event.target as HTMLInputElement;
  topbarActions.playUrl(input.value.trim());
  input.blur();
}

function onDocumentClick(event: MouseEvent) {
  const target = event.target as Element | null;
  if (!target?.closest?.('.tools-menu')) closeToolsMenu();
  if (themeState.open && !target?.closest?.('#themePicker')) closeThemePicker();
  if (localePicker.open && !target?.closest?.('#localePicker')) closeLocalePicker();
}

function onDocumentKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return;
  if (themeState.open) closeThemePicker();
  if (localePicker.open) closeLocalePicker();
  closeToolsMenu();
}

function openLocale() {
  closeToolsMenu();
  closeThemePicker();
  toggleLocalePicker();
}
function openTheme() {
  closeToolsMenu();
  closeLocalePicker();
  toggleThemePicker();
}

function onTitlebarMouseDown(event: MouseEvent) {
  if (event.button !== 0 || !(event.target instanceof Element)) return;
  if (event.target.closest('button, input, select, textarea, a, summary, [role="button"], [role="menuitem"], [role="menuitemradio"]')) return;
  void startWindowDragging().catch(error => console.error('Failed to drag window', error));
}

onMounted(() => {
  document.addEventListener('click', onDocumentClick);
  document.addEventListener('keydown', onDocumentKeydown);
});
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick);
  document.removeEventListener('keydown', onDocumentKeydown);
});
</script>

<template>
  <header class="topbar" @mousedown.left="onTitlebarMouseDown">
    <div class="logo">
      <span class="brand-mark" aria-hidden="true"><i></i><i></i></span>SubPilot
    </div>
    <span id="mediaTitle" class="media-title" :title="topbarState.mediaPath">{{ topbarState.mediaTitle || t('app.mediaTitle') }}</span>
    <input id="urlInput" class="url-input" type="text" :placeholder="t('topbar.urlPlaceholder')" :aria-label="t('topbar.urlAriaLabel')" autocomplete="off" spellcheck="false" @keydown="onUrlKeydown" />

    <button id="btnOpen" :title="t('topbar.openFileTitle')" @click="topbarActions.openVideoFile()">{{ t('topbar.openFile') }}</button>
    <button id="btnSubtitle" :title="t('topbar.subtitleTitle')" @click="topbarActions.openSubtitlePanel()">{{ t('topbar.subtitle') }}</button>

    <div id="localePicker" class="locale-picker">
      <button id="btnLocale" class="locale-toggle" type="button" :title="t('topbar.languageTitle')" :aria-label="t('topbar.localeMenuAriaLabel')" aria-haspopup="menu" :aria-expanded="String(localePicker.open)" @click="openLocale">
        <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.3" /><path d="M1.8 8h12.4M8 1.8c1.9 1.7 2.9 3.8 2.9 6.2S9.9 12.5 8 14.2C6.1 12.5 5.1 10.4 5.1 8S6.1 3.5 8 1.8z" fill="none" stroke="currentColor" stroke-width="1.1" /></svg>
        <span>{{ activeLocaleLabel }}</span>
      </button>
      <div class="locale-popover" role="menu" :aria-label="t('topbar.localeMenuAriaLabel')" :hidden="!localePicker.open">
        <button
          v-for="option in localeOptions" :key="option.value"
          type="button" class="locale-option" role="menuitemradio"
          :aria-checked="String(isCurrentLocale(option.value))"
          @click="selectLocale(option.value)"
        >
          <span>{{ t(option.labelKey) }}</span>
          <span class="locale-check" aria-hidden="true">✓</span>
        </button>
      </div>
    </div>

    <div id="themePicker" class="theme-picker">
      <button id="btnTheme" class="theme-toggle" type="button" :title="t('topbar.skinTitle')" :aria-label="t('topbar.skinAriaLabel')" aria-haspopup="menu" :aria-expanded="String(themeState.open)" @click="openTheme">
        <span class="theme-dot" aria-hidden="true"></span><span>{{ t('topbar.skin') }}</span>
      </button>
      <div id="themePopover" class="theme-popover" role="menu" :aria-label="t('topbar.themeMenuAriaLabel')" :hidden="!themeState.open">
        <div v-for="group in themeGroups" :key="group.titleKey" class="theme-group">
          <div class="theme-group-title">{{ t(group.titleKey) }}</div>
          <div class="theme-grid">
            <button
              v-for="theme in group.items"
              :key="theme.id"
              type="button"
              class="theme-card"
              :data-theme-id="theme.id"
              role="menuitemradio"
              :aria-checked="String(themeState.id === theme.id)"
              @click="applyTheme(theme.id)"
            >
              <span class="theme-orb" aria-hidden="true" :style="{ background: `linear-gradient(135deg, ${theme.bg} 0%, ${theme.panel} 52%, ${theme.accent} 100%)` }">
                <span class="theme-check" aria-hidden="true">✓</span>
              </span>
              <span class="theme-card-name">{{ t(theme.nameKey) }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <details ref="toolsMenu" class="tools-menu">
      <summary :aria-label="t('topbar.moreAriaLabel')">{{ t('topbar.more') }}</summary>
      <div class="tools-popover">
        <button id="btnExport" @click="runTool(topbarActions.exportSubtitle)">{{ t('topbar.exportSubtitle') }}</button>
        <button id="btnBatch" @click="runTool(topbarActions.openBatchPanel)">{{ t('topbar.batchExport') }}</button>
        <button id="btnInference" @click="runTool(topbarActions.openInferencePanel)">{{ t('topbar.inference') }}</button>
        <button id="btnModelManager" @click="runTool(() => { void modelActions.openManager(); })">{{ t('topbar.modelManager') }}</button>
        <button id="btnCheckUpdate" @click="runTool(topbarActions.openUpdatePanel)">
          {{ t('topbar.checkUpdate') }}
          <span v-if="updateAvailable" class="update-dot" aria-hidden="true"></span>
        </button>
      </div>
    </details>

    <div id="windowControls" class="window-controls" role="group" :aria-label="t('topbar.windowControlsAriaLabel')">
      <button id="windowMinimize" class="window-button" :title="t('topbar.minimize')" :aria-label="t('topbar.minimize')" @click="minimizeWindow()">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5h10" /></svg>
      </button>
      <button id="windowMaximize" class="window-button" :title="windowState.maximized ? t('topbar.restore') : t('topbar.maximize')" :aria-label="windowState.maximized ? t('topbar.restore') : t('topbar.maximize')" @click="toggleMaximizeWindow()">
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path class="maximize-glyph" d="M3.5 3.5h9v9h-9z" />
          <path class="restore-glyph" d="M5.5 5.5v-3h8v8h-3m-8-5h8v8h-8z" />
        </svg>
      </button>
      <button id="windowClose" class="window-button window-close" :title="t('topbar.closeWindow')" :aria-label="t('topbar.closeWindow')" @click="closeWindow()">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 3.5 9 9m0-9-9 9" /></svg>
      </button>
    </div>
  </header>
</template>
