<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { playlistActions, playlistState } from '../composables/usePlaylist';

const { t } = useI18n();
</script>

<template>
  <aside id="playlistPanel" class="playlist-panel" :class="{ open: playlistState.open }">
    <div class="pl-head">
      <span>
        <span>{{ t('player.playlist') }}</span>
        <span id="plCount" class="pl-count">{{ playlistState.items.length ? `${playlistState.items.length}` : '' }}</span>
      </span>
      <span class="pl-actions">
        <button id="plClear" class="pl-link" type="button" :title="t('player.playlistClearTitle')" @click="playlistActions.clear()">{{ t('player.playlistClear') }}</button>
        <button id="plHide" class="pl-link" type="button" :title="t('player.playlistHideTitle')" @click="playlistActions.hide()">✕</button>
      </span>
    </div>
    <div id="plList" class="pl-list">
      <template v-if="!playlistState.items.length">
        <div class="pl-empty">{{ t('player.playlistEmpty') }}</div>
      </template>
      <template v-else>
        <div
          v-for="item in playlistState.items"
          :key="item.path"
          class="pl-item" :class="{ active: playlistState.activePath === item.path }"
          @click="playlistActions.play(item.path)"
        >
          <span class="name" :title="item.path">{{ item.name }}</span>
          <span class="del" :title="t('player.playlistRemoveTitle')" @click.stop="playlistActions.remove(item.path)">✕</span>
        </div>
      </template>
    </div>
  </aside>
</template>
