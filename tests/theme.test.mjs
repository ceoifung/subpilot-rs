import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEFAULT_THEME_ID,
  THEME_STORAGE_KEY,
  THEMES,
  normalizeThemeId,
  getTheme,
  attachThemePicker,
} from '../src/themes.mjs';

function makeElement(tag) {
  const listeners = new Map();
  const attrs = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    title: '',
    hidden: false,
    dataset: {},
    style: {},
    children: [],
    parentNode: null,
    focused: false,
    appendChild(child) {
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k); },
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) || []) fn(event);
    },
    contains(node) {
      if (node === el) return true;
      return el.children.some(child => child.contains?.(node));
    },
    closest(selector) {
      let cur = el;
      const cls = selector.startsWith('.') ? selector.slice(1) : null;
      while (cur) {
        if (cls && cur.className.split(/\s+/).includes(cls)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    focus() { el.focused = true; },
  };
  return el;
}

function findAll(node, predicate, out = []) {
  if (predicate(node)) out.push(node);
  for (const child of node.children || []) findAll(child, predicate, out);
  return out;
}

test('主题清单包含深浅多款皮肤且未知值回退到默认深夜墨黑', () => {
  assert.ok(THEMES.length >= 6);
  assert.equal(normalizeThemeId('dark'), 'dark');
  assert.equal(normalizeThemeId('light'), 'light');
  assert.equal(normalizeThemeId('midnight'), 'midnight');
  assert.equal(normalizeThemeId('sakura'), 'sakura');
  assert.equal(normalizeThemeId('unknown-skin'), DEFAULT_THEME_ID);
  assert.equal(normalizeThemeId(null), DEFAULT_THEME_ID);
  assert.equal(getTheme('amber').name, '落日流金');
});

test('皮肤选择器支持弹出菜单、切换主题、持久化与关闭交互', () => {
  const rootListeners = new Map();
  const toolsMenu = { open: true };
  const root = {
    documentElement: { dataset: {} },
    createElement: tag => makeElement(tag),
    querySelector: sel => (sel === '.tools-menu' ? toolsMenu : null),
    addEventListener(type, fn) {
      const list = rootListeners.get(type) || [];
      list.push(fn);
      rootListeners.set(type, list);
    },
    dispatch(type, event = {}) {
      for (const fn of rootListeners.get(type) || []) fn(event);
    },
  };

  const picker = makeElement('div');
  const button = makeElement('button');
  const popover = makeElement('div');
  picker.appendChild(button);
  picker.appendChild(popover);

  const store = {};
  const selected = [];
  const controller = attachThemePicker({
    root,
    picker,
    button,
    popover,
    storage: { setItem(k, v) { store[k] = v; } },
    onSelect: id => selected.push(id),
  });

  const cards = findAll(popover, n => n.className === 'theme-card');
  assert.equal(cards.length, THEMES.length);
  assert.equal(popover.hidden, true);
  assert.equal(button.getAttribute('aria-expanded'), 'false');

  // 初始化应用皮肤
  assert.equal(controller.applyTheme('forest'), 'forest');
  assert.equal(root.documentElement.dataset.theme, 'forest');
  assert.equal(button.title, '皮肤：极光森屿');
  assert.equal(store[THEME_STORAGE_KEY], 'forest');
  assert.equal(cards.find(c => c.dataset.themeId === 'forest').getAttribute('aria-checked'), 'true');

  // 打开皮肤面板会收起更多菜单
  button.dispatch('click', { stopPropagation() {} });
  assert.equal(popover.hidden, false);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.equal(toolsMenu.open, false);

  // 点击其他皮肤卡片即时生效并触发保存回调
  const sakuraCard = cards.find(c => c.dataset.themeId === 'sakura');
  popover.dispatch('click', { target: sakuraCard.children[1] });
  assert.equal(root.documentElement.dataset.theme, 'sakura');
  assert.equal(sakuraCard.getAttribute('aria-checked'), 'true');
  assert.equal(cards.find(c => c.dataset.themeId === 'forest').getAttribute('aria-checked'), 'false');
  assert.equal(store[THEME_STORAGE_KEY], 'sakura');
  assert.deepEqual(selected, ['sakura']);

  // 重复点击当前皮肤不重复保存
  popover.dispatch('click', { target: sakuraCard });
  assert.deepEqual(selected, ['sakura']);

  // 按 Escape 关闭面板并将焦点归还按钮
  root.dispatch('keydown', { key: 'Escape', stopPropagation() {} });
  assert.equal(popover.hidden, true);
  assert.equal(button.focused, true);

  // 再次打开后点击外部区域关闭
  button.dispatch('click', { stopPropagation() {} });
  assert.equal(popover.hidden, false);
  root.dispatch('click', { target: makeElement('div') });
  assert.equal(popover.hidden, true);
});

test('CSS 与 index.html 首帧防闪烁规则覆盖所有皮肤 ID', () => {
  const css = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  for (const theme of THEMES) {
    if (theme.id === DEFAULT_THEME_ID) continue;
    assert.match(css, new RegExp(`:root\\[data-theme="${theme.id}"\\]`));
    assert.match(html, new RegExp(`html\\[data-theme=${theme.id}\\]`));
  }
});
