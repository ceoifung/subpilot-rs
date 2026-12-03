import { reactive } from 'vue';
import { getNativeWindow, cachedNativeWindow, type NativeWindowHandle } from '../platform/window.ts';

export const windowState = reactive({ available: false, maximized: false });

/** 已解析的窗口句柄；未就绪时按需等待一次加载。 */
async function handle(): Promise<NativeWindowHandle | null> {
  return cachedNativeWindow() ?? getNativeWindow();
}

/** 在 Tauri 环境中绑定原生窗口；普通浏览器预览时安全降级为空操作。 */
export function attachNativeWindow(): void {
  installFocusTracking();
  getNativeWindow()
    .then(nativeWindow => {
      windowState.available = Boolean(nativeWindow);
      if (nativeWindow) void refreshWindowState();
    })
    .catch(() => { windowState.available = false; });
}

/**
 * 键盘焦点可见性：Tab 键盘操作时才给输入框加焦点环，鼠标点击取消。
 * 之前这段逻辑挂在 main.js 的 DOM 查找上，现在随窗口一起初始化。
 */
let focusTracking = false;
function installFocusTracking(): void {
  if (focusTracking || typeof document === 'undefined') return;
  focusTracking = true;
  const root = document.documentElement;
  document.addEventListener('keydown', event => {
    if ((event as KeyboardEvent).key === 'Tab') root.dataset.keyboardFocus = 'true';
  }, true);
  document.addEventListener('pointerdown', () => { root.dataset.keyboardFocus = 'false'; }, true);
}

export async function refreshWindowState(): Promise<void> {
  const nativeWindow = cachedNativeWindow();
  if (!nativeWindow) return;
  try {
    windowState.maximized = await nativeWindow.isMaximized();
  } catch { /* 窗口关闭或尚未就绪时忽略 */ }
}

export async function minimizeWindow(): Promise<void> {
  const nativeWindow = await handle();
  if (nativeWindow) await nativeWindow.minimize();
}

export async function startWindowDragging(): Promise<void> {
  const nativeWindow = await handle();
  if (nativeWindow) await nativeWindow.startDragging();
}

export async function toggleMaximizeWindow(): Promise<void> {
  const nativeWindow = await handle();
  if (!nativeWindow) return;
  await nativeWindow.toggleMaximize();
  await refreshWindowState();
}

export async function closeWindow(): Promise<void> {
  const nativeWindow = await handle();
  if (nativeWindow) await nativeWindow.close();
}
