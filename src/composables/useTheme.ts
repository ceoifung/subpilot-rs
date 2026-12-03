import { computed, reactive } from 'vue';
import { THEMES, normalizeThemeId } from '../themes.ts';
import { settings, setTheme as persistTheme } from './useSettings.ts';

export const themeState = reactive({ id: 'dark', open: false });

export const themeGroups = computed(() => [
  { title: '深色外观', items: THEMES.filter(theme => theme.mode === 'dark') },
  { title: '浅色外观', items: THEMES.filter(theme => theme.mode === 'light') },
]);

export function applyTheme(themeId: string, persist = true): string {
  const id = normalizeThemeId(themeId);
  themeState.id = id;
  themeState.open = false;
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = id;
  if (persist) persistTheme(id);
  else settings.theme = id;
  return id;
}

export function toggleThemePicker(): void {
  themeState.open = !themeState.open;
}

export function closeThemePicker(): void {
  themeState.open = false;
}
