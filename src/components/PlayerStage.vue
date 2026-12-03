<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { playerView, playerViewActions, mediaRefs } from '../composables/usePlayerView';
import { settings } from '../composables/useSettings';
import { localizeRuntimeMessage } from '../i18n/index';

const { t } = useI18n();
const videoEl = ref<HTMLVideoElement | null>(null);
const canvasEl = ref<HTMLCanvasElement | null>(null);

// 媒体节点由组件拥有；播放会话只通过 mediaRefs 使用，不再按 id 查询 DOM。
onMounted(() => {
  mediaRefs.video = videoEl.value;
  mediaRefs.seekFrame = canvasEl.value;
});

const subtitleStyle = computed(() => ({
  '--subtitle-font-size': `${settings.subtitle_font_size}px`,
  '--sub-orig': settings.subtitle_orig_color,
  '--sub-zh': settings.subtitle_zh_color,
  '--subtitle-bg-opacity': String(settings.subtitle_bg_opacity),
}));
</script>

<template>
  <main id="videoArea" class="video-area" :class="{ 'has-video': playerView.hasVideo }">
    <video
      id="video"
      ref="videoEl"
      class="video-player"
      playsinline
      @click="playerViewActions.videoClick()"
      @dblclick="playerViewActions.videoDblClick()"
    ></video>
    <canvas id="seekFrame" ref="canvasEl" class="seek-frame" :class="{ show: playerView.seekFrozen }"></canvas>
    <div id="subtitleOverlay" class="subtitle-overlay" :style="subtitleStyle">
      <div v-if="playerView.origVisible || playerView.zhVisible" class="subtitle-card">
        <div id="subOrig" v-show="playerView.origVisible" class="sub-orig">{{ playerView.origText }}</div>
        <div id="subZh" v-show="playerView.zhVisible" class="sub-zh">{{ localizeRuntimeMessage(playerView.zhText) }}</div>
      </div>
    </div>
    <div id="videoLoading" class="video-loading" :class="{ show: playerView.loading }">
      <div class="spinner"></div>
      <span id="loadingText">{{ localizeRuntimeMessage(playerView.loadingText) }}</span>
    </div>
    <div id="dropHint" class="drop-hint">
      <div class="splash">
        <h1 class="player-motto">{{ t('player.motto') }}</h1>
        <button id="splashOpen" class="splash-open" type="button" @click="playerViewActions.openVideo()">
          {{ t('player.openVideo') }}
        </button>
        <p class="splash-action">{{ t('player.dropHint') }}</p>
      </div>
    </div>
  </main>
</template>
