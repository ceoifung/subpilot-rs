import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// 回归：main.js 是模块顶层执行，任何漏掉的 import 都会让整个编排层崩溃，
// 表现为 Vue 界面正常渲染但所有按钮/IPC 失效。这里静态校验启动编排依赖的符号都已导入，
// 并且 main.js 不再有任何 DOM 查询（界面完全由 Vue 组件拥有）。
const source = fs.readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');

function importedBindings(code) {
  const names = new Set();
  const re = /import\s+(?:type\s+)?([\s\S]*?)\s+from\s+['"][^'"]+['"]/g;
  for (const match of code.matchAll(re)) {
    const clause = match[1];
    const braceMatch = clause.match(/\{([\s\S]*?)\}/);
    if (braceMatch) {
      for (const part of braceMatch[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/).pop()?.trim();
        if (name) names.add(name);
      }
    }
    const defaultMatch = clause.match(/^\s*([A-Za-z_$][\w$]*)\s*(?:,|$)/);
    if (defaultMatch) names.add(defaultMatch[1]);
    const starMatch = clause.match(/\*\s+as\s+([A-Za-z_$][\w$]*)/);
    if (starMatch) names.add(starMatch[1]);
  }
  return names;
}

test('main.js 所需外部模块符号全部已导入', () => {
  const imports = importedBindings(source);
  const required = [
    'invoke', 'onDragDrop', 'mountVue',
    'settings', 'loadSettings', 'applyTheme',
    'attachNativeWindow', 'refreshWindowState', 'loadPlaylist',
    'installTopbarActions', 'installPlayerViewActions', 'installKeyboardShortcuts',
    'installPlaybackSession', 'loadVideo', 'installBatchActions',
    'bootstrapModelCheck', 'installModelActions', 'startModelOverlayPolling',
    'pollStatusBar', 'bootstrapUpdater',
  ];
  const missing = required.filter(name => !imports.has(name));
  assert.deepEqual(missing, [], `main.js 缺少导入: ${missing.join(', ')}`);
});

test('已注册全部 UI 意图，避免按钮点击无任何效果', () => {
  for (const registration of [
    'installPlaybackSession(',
    'installPlayerViewActions(',
    'installTopbarActions(',
    'installBatchActions(',
    'installModelActions(',
  ]) {
    assert.ok(source.includes(registration), `main.js 未调用 ${registration}`);
  }
});

test('main.js 不再按 id/选择器查询 DOM，界面 DOM 完全归 Vue', () => {
  const offenders = [];
  for (const pattern of [/document\.getElementById/, /document\.querySelector/, /\.innerHTML\s*=/, /\.textContent\s*=/]) {
    if (pattern.test(source)) offenders.push(String(pattern));
  }
  assert.deepEqual(offenders, [], `main.js 仍有直接 DOM 操作: ${offenders.join(', ')}`);
});
