import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEFAULT_THEME_ID,
  THEME_STORAGE_KEY,
  THEMES,
  normalizeThemeId,
  getTheme,
} from '../src/themes.ts';

test('主题清单包含深浅多款皮肤且未知值回退到默认深夜墨黑', () => {
  assert.ok(THEMES.length >= 6);
  assert.equal(normalizeThemeId('dark'), 'dark');
  assert.equal(normalizeThemeId('light'), 'light');
  assert.equal(normalizeThemeId('midnight'), 'midnight');
  assert.equal(normalizeThemeId('sakura'), 'sakura');
  assert.equal(normalizeThemeId('unknown-skin'), DEFAULT_THEME_ID);
  assert.equal(normalizeThemeId(null), DEFAULT_THEME_ID);
  assert.equal(getTheme('amber').nameKey, 'theme.amber');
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

test('下拉框焦点无强调色外框，选项和选中态使用当前皮肤配色', () => {
  const css = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(css, /select:focus,\s*select:focus-visible\s*\{[^}]*outline:\s*none/s);
  assert.match(css, /select:focus-visible\s*\{[^}]*border-color:\s*var\(--text-dim\)/s);
  assert.match(css, /select option\s*\{[^}]*background-color:\s*var\(--bg\)[^}]*color:\s*var\(--text\)/s);
  assert.match(css, /select option:checked\s*\{[^}]*background-color:\s*var\(--bg-selected\)/s);
  assert.match(css, /\.batch-list \.bf select\.mini[^}]*padding:\s*3px 20px 3px 7px/);
});
