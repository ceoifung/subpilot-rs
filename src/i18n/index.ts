import { createI18n } from 'vue-i18n';
import zhCN from './locales/zh-CN.json' with { type: 'json' };
import enUS from './locales/en-US.json' with { type: 'json' };

export const SUPPORTED_LOCALES = ['zh-CN', 'en-US'] as const;
export type AppLocale = (typeof SUPPORTED_LOCALES)[number];
export type UiLocaleSetting = 'system' | AppLocale;

const messages = {
  'zh-CN': zhCN,
  'en-US': enUS,
};

export const i18n = createI18n({
  legacy: false,
  locale: 'zh-CN',
  fallbackLocale: 'zh-CN',
  messages,
  missingWarn: false,
  fallbackWarn: false,
});

/** 把设置值（system / zh-CN / en-US / 浏览器语言标签）归一到已支持的语言。 */
export function resolveUiLocale(value: string | null | undefined): AppLocale {
  if (value === 'zh-CN' || value === 'en-US') return value;
  if (value && value !== 'system') {
    const lower = value.toLowerCase();
    if (lower.startsWith('zh')) return 'zh-CN';
    if (lower.startsWith('en')) return 'en-US';
  }
  const browser = typeof navigator !== 'undefined' ? navigator.language : '';
  return browser.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US';
}

/** 非组件模块（播放会话、状态轮询等）使用的翻译入口。 */
export function t(key: string, params: Record<string, unknown> = {}): string {
  return String((i18n.global as any).t(key, params));
}

/** 切换实际显示语言并同步 <html lang>。界面文案全部由组件用 useI18n 渲染，无需再扫描 DOM。 */
export function setAppLocale(value: string | null | undefined): AppLocale {
  const locale = resolveUiLocale(value);
  (i18n.global as any).locale.value = locale;
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
  return locale;
}
