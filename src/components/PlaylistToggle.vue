<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { playlistState, togglePlaylistPanel } from '../composables/usePlaylist';

const { t } = useI18n();

// 有播放记录就显示箭头：与「当前是否在播放」无关，暂停/播完/关闭视频后依然可打开列表。
const count = computed(() => playlistState.items.length);
const visible = computed(() => count.value > 0 || playlistState.open);
const label = computed(() => t(playlistState.open ? 'player.playlistCollapse' : 'player.playlistExpand'));
</script>

<template>
  <button
    id="btnPlaylistToggle"
    class="playlist-toggle"
    v-show="visible"
    type="button"
    :title="label"
    :aria-label="label"
    :aria-expanded="String(playlistState.open)"
    aria-controls="playlistPanel"
    @click="togglePlaylistPanel()"
  >
    <span class="playlist-toggle-badge" :class="{ 'is-empty': !count }">{{ count > 99 ? '99+' : count }}</span>
    <svg class="playlist-toggle-chevron" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M15 5.5 8.5 12l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
  </button>
</template>
