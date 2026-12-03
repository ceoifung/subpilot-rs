import { reactive, ref } from 'vue';
import { resolveUiLocale, setAppLocale, type AppLocale } from '../i18n/index.ts';
import { invoke } from '../platform/tauri.ts';

export type UiLocaleSetting = 'system' | AppLocale;
export type InferenceMode = 'hybrid' | 'auto' | 'cpu' | 'gpu';

export interface AppSettings {
  ask_language: boolean;
  source_lang: string;
  target_lang: string;
  subtitle_font_size: number;
  subtitle_orig_color: string;
  subtitle_zh_color: string;
  subtitle_bg_opacity: number;
  inference_mode: InferenceMode;
  theme: string;
  ui_locale: UiLocaleSetting;
  /** 双语显示仅属于前端偏好，暂不写入后端 settings.json。 */
  bilingual: boolean;
}

export interface InferenceStatus {
  active_mode: InferenceMode;
  whisper: string;
  translate: string;
  plan?: { reason?: string } | null;
  notes?: string[];
}

type InvokeFn = (command: string, args?: Record<string, unknown>) => Promise<any>;

function defaults(): AppSettings {
  return {
    ask_language: false,
    source_lang: '',
    target_lang: '简体中文',
    subtitle_font_size: 24,
    subtitle_orig_color: '#ffffff',
    subtitle_zh_color: '#ffe4a0',
    subtitle_bg_opacity: 0.68,
    inference_mode: 'hybrid',
    theme: 'dark',
    ui_locale: 'system',
    bilingual: true,
  };
}

function normalize(raw: Partial<AppSettings> | null | undefined): AppSettings {
  const base = defaults();
  if (!raw) return base;
  const ui = raw.ui_locale === 'system' || raw.ui_locale === 'zh-CN' || raw.ui_locale === 'en-US'
    ? raw.ui_locale
    : base.ui_locale;
  const mode = ['hybrid', 'auto', 'cpu', 'gpu'].includes(String(raw.inference_mode))
    ? raw.inference_mode as InferenceMode
    : base.inference_mode;
  const boundedNumber = (value: unknown, min: number, max: number, fallback: number) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
  };
  const validColor = (value: unknown, fallback: string) =>
    typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value : fallback;
  return {
    ...base,
    ...raw,
    ask_language: typeof raw.ask_language === 'boolean' ? raw.ask_language : base.ask_language,
    subtitle_font_size: Math.round(boundedNumber(raw.subtitle_font_size, 16, 40, base.subtitle_font_size)),
    subtitle_orig_color: validColor(raw.subtitle_orig_color, base.subtitle_orig_color),
    subtitle_zh_color: validColor(raw.subtitle_zh_color, base.subtitle_zh_color),
    subtitle_bg_opacity: boundedNumber(raw.subtitle_bg_opacity, 0, 0.9, base.subtitle_bg_opacity),
    ui_locale: ui,
    inference_mode: mode,
  };
}

// 测试与浏览器托管环境可注入 IPC 桩；桌面端首次调用时才动态加载 Tauri API。
let invokeFn: InvokeFn | null = null;
export function configureSettingsApi(options: { invoke?: InvokeFn } = {}): void {
  invokeFn = options.invoke ?? null;
}

async function call<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  const fn = invokeFn ?? invoke;
  return fn(command, args) as Promise<T>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const settings = reactive<AppSettings>(defaults());
export const inferenceStatus = ref<InferenceStatus | null>(null);
export const inferenceError = ref('');
export const saveError = ref('');
export const pendingSaves = ref(0);

let savedInferenceMode: InferenceMode = 'hybrid';
let saveQueue: Promise<void> = Promise.resolve();
let saveRevision = 0;

function applyLocale(): AppLocale {
  return setAppLocale(settings.ui_locale);
}

export async function loadSettings(): Promise<void> {
  try {
    const raw = await call<Partial<AppSettings>>('get_settings');
    Object.assign(settings, normalize(raw));
  } catch {
    Object.assign(settings, defaults());
  }
  savedInferenceMode = settings.inference_mode;
  applyLocale();
  await refreshInferenceStatus();
}

export function saveSettings(): Promise<void> {
  const { bilingual: _frontendOnly, ...persisted } = settings;
  const snapshot: Record<string, unknown> = { ...persisted };
  const revision = ++saveRevision;
  saveQueue = saveQueue
    .catch(() => {})
    .then(async () => {
      await call('set_settings', { settings: snapshot });
      savedInferenceMode = snapshot.inference_mode as InferenceMode;
      saveError.value = '';
      if (revision === saveRevision) await refreshInferenceStatus();
    })
    .catch(error => {
      if (revision === saveRevision) {
        settings.inference_mode = savedInferenceMode;
        saveError.value = errorMessage(error);
      }
      throw error;
    });
  saveQueue.catch(() => {});
  return saveQueue;
}

export async function refreshInferenceStatus(): Promise<void> {
  try {
    inferenceStatus.value = await call<InferenceStatus>('get_inference_status');
    inferenceError.value = '';
  } catch (error) {
    inferenceStatus.value = null;
    inferenceError.value = errorMessage(error);
  }
}

export async function setInferenceMode(mode: InferenceMode): Promise<void> {
  settings.inference_mode = mode;
  pendingSaves.value += 1;
  try {
    await saveSettings();
  } catch {
    // saveSettings 已记录错误并回滚；组件只负责展示 pendingSaves / saveError。
  } finally {
    pendingSaves.value -= 1;
  }
}

export function setSourceLang(value: string): void {
  settings.source_lang = value;
  saveSettings().catch(() => {});
}

export function setAskLanguage(value: boolean): void {
  settings.ask_language = value;
  saveSettings().catch(() => {});
}

export function setTargetLang(value: string): void {
  settings.target_lang = value;
  saveSettings().catch(() => {});
}

export function setBilingual(value: boolean): void {
  settings.bilingual = value;
}

export function setUiLocale(value: UiLocaleSetting): void {
  settings.ui_locale = value;
  applyLocale();
  saveSettings().catch(() => {});
}

export function setTheme(value: string): void {
  settings.theme = value;
  saveSettings().catch(() => {});
}

export function currentLocale(): AppLocale {
  return resolveUiLocale(settings.ui_locale);
}

/** Node 测试用：把单例恢复到初始状态，避免用例之间互相污染。 */
export function resetSettingsForTest(): void {
  Object.assign(settings, defaults());
  inferenceStatus.value = null;
  inferenceError.value = '';
  saveError.value = '';
  pendingSaves.value = 0;
  savedInferenceMode = 'hybrid';
  saveQueue = Promise.resolve();
  saveRevision = 0;
  invokeFn = null;
}
