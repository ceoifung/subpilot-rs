/**
 * 原生窗口句柄：与 tauri.ts 一样，属于 platform 层，是前端接触 Tauri window API 的唯一位置。
 * 浏览器预览没有 Tauri 运行时，`getNativeWindow()` 返回 null，调用方全部降级为空操作。
 */

export interface NativeWindowHandle {
  isMaximized(): Promise<boolean>;
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  startDragging(): Promise<void>;
}

let cached: NativeWindowHandle | null = null;
let loading: Promise<NativeWindowHandle | null> | null = null;

async function load(): Promise<NativeWindowHandle | null> {
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    return getCurrentWindow() as unknown as NativeWindowHandle;
  } catch {
    return null;
  }
}

/** 取得窗口句柄；首次调用时才加载 Tauri window 包。 */
export function getNativeWindow(): Promise<NativeWindowHandle | null> {
  if (cached) return Promise.resolve(cached);
  if (!loading) loading = load().then(handle => (cached = handle));
  return loading;
}

/** 同步读取已解析的句柄；尚未就绪时返回 null。 */
export function cachedNativeWindow(): NativeWindowHandle | null {
  return cached;
}

/** 测试注入替身；传 null 恢复真实加载。 */
export function setNativeWindowForTest(handle: NativeWindowHandle | null): void {
  cached = handle;
  loading = handle ? Promise.resolve(handle) : null;
}
