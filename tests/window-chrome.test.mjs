import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// 窗口控制已从手写 DOM 模块迁到 useWindowChrome + TopBar.vue；
// 这里保留「顶栏可拖动 / 交互控件不触发拖动 / 弹窗底色」的结构性回归。
const topbarSource = fs.readFileSync(new URL('../src/components/TopBar.vue', import.meta.url), 'utf8');
const styleSource = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const chromeSource = fs.readFileSync(new URL('../src/composables/useWindowChrome.ts', import.meta.url), 'utf8');

test('窗口按钮接到原生窗口能力，最大化状态可刷新', () => {
  for (const fn of ['minimizeWindow', 'toggleMaximizeWindow', 'closeWindow', 'refreshWindowState', 'startWindowDragging']) {
    assert.ok(chromeSource.includes(`export async function ${fn}`), `useWindowChrome 缺少 ${fn}`);
  }
  assert.ok(topbarSource.includes('@click="minimizeWindow()"'));
  assert.ok(topbarSource.includes('@click="toggleMaximizeWindow()"'));
  assert.ok(topbarSource.includes('@click="closeWindow()"'));
  assert.ok(topbarSource.includes('windowState.maximized ?'));
});

test('自定义顶栏空白区可拖动，交互控件不触发拖动', () => {
  assert.ok(topbarSource.includes('@mousedown.left="onTitlebarMouseDown"'));
  assert.ok(topbarSource.includes('startWindowDragging().catch'));
  assert.ok(topbarSource.includes('button, input, select, textarea, a, summary'));
});

test('键盘焦点提示由窗口层统一挂载，鼠标点击取消', () => {
  assert.ok(chromeSource.includes("root.dataset.keyboardFocus = 'true'"));
  assert.ok(chromeSource.includes("root.dataset.keyboardFocus = 'false'"));
});

test('弹窗按整个窗口居中，顶栏叠在遮罩之上', () => {
  const topbar = styleSource.match(/\.topbar\s*\{([^}]+)\}/s)?.[1] ?? '';
  const overlay = styleSource.match(/\.batch-overlay\s*\{([^}]+)\}/s)?.[1] ?? '';
  assert.match(topbar, /z-index:\s*120/);
  assert.match(overlay, /inset:\s*0;/);
  assert.match(overlay, /align-items:\s*center/);
  assert.match(overlay, /justify-content:\s*center/);
  assert.match(overlay, /z-index:\s*100/);
  assert.doesNotMatch(overlay, /titlebar-height/);
});

test('透明遮罩不影响对话框卡片本身的可读底色', () => {
  const overlay = styleSource.match(/\.batch-overlay\s*\{([^}]+)\}/s)?.[1] ?? '';
  const panel = styleSource.match(/\.batch-panel\s*\{([^}]+)\}/s)?.[1] ?? '';
  assert.match(overlay, /background:\s*transparent/);
  assert.match(overlay, /backdrop-filter:\s*none/);
  assert.match(panel, /background:\s*var\(--bg-panel\)/);
});
