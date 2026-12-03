<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { computed } from 'vue';
import { playerView, playerViewActions } from '../composables/usePlayerView';
import { localizeRuntimeMessage } from '../i18n/index';

const { t } = useI18n();
const syncLabel = computed(() => localizeRuntimeMessage(playerView.syncLabel));

function onSeekDown(event: PointerEvent) {
  playerViewActions.beginSeekDrag(event.pointerId);
  (event.target as HTMLElement).setPointerCapture?.(event.pointerId);
}
function onSeekInput(event: Event) {
  playerViewActions.previewSeek(Number((event.target as HTMLInputElement).value));
}
function onSeekChange(event: Event) {
  playerViewActions.seekToValue(Number((event.target as HTMLInputElement).value));
}
function onSeekUp(event: PointerEvent) {
  playerViewActions.endSeekDrag(true, event.pointerId);
}
function onVolumeInput(event: Event) {
  playerViewActions.setVolume(Number((event.target as HTMLInputElement).value));
}
</script>

<template>
  <footer class="controls">
    <input
      id="seekBar" type="range" class="seek-bar" min="0" max="1000"
      :value="playerView.seekValue" :disabled="playerView.seekDisabled"
      :style="{ '--fill': `${playerView.seekFill}%` }"
      :aria-label="t('player.seekAriaLabel')"
      @pointerdown="onSeekDown" @input="onSeekInput" @change="onSeekChange"
      @pointerup="onSeekUp" @pointercancel="playerViewActions.endSeekDrag(false)"
      @lostpointercapture="playerViewActions.endSeekDrag(false)"
    />
    <div class="controls-row">
      <div class="controls-left">
        <button
          id="btnPlay" class="ctrl-btn play-btn" type="button"
          :data-playing="String(playerView.playing)"
          :title="t('player.playPauseTitle')" :aria-label="t('player.playPauseAriaLabel')"
          @click="playerViewActions.togglePlay()"
        >
          <svg class="icon-play" viewBox="0 0 20 20" aria-hidden="true"><path d="M6.5 4.2 15.8 10l-9.3 5.8z" fill="currentColor" /></svg>
          <svg class="icon-pause" viewBox="0 0 20 20" aria-hidden="true"><rect x="5.5" y="4.2" width="3.2" height="11.6" rx="1" fill="currentColor" /><rect x="11.3" y="4.2" width="3.2" height="11.6" rx="1" fill="currentColor" /></svg>
        </button>
        <button id="btnBack" class="ctrl-btn" type="button" :title="t('player.backTitle')" :aria-label="t('player.backAriaLabel')" @click="playerViewActions.seekBy(-10)">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5.2 6.8A6 6 0 1 1 4.4 11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /><path d="M5.2 3.8v3.2h3.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /><text x="10" y="12.5" text-anchor="middle" font-size="5.8" font-weight="600" fill="currentColor">10</text></svg>
        </button>
        <button id="btnFwd" class="ctrl-btn" type="button" :title="t('player.forwardTitle')" :aria-label="t('player.forwardAriaLabel')" @click="playerViewActions.seekBy(10)">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M14.8 6.8A6 6 0 1 0 15.6 11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /><path d="M14.8 3.8v3.2h-3.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /><text x="10" y="12.5" text-anchor="middle" font-size="5.8" font-weight="600" fill="currentColor">10</text></svg>
        </button>
        <span id="timeLabel" class="time-label">{{ playerView.timeLabel }}</span>
      </div>
      <span class="spacer"></span>
      <div class="controls-right">
        <div class="sync-pill" role="group" :aria-label="t('player.syncAriaLabel')">
          <button id="btnSyncEarly" class="sync-btn" type="button" :title="t('player.syncEarlyTitle')" @click="playerViewActions.adjustDelay(-0.2)">{{ t('player.syncEarlyShort') }}</button>
          <span id="syncLabel" class="sync-label">{{ syncLabel }}</span>
          <button id="btnSyncLate" class="sync-btn" type="button" :title="t('player.syncLateTitle')" @click="playerViewActions.adjustDelay(0.2)">{{ t('player.syncLateShort') }}</button>
        </div>
        <div class="vol-group">
          <button
            id="btnMute" class="ctrl-btn mute-btn" type="button"
            :title="playerView.muted ? t('player.unmuteTitle') : t('player.muteTitle')"
            :aria-label="t('player.muteAriaLabel')" :aria-pressed="String(playerView.muted)"
            @click="playerViewActions.toggleMute()"
          >
            <svg class="icon-vol" viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 7.8h3.1l4-3.3v11l-4-3.3H3.5z" fill="currentColor" /><path d="M13.3 7.2a4 4 0 0 1 0 5.6M15.4 5.2a6.8 6.8 0 0 1 0 9.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
            <svg class="icon-muted" viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 7.8h3.1l4-3.3v11l-4-3.3H3.5z" fill="currentColor" /><path d="m13.2 7.5 4.2 5m0-5-4.2 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
          </button>
          <input
            id="volBar" type="range" class="vol-bar" min="0" max="100"
            :value="playerView.volume" :style="{ '--fill': `${playerView.volFill}%` }"
            :aria-label="t('player.volumeAriaLabel')" @input="onVolumeInput"
          />
        </div>
        <button
          id="btnFullscreen" class="ctrl-btn fs-btn" type="button"
          :title="t('player.fullscreenTitle')"
          :aria-label="playerView.fullscreen ? t('player.exitFullscreenAriaLabel') : t('player.fullscreenAriaLabel')"
          @click="playerViewActions.toggleFullscreen()"
        >
          <svg class="icon-fs-enter" viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 7.5v-4h4m9 4v-4h-4m-9 9v4h4m9-4v4h-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
          <svg class="icon-fs-exit" viewBox="0 0 20 20" aria-hidden="true"><path d="M7.5 3.5v4h-4m9-4v4h4m-9 9v-4h-4m9 4v-4h4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
      </div>
    </div>
  </footer>
</template>
