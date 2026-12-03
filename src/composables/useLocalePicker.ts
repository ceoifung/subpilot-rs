import { computed, reactive } from 'vue';
import { settings, setUiLocale, currentLocale, type UiLocaleSetting } from './useSettings.ts';
import { t } from '../i18n/index.ts';

/** 顶栏界面语言选择器状态；选项文案由组件用 i18n 渲染。 */
export const localePicker = reactive({ open: false });

export const localeOptions: Array<{ value: UiLocaleSetting; labelKey: string }> = [
  { value: 'system', labelKey: 'topbar.localeSystem' },
  { value: 'zh-CN', labelKey: 'topbar.localeZh' },
  { value: 'en-US', labelKey: 'topbar.localeEn' },
];

/** 按钮上显示的当前语言：system 展开为实际生效语言，避免显示模糊的“跟随系统”。 */
export const activeLocaleLabel = computed(() => t(currentLocale() === 'zh-CN' ? 'topbar.localeShortZh' : 'topbar.localeShortEn'));

export function toggleLocalePicker(): void {
  localePicker.open = !localePicker.open;
}

export function closeLocalePicker(): void {
  localePicker.open = false;
}

export function selectLocale(value: UiLocaleSetting): void {
  setUiLocale(value);
  localePicker.open = false;
}

export function isCurrentLocale(value: UiLocaleSetting): boolean {
  return settings.ui_locale === value;
}
