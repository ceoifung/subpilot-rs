import { reactive } from 'vue';

/** 顶栏标题由播放器写入，Vue 只负责展示，避免语言切换时把文件名冲掉。 */
export const topbarState = reactive({
  mediaTitle: '',
  mediaPath: '',
});

export function setMediaTitle(title: string, path: string): void {
  topbarState.mediaTitle = title || '正在播放';
  topbarState.mediaPath = path;
}
