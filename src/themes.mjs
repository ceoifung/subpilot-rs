// 播放器现代皮肤清单与选择器：8 套深/浅色皮肤，兼容旧版 "dark" / "light" 配置值。
export const DEFAULT_THEME_ID = 'dark';
export const THEME_STORAGE_KEY = 'subpilot-theme';

export const THEMES = [
  { id: 'dark',     name: '极夜曜黑', mode: 'dark',  bg: '#0d0f14', panel: '#161922', accent: '#6e9eff', glow: '#3b82f6' },
  { id: 'midnight', name: '深海星蓝', mode: 'dark',  bg: '#0b111c', panel: '#121c2d', accent: '#38bdf8', glow: '#0ea5e9' },
  { id: 'forest',   name: '极光森屿', mode: 'dark',  bg: '#0b1311', panel: '#121f1c', accent: '#34d399', glow: '#10b981' },
  { id: 'amber',    name: '落日流金', mode: 'dark',  bg: '#13100e', panel: '#1e1915', accent: '#f59e0b', glow: '#d97706' },
  { id: 'violet',   name: '霓虹暮紫', mode: 'dark',  bg: '#100d18', panel: '#1a1526', accent: '#a78bfa', glow: '#8b5cf6' },
  { id: 'light',    name: '云端纯白', mode: 'light', bg: '#f6f7fb', panel: '#ffffff', accent: '#4f46e5', glow: '#6366f1' },
  { id: 'paper',    name: '暖阳米白', mode: 'light', bg: '#f7f4ee', panel: '#fffdfa', accent: '#c26d2d', glow: '#d97706' },
  { id: 'sakura',   name: '落樱微醺', mode: 'light', bg: '#faf5f7', panel: '#ffffff', accent: '#e14b7b', glow: '#f43f5e' },
];

export const THEME_MAP = Object.fromEntries(THEMES.map(theme => [theme.id, theme]));

export function normalizeThemeId(themeId) {
  return typeof themeId === 'string' && Object.prototype.hasOwnProperty.call(THEME_MAP, themeId)
    ? themeId
    : DEFAULT_THEME_ID;
}

export function getTheme(themeId) {
  return THEME_MAP[normalizeThemeId(themeId)];
}

function createThemeCard(doc, theme) {
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = 'theme-card';
  btn.dataset.themeId = theme.id;
  btn.setAttribute('role', 'menuitemradio');
  btn.setAttribute('aria-checked', 'false');

  const orb = doc.createElement('span');
  orb.className = 'theme-orb';
  orb.setAttribute('aria-hidden', 'true');
  orb.style.background = `linear-gradient(135deg, ${theme.bg} 0%, ${theme.panel} 52%, ${theme.accent} 100%)`;

  const check = doc.createElement('span');
  check.className = 'theme-check';
  check.setAttribute('aria-hidden', 'true');
  check.textContent = '✓';
  orb.appendChild(check);

  const name = doc.createElement('span');
  name.className = 'theme-card-name';
  name.textContent = theme.name;

  btn.appendChild(orb);
  btn.appendChild(name);
  return btn;
}

export function attachThemePicker({ root, picker, button, popover, storage, onSelect }) {
  const cards = new Map();
  const groups = [
    { title: '深色外观', items: THEMES.filter(t => t.mode === 'dark') },
    { title: '浅色外观', items: THEMES.filter(t => t.mode === 'light') },
  ];

  popover.textContent = '';
  for (const group of groups) {
    const section = root.createElement('div');
    section.className = 'theme-group';

    const title = root.createElement('div');
    title.className = 'theme-group-title';
    title.textContent = group.title;
    section.appendChild(title);

    const grid = root.createElement('div');
    grid.className = 'theme-grid';
    for (const theme of group.items) {
      const card = createThemeCard(root, theme);
      cards.set(theme.id, card);
      grid.appendChild(card);
    }
    section.appendChild(grid);
    popover.appendChild(section);
  }

  let currentId = DEFAULT_THEME_ID;
  const setOpen = open => {
    popover.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };

  const applyTheme = themeId => {
    const id = normalizeThemeId(themeId);
    const theme = getTheme(id);
    currentId = id;
    root.documentElement.dataset.theme = id;
    const label = `皮肤：${theme.name}`;
    button.title = label;
    button.setAttribute('aria-label', label);
    for (const [cardId, card] of cards) {
      card.setAttribute('aria-checked', String(cardId === id));
    }
    try { storage?.setItem(THEME_STORAGE_KEY, id); } catch (_) { /* localStorage 不可用时忽略 */ }
    return id;
  };

  button.addEventListener('click', e => {
    e?.stopPropagation?.();
    const opening = popover.hidden;
    if (opening) {
      const toolsMenu = root.querySelector?.('.tools-menu');
      if (toolsMenu) toolsMenu.open = false;
    }
    setOpen(opening);
  });

  popover.addEventListener('click', e => {
    const card = e.target?.closest?.('.theme-card');
    if (!card) return;
    const id = card.dataset?.themeId;
    if (!id || id === currentId) return;
    const applied = applyTheme(id);
    onSelect?.(applied);
  });

  root.addEventListener?.('click', e => {
    if (!popover.hidden && !picker.contains(e.target)) setOpen(false);
  });

  root.addEventListener?.('keydown', e => {
    if (e.key === 'Escape' && !popover.hidden) {
      e.stopPropagation?.();
      setOpen(false);
      button.focus?.();
    }
  });

  setOpen(false);
  return { applyTheme, setOpen, getCurrentTheme: () => currentId };
}
