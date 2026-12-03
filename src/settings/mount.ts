import { createApp, nextTick } from 'vue';
import { i18n } from '../i18n/index.ts';
import App from '../App.vue';

const MOUNT_SELECTOR = '#app';

/**
 * Vue 挂载整个界面。浮层内部 DOM、播放器主体、控制栏、播放列表、状态栏与面板
 * 均由组件拥有；main.js 只通过共享 store 读写状态。
 */
export function mountVue(): Promise<void> {
  const app = createApp(App);
  app.use(i18n);
  app.mount(MOUNT_SELECTOR);
  return nextTick();
}

/**
 * 启动失败兜底：挂载点仍为空时把原因写进去，避免用户只看到空白窗口。
 * 这是全项目唯一一处「组件外写 DOM」——它只在 Vue 挂载失败、没有任何组件实例时执行，
 * 此时无法用响应式状态或组件渲染，写文本是唯一可行的告知方式。
 */
export function reportBootFailure(error: unknown): void {
  const host = document.querySelector(MOUNT_SELECTOR);
  if (!host || host.childElementCount) return;
  host.textContent = String(i18n.global.t('status.startupFailed', {
    error: error instanceof Error ? error.message : String(error),
  }));
}
