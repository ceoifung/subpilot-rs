import { reactive } from 'vue';

export type OverlayId = 'subtitleSettingsOverlay' | 'languagePromptOverlay' | 'inferenceOverlay' | 'batchOverlay' | 'modelOverlay' | 'modelManagerOverlay' | 'updateOverlay';

/** Vue 与 main.ts 共用的浮层状态；DOM 同步由 Vue 模板绑定负责。 */
export const overlays = reactive<Record<OverlayId, boolean>>({
  subtitleSettingsOverlay: false,
  languagePromptOverlay: false,
  inferenceOverlay: false,
  batchOverlay: false,
  modelOverlay: false,
  modelManagerOverlay: false,
  updateOverlay: false,
});

export function setOverlay(target: OverlayId | string | HTMLElement | null, open: boolean): void {
  if (!target) return;
  const id = typeof target === 'string' ? target : target.id;
  if (id in overlays) overlays[id as OverlayId] = open;
}

export function isOverlayOpen(id: OverlayId): boolean {
  return overlays[id];
}
