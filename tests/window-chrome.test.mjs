import test from 'node:test';
import assert from 'node:assert/strict';
import { attachWindowChrome } from '../src/window-chrome.mjs';
const tick = () => new Promise(resolve => setImmediate(resolve));
function setup(overrides = {}) {
  class Button extends EventTarget {
    dataset = {}; attrs = {}; disabled = false;
    setAttribute(k, v) { this.attrs[k] = v; }
    click() { this.dispatchEvent(new Event('click')); }
  }
  const root = new EventTarget(); root.documentElement = { dataset: {} };
  const elements = Object.fromEntries(['windowMinimize', 'windowMaximize', 'windowClose'].map(id => [id, new Button()]));
  root.getElementById = id => elements[id];
  const host = new EventTarget(), timers = new Map(); let timerId = 0;
  host.setTimeout = fn => { timers.set(++timerId, fn); return timerId; };
  host.clearTimeout = id => timers.delete(id);
  const calls = [], errors = []; let maximized = false;
  const nativeWindow = {
    isMaximized: async () => maximized,
    toggleMaximize: async () => { calls.push('maximize'); maximized = !maximized; },
    minimize: async () => { calls.push('minimize'); },
    close: async () => { calls.push('close'); }, ...overrides,
  };
  const dispose = attachWindowChrome({ root, host, nativeWindow, onError: e => errors.push(e) });
  return { root, host, timers, calls, errors, elements, dispose, setMaximized: v => { maximized = v; } };
}
test('窗口按钮执行原生操作，最大化/还原标签与系统状态一致', async () => {
  const s = setup(); await tick();
  s.elements.windowMinimize.click(); await tick();
  s.elements.windowMaximize.click(); await tick();
  assert.equal(s.elements.windowMaximize.attrs['aria-label'], '还原');
  assert.equal(s.elements.windowMaximize.dataset.maximized, 'true');
  s.elements.windowMaximize.click(); await tick();
  assert.equal(s.elements.windowMaximize.attrs['aria-label'], '最大化');
  s.elements.windowClose.click(); await tick();
  assert.deepEqual(s.calls, ['minimize', 'maximize', 'maximize', 'close']);
  s.dispose();
});
test('系统尺寸变化后重新读取最大化状态，退出清理不再触发操作', async () => {
  const s = setup(); await tick(); s.setMaximized(true);
  s.host.dispatchEvent(new Event('resize')); s.host.dispatchEvent(new Event('resize'));
  assert.equal(s.timers.size, 1);
  [...s.timers.values()][0](); await tick();
  assert.equal(s.elements.windowMaximize.title, '还原');
  s.dispose(); s.elements.windowClose.click(); await tick();
  assert.deepEqual(s.calls, []);
});
test('权限或系统操作失败会反馈错误并恢复按钮，允许再次操作', async () => {
  let fail = true;
  const s = setup({ minimize: async () => { if (fail) throw Error('denied'); } }); await tick();
  s.elements.windowMinimize.click(); await tick();
  assert.match(s.errors[0].message, /denied/);
  assert.equal(s.elements.windowMinimize.disabled, false);
  fail = false; s.elements.windowMinimize.click(); await tick();
  assert.equal(s.errors.length, 1); s.dispose();
});
test('旧的状态查询不能覆盖最大化后的新状态', async () => {
  let resolveFirst, queries = 0;
  const s = setup({ isMaximized: () => ++queries === 1 ? new Promise(r => { resolveFirst = r; }) : Promise.resolve(true) });
  s.elements.windowMaximize.click(); await tick();
  resolveFirst(false); await tick();
  assert.equal(s.elements.windowMaximize.attrs['aria-label'], '还原'); s.dispose();
});
test('输入焦点根据Tab与鼠标切换，鼠标点击取消键盘焦点提示', () => {
  const s = setup(), tab = new Event('keydown'); Object.defineProperty(tab, 'key', { value: 'Tab' });
  s.root.dispatchEvent(tab); assert.equal(s.root.documentElement.dataset.keyboardFocus, 'true');
  s.root.dispatchEvent(new Event('pointerdown')); assert.equal(s.root.documentElement.dataset.keyboardFocus, 'false');
  s.dispose();
});
