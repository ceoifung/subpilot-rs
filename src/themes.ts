// 播放器现代皮肤清单：8 套深/浅色皮肤，兼容旧版 "dark" / "light" 配置值。
// 选择器 UI 由 TopBar.vue 渲染，这里只保留数据与归一化。

export const DEFAULT_THEME_ID = 'dark';
export const THEME_STORAGE_KEY = 'subpilot-theme';

export interface Theme {
  id: string;
  nameKey: string;
  mode: 'dark' | 'light';
  bg: string;
  panel: string;
  accent: string;
  glow: string;
}

export const THEMES: Theme[] = [
  { id: 'dark',     nameKey: 'theme.dark', mode: 'dark',  bg: '#0d0f14', panel: '#161922', accent: '#6e9eff', glow: '#3b82f6' },
  { id: 'midnight', nameKey: 'theme.midnight', mode: 'dark',  bg: '#0b111c', panel: '#121c2d', accent: '#38bdf8', glow: '#0ea5e9' },
  { id: 'forest',   nameKey: 'theme.forest', mode: 'dark',  bg: '#0b1311', panel: '#121f1c', accent: '#34d399', glow: '#10b981' },
  { id: 'amber',    nameKey: 'theme.amber', mode: 'dark',  bg: '#13100e', panel: '#1e1915', accent: '#f59e0b', glow: '#d97706' },
  { id: 'violet',   nameKey: 'theme.violet', mode: 'dark',  bg: '#100d18', panel: '#1a1526', accent: '#a78bfa', glow: '#8b5cf6' },
  { id: 'light',    nameKey: 'theme.light', mode: 'light', bg: '#f6f7fb', panel: '#ffffff', accent: '#4f46e5', glow: '#6366f1' },
  { id: 'paper',    nameKey: 'theme.paper', mode: 'light', bg: '#f7f4ee', panel: '#fffdfa', accent: '#c26d2d', glow: '#d97706' },
  { id: 'sakura',   nameKey: 'theme.sakura', mode: 'light', bg: '#faf5f7', panel: '#ffffff', accent: '#e14b7b', glow: '#f43f5e' },
];

export const THEME_MAP: Record<string, Theme> = Object.fromEntries(THEMES.map(theme => [theme.id, theme]));

export function normalizeThemeId(themeId: unknown): string {
  return typeof themeId === 'string' && Object.prototype.hasOwnProperty.call(THEME_MAP, themeId)
    ? themeId
    : DEFAULT_THEME_ID;
}

export function getTheme(themeId: unknown): Theme {
  return THEME_MAP[normalizeThemeId(themeId)];
}
