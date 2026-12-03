<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import PlayerStage from './components/PlayerStage.vue';
import PlaybackControls from './components/PlaybackControls.vue';
import PlaylistPanel from './components/PlaylistPanel.vue';
import PlaylistToggle from './components/PlaylistToggle.vue';
import StatusBar from './components/StatusBar.vue';
import TopBar from './components/TopBar.vue';
import BatchPanel from './components/dialogs/BatchPanel.vue';
import InferenceSettings from './components/dialogs/InferenceSettings.vue';
import ModelDownloadPanel from './components/dialogs/ModelDownloadPanel.vue';
import ModelManagerPanel from './components/dialogs/ModelManagerPanel.vue';
import SubtitleSettings from './components/dialogs/SubtitleSettings.vue';
import SubtitleLanguagePrompt from './components/dialogs/SubtitleLanguagePrompt.vue';
import UpdateDialog from './components/dialogs/UpdateDialog.vue';
import { overlays, setOverlay } from './composables/useOverlays';
import { playlistState } from './composables/usePlaylist';
import { resolveSubtitleLanguageChoice } from './composables/useSubtitleLanguagePrompt';
import { mediaRefs } from './composables/usePlayerView';
import { bindMediaEvents } from './composables/usePlayerControls';
import { fullscreenChrome } from './composables/useFullscreenChrome';

const playbackShell = ref<HTMLElement | null>(null);

// 媒体节点由 PlayerStage 通过 mediaRefs 暴露；这里负责把事件接到播放会话上。
let unbindMedia: (() => void) | null = null;
onMounted(() => {
  const video = mediaRefs.video;
  if (!video) return;
  const controls = playbackShell.value?.querySelector<HTMLElement>('.controls') ?? null;
  unbindMedia = bindMediaEvents(video, playbackShell.value, controls);
});

onBeforeUnmount(() => {
  unbindMedia?.();
  unbindMedia = null;
});

function overlayStyle(id: keyof typeof overlays) {
  return { display: overlays[id] ? 'flex' : 'none' };
}
function onSubtitleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return;
  event.stopPropagation();
  setOverlay('subtitleSettingsOverlay', false);
  document.getElementById('btnSubtitle')?.focus();
}
function onInferenceKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') setOverlay('inferenceOverlay', false);
}
function onLanguagePromptKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.stopPropagation();
    resolveSubtitleLanguageChoice(null);
  }
}
function onModelManagerKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') setOverlay('modelManagerOverlay', false);
}
function onUpdateKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') setOverlay('updateOverlay', false);
}
</script>

<template>
  <div
    class="app-root"
    :class="{
      'player-fullscreen': fullscreenChrome.fullscreen,
      'fullscreen-controls-hidden': fullscreenChrome.hidden,
    }"
  >
    <TopBar />
    <div id="playbackShell" ref="playbackShell" class="playback-shell">
      <div class="stage-row" :class="{ 'playlist-open': playlistState.open }">
        <PlayerStage />
        <PlaylistToggle />
        <PlaylistPanel />
      </div>
      <PlaybackControls />
    </div>
    <StatusBar />

    <div
      id="subtitleSettingsOverlay" class="batch-overlay"
      :hidden="!overlays.subtitleSettingsOverlay" :style="overlayStyle('subtitleSettingsOverlay')"
      @keydown="onSubtitleKeydown"
    >
      <SubtitleSettings />
    </div>
    <div
      id="languagePromptOverlay" class="batch-overlay"
      :hidden="!overlays.languagePromptOverlay" :style="overlayStyle('languagePromptOverlay')"
      @keydown="onLanguagePromptKeydown"
    >
      <SubtitleLanguagePrompt />
    </div>
    <div
      id="inferenceOverlay" class="batch-overlay"
      :hidden="!overlays.inferenceOverlay" :style="overlayStyle('inferenceOverlay')"
      @keydown="onInferenceKeydown"
    >
      <InferenceSettings />
    </div>
    <div
      id="batchOverlay" class="batch-overlay"
      :hidden="!overlays.batchOverlay" :style="overlayStyle('batchOverlay')"
    >
      <BatchPanel />
    </div>
    <div
      id="modelOverlay" class="batch-overlay"
      :hidden="!overlays.modelOverlay" :style="overlayStyle('modelOverlay')"
    >
      <ModelDownloadPanel />
    </div>
    <div
      id="modelManagerOverlay" class="batch-overlay"
      :hidden="!overlays.modelManagerOverlay" :style="overlayStyle('modelManagerOverlay')"
      @keydown="onModelManagerKeydown"
    >
      <ModelManagerPanel />
    </div>
    <div
      id="updateOverlay" class="batch-overlay"
      :hidden="!overlays.updateOverlay" :style="overlayStyle('updateOverlay')"
      @keydown="onUpdateKeydown"
    >
      <UpdateDialog />
    </div>
  </div>
</template>
