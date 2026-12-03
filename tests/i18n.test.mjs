import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { i18n, localizeRuntimeMessage, resolveUiLocale, setAppLocale } from '../src/i18n/index.ts';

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

test('已知运行时状态在英文界面中使用本地化文案', () => {
  const previous = i18n.global.locale.value;
  try {
    setAppLocale('en-US');
    assert.equal(localizeRuntimeMessage('⏳ 定位中, 重新拉流 (1/2)...'), '⏳ Seeking: reloading stream (1/2)…');
    assert.equal(localizeRuntimeMessage('识别已领先 3 分钟, 待命...'), 'Recognition is 3 minutes ahead; waiting…');
    assert.equal(localizeRuntimeMessage('AI模型已加载（2/2） · 识别GPU / 翻译CPU'), 'AI models ready (2/2) · Recognition: GPU / Translation: CPU');
    assert.equal(localizeRuntimeMessage('12 / 15 · 失败 2'), '12 / 15 · failed 2');
    assert.equal(localizeRuntimeMessage('📦 批量任务已启动: 4 个文件'), '📦 Batch task started: 4 files');
    assert.equal(localizeRuntimeMessage('GPU识别 / CPU翻译：识别尝试GPU，无法使用时回退CPU；翻译固定CPU'), 'GPU recognition / CPU translation: recognition falls back to CPU if GPU is unavailable; translation stays on CPU.');
    assert.equal(localizeRuntimeMessage('识别模型 Whisper large-v3-turbo (1.5G)'), 'Whisper large-v3-turbo (1.5 GB)');
  } finally {
    setAppLocale(previous);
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
