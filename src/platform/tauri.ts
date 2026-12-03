/**
 * 平台桥接：前端唯一允许直接接触 Tauri 的位置。
 *
 * 之前的 main.js 在模块顶层静态 `import '@tauri-apps/api/*'`，浏览器预览与 Node 测试
 * 必须伪造整包模块才能执行；这里把 Tauri API 收敛成「按需加载 + 可替换单例」，
 * 普通浏览器里自然降级为空实现，而不是在 import 阶段崩溃。
 */

export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface OpenOptions {
  multiple?: boolean;
  filters?: FileFilter[];
}

export interface SaveOptions {
  title?: string;
  defaultPath?: string;
  filters?: FileFilter[];
}

/** main.js 里用到的 invoke 子集；会话编号等参数由调用方补充。 */
export type Invoke = (command: string, args?: Record<string, unknown>) => Promise<any>;

export interface TauriBridge {
  invoke: Invoke;
  open(options?: OpenOptions): Promise<string | string[] | null>;
  save(options?: SaveOptions): Promise<string | null>;
  /** 原生窗口文件拖放；返回取消监听的函数。 */
  onDragDrop(handler: (paths: string[]) => void): Promise<() => void>;
}

/** 桌面文件类型白名单，打开视频与批量添加共用。 */
export const MEDIA_EXTENSIONS = ['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'ts', 'm4v', 'mp3', 'wav', 'm4a', 'flac'];

function noopBridge(): TauriBridge {
  return {
    invoke: async () => undefined,
    open: async () => null,
    save: async () => null,
    onDragDrop: async () => () => {},
  };
}

let bridge: TauriBridge | null = null;
let loading: Promise<TauriBridge> | null = null;

/** 测试与浏览器托管环境注入替身；传 null 恢复真实桥接。 */
export function setTauriBridge(next: TauriBridge | null): void {
  bridge = next;
  loading = next ? Promise.resolve(next) : null;
}

async function loadBridge(): Promise<TauriBridge> {
  try {
    const [{ invoke }, dialog, webview] = await Promise.all([
      import('@tauri-apps/api/core'),
      import('@tauri-apps/plugin-dialog'),
      import('@tauri-apps/api/webview'),
    ]);
    return {
      invoke: invoke as Invoke,
      open: (options = {}) => dialog.open(options) as Promise<string | string[] | null>,
      save: (options = {}) => dialog.save(options) as Promise<string | null>,
      onDragDrop: async handler => {
        const unlisten = await webview.getCurrentWebview().onDragDropEvent(event => {
          if (event.payload.type !== 'drop') return;
          const paths = (event.payload as { paths?: string[] }).paths ?? [];
          if (paths[0]) handler(paths);
        });
        return unlisten;
      },
    };
  } catch {
    // 浏览器预览：没有 Tauri 运行时，界面照常渲染，操作静默无效果。
    return noopBridge();
  }
}

/** 取得桥接实例；首次调用时才加载 Tauri 包。 */
export function getBridge(): Promise<TauriBridge> {
  if (bridge) return Promise.resolve(bridge);
  if (!loading) loading = loadBridge().then(loaded => (bridge = loaded));
  return loading;
}

/** 便捷写法：多数模块只需要 invoke。 */
export const invoke: Invoke = (command, args) => getBridge().then(b => b.invoke(command, args));

export function openFile(options?: OpenOptions): Promise<string | string[] | null> {
  return getBridge().then(b => b.open(options));
}

export function saveFile(options?: SaveOptions): Promise<string | null> {
  return getBridge().then(b => b.save(options));
}

export function onDragDrop(handler: (paths: string[]) => void): Promise<() => void> {
  return getBridge().then(b => b.onDragDrop(handler));
}
