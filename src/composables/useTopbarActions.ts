export interface TopbarActions {
  openVideoFile(): void;
  openSubtitlePanel(): void;
  playUrl(url: string): void;
  togglePlaylist(): void;
  exportSubtitle(): void;
  openBatchPanel(): void;
  openInferencePanel(): void;
  openUpdatePanel(): void;
}

/** Vue 顶栏只发意图，具体实现由 main.js 注册，避免循环依赖。 */
export const topbarActions: TopbarActions = {
  openVideoFile() {},
  openSubtitlePanel() {},
  playUrl() {},
  togglePlaylist() {},
  exportSubtitle() {},
  openBatchPanel() {},
  openInferencePanel() {},
  openUpdatePanel() {},
};

export function registerTopbarActions(actions: Partial<TopbarActions>): void {
  Object.assign(topbarActions, actions);
}
