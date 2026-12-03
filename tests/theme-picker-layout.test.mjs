import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// 回归：`.topbar button` 曾把弹层里的主题卡片顶成 12px/10px 内边距，
// 导致 4 个汉字的名字只剩 38.5px 可用宽度、被省略号截断。
// 这里从样式结构上锁死：顶栏按钮规则不得作用到弹层内部。
const css = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

function ruleBlock(selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return css.match(new RegExp(`${escaped}\\s*\\{([^}]+)\\}`))?.[1] ?? '';
}

test('顶栏按钮样式只作用于直接子按钮，不向弹层内部泄漏', () => {
  assert.match(css, /\.topbar\s*>\s*button/, '缺少 .topbar > button 规则');
  // 裸的 `.topbar button`（后代选择器）会命中 locale-popover / theme-popover / tools-popover 里的按钮
  assert.doesNotMatch(
    css,
    /\.topbar\s+button(?!\s*>)/,
    '.topbar button 后代选择器会污染弹层按钮样式，应改为 .topbar > button',
  );
});

test('主题卡片声明自己的内边距与字号，不受顶栏按钮规则影响', () => {
  const card = ruleBlock('.theme-card');
  assert.match(card, /padding:\s*6px 4px/);
  assert.match(card, /font-size:\s*12px/);
});

test('皮肤弹层宽度足够容纳四字皮肤名', () => {
  const popover = ruleBlock('.theme-popover');
  const width = Number(popover.match(/width:\s*(\d+)px/)?.[1] ?? 0);
  // 4 列 + 3 个 4px 间距 + 左右各 14px 内边距；每列再去掉卡片左右内边距与边框
  const nameWidth = (width - 28 - 12) / 4 - 8 - 2;
  const needed = 4 * 12; // 四个汉字 × 12px
  assert.ok(width > 0, '未找到 .theme-popover 宽度');
  assert.ok(nameWidth >= needed, `皮肤名可用宽度 ${nameWidth}px 不足 ${needed}px，会被截断`);
});

test('皮肤名保留省略号作为极端情况兜底', () => {
  const name = ruleBlock('.theme-card-name');
  assert.match(name, /text-overflow:\s*ellipsis/);
  assert.match(name, /white-space:\s*nowrap/);
});
