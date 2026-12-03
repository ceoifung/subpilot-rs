/**
 * 顶栏意图：打开文件、打开字幕设置、URL 播放、播放列表、导出 SRT、批量、推理设置。
 */
import { invoke, openFile, saveFile, MEDIA_EXTENSIONS } from '../platform/tauri.ts';
import { topbarActions } from './useTopbarActions.ts';
import { setOverlay } from './useOverlays.ts';
import { loadVideo } from './usePlayerSession.ts';
import { loadPlaylist, installPlaylistActions } from './usePlaylistSession.ts';
import { togglePlaylistPanel } from './usePlaylist.ts';
import { prepareBatchPanel } from './useBatchSession.ts';
import { playerInvoke } from './usePlayerSession.ts';
import { setStatusText } from './useStatus.ts';
import { refreshInferenceStatus } from './useSettings.ts';
import { mediaRefs } from './usePlayerView.ts';
import { checkForUpdate } from './useUpdater.ts';
import { t } from '../i18n/index.ts';

export function installTopbarActions(): void {
  Object.assign(topbarActions, {
    openVideoFile: async () => {
      const file = await openFile({
        filters: [{ name: t('topbar.videoAudioFilter'), extensions: MEDIA_EXTENSIONS }],
      });
      if (typeof file === 'string' && file) loadVideo(file);
    },
    openSubtitlePanel: () => { setOverlay('subtitleSettingsOverlay', true); },
    playUrl: (url: string) => {
      if (!/^https?:\/\//i.test(url)) {
        setStatusText('⚠ 地址需要以 http:// 或 https:// 开头');
        return;
      }
      loadVideo(url);
    },
    togglePlaylist: () => {
      togglePlaylistPanel();
      void loadPlaylist();
    },
    exportSubtitle: async () => {
      try {
        const content = await playerInvoke('get_srt_content') as string;
        const raw = (mediaRefs.video?.dataset.path || '字幕').split(/[\\/?#]/).pop() || '字幕';
        const stem = raw.replace(/\.[^.]+$/, '') || '字幕';
        const path = await saveFile({
          title: t('topbar.saveSubtitleDialogTitle'),
          defaultPath: `${stem}.srt`,
          filters: [{ name: t('topbar.srtFilter'), extensions: ['srt'] }],
        });
        if (!path) return;
        await invoke('write_text_file', { path, content });
        setStatusText(`✓ 字幕已保存: ${path}`);
      } catch (e) {
        setStatusText(`⚠ ${e}`);
      }
    },
    openBatchPanel: () => { prepareBatchPanel(); },
    openInferencePanel: async () => {
      await refreshInferenceStatus();
      setOverlay('inferenceOverlay', true);
    },
    openUpdatePanel: () => {
      setOverlay('updateOverlay', true);
      // 每次打开菜单都主动检查一次；弹窗会显示检查状态，检查完成前保持占位。
      void checkForUpdate(true);
    },
  });

  installPlaylistActions(path => { void loadVideo(path); });
}
