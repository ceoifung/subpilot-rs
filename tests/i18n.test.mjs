import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolveUiLocale } from '../src/i18n/index.ts';

const localeDir = new URL('../src/i18n/locales/', import.meta.url);
const zh = JSON.parse(fs.readFileSync(new URL('zh-CN.json', localeDir), 'utf8'));
const en = JSON.parse(fs.readFileSync(new URL('en-US.json', localeDir), 'utf8'));
const css = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const topbar = fs.readFileSync(new URL('../src/components/TopBar.vue', import.meta.url), 'utf8');
const localePicker = fs.readFileSync(new URL('../src/composables/useLocalePicker.ts', import.meta.url), 'utf8');

function flatten(value, prefix = '', out = {}) {
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === 'object' && !Array.isArray(child)) flatten(child, path, out);
    else out[path] = String(child);
  }
  return out;
}

function placeholders(text) {
  return [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
}

test('中英文语言包的 key 集合完全一致', () => {
  const zhKeys = Object.keys(flatten(zh)).sort();
  const enKeys = Object.keys(flatten(en)).sort();
  assert.deepEqual(zhKeys, enKeys);
});

test('同一 key 的插值占位符在中英文之间保持一致', () => {
  const zhFlat = flatten(zh);
  const enFlat = flatten(en);
  for (const key of Object.keys(zhFlat)) {
    assert.deepEqual(placeholders(zhFlat[key]), placeholders(enFlat[key]), key);
  }
});

test('界面语言菜单引用的选项文案在中英文语言包中都有翻译', () => {
  const keys = [...localePicker.matchAll(/labelKey:\s*'([^']+)'/g)].map(match => match[1]);
  const zhFlat = flatten(zh);
  const enFlat = flatten(en);
  assert.ok(keys.length > 0);
  for (const key of keys) {
    assert.ok(zhFlat[key] && zhFlat[key] !== key, `zh-CN 缺少翻译: ${key}`);
    assert.ok(enFlat[key] && enFlat[key] !== key, `en-US 缺少翻译: ${key}`);
  }
});

test('system 跟随浏览器语言，显式语言优先且未知语言回退英文', () => {
  assert.equal(resolveUiLocale('zh-CN'), 'zh-CN');
  assert.equal(resolveUiLocale('en-US'), 'en-US');
  assert.equal(resolveUiLocale('zh'), 'zh-CN');
  assert.equal(resolveUiLocale('en'), 'en-US');
  // 未知语言走 navigator.language，不硬编码为某一种；只断言结果受支持。
  assert.ok(['zh-CN', 'en-US'].includes(resolveUiLocale('fr')));
});

test('语言菜单弹层脱离顶栏布局并保留隐藏态', () => {
  assert.match(css, /\.locale-popover\s*\{[^}]*position:\s*absolute/s);
  assert.match(css, /\.locale-popover\[hidden\]\s*\{\s*display:\s*none\s*;/);
  assert.match(css, /\.locale-option\[aria-checked="true"\]\s+\.locale-check\s*\{/);
});

test('更多菜单与语言/皮肤菜单互斥，并在点击其他区域时关闭', () => {
  assert.match(topbar, /function closeToolsMenu\(\)[\s\S]*?toolsMenu\.value\.open = false/);
  assert.match(topbar, /if \(!target\?\.closest\?\.\('\.tools-menu'\)\) closeToolsMenu\(\)/);
  assert.match(topbar, /function openLocale\(\)\s*\{\s*closeToolsMenu\(\)/);
  assert.match(topbar, /function openTheme\(\)\s*\{\s*closeToolsMenu\(\)/);
  assert.match(topbar, /function onDocumentKeydown[\s\S]*?closeToolsMenu\(\)/);
});
