import test from 'node:test';
import assert from 'node:assert/strict';
import { attachFullscreenControls, fullscreenChrome, FULLSCREEN_HIDE_CLASS } from '../src/composables/useFullscreenChrome.ts';

// 隐藏状态现在是响应式的 fullscreenChrome.hidden，App.vue 用 :class 绑定；
// 测试直接读 store，不再依赖 document.body 上的 class。

function makeEmitter(extra = {}) {
  const listeners = new Map();
  return {
    ...extra,
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) || [];
      listeners.set(type, list.filter(item => item !== fn));
    },
    emit(type, event = {}) {
      for (const fn of listeners.get(type) || []) fn(event);
    },
  };
}

function makeFakeClock() {
  let nextId = 1;
  const timers = new Map();
  return {
    schedule(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, ms });
      return id;
    },
    cancel(id) {
      timers.delete(id);
    },
    fireAll() {
      const entries = [...timers.entries()];
      timers.clear();
      for (const [, { fn }] of entries) fn();
    },
    pendingCount() {
      return timers.size;
    },
  };
}

function reset() {
  fullscreenChrome.fullscreen = false;
  fullscreenChrome.hidden = false;
}

test('全屏播放静止超时自动隐藏控制栏，移动鼠标或按键立即唤醒', () => {
  reset();
  const root = makeEmitter();
  const shell = makeEmitter();
  const controls = makeEmitter();
  const video = makeEmitter({ paused: false });
  const clock = makeFakeClock();

  const ctrl = attachFullscreenControls({
    root, shell, controls, video,
    delayMs: 2500, schedule: clock.schedule, cancel: clock.cancel,
  });

  ctrl.setFullscreen(true);
  assert.equal(fullscreenChrome.hidden, false);
  assert.equal(clock.pendingCount(), 1);

  clock.fireAll();
  assert.equal(fullscreenChrome.hidden, true);

  // 鼠标移动唤醒并重新计时
  shell.emit('pointermove');
  assert.equal(fullscreenChrome.hidden, false);
  assert.equal(clock.pendingCount(), 1);

  clock.fireAll();
  assert.equal(fullscreenChrome.hidden, true);

  // 方向键唤醒控制栏
  root.emit('keydown', { code: 'ArrowRight' });
  assert.equal(fullscreenChrome.hidden, false);

  // 退出全屏立即清理隐藏状态
  clock.fireAll();
  assert.equal(fullscreenChrome.hidden, true);
  ctrl.setFullscreen(false);
  assert.equal(fullscreenChrome.hidden, false);
  assert.equal(clock.pendingCount(), 0);
  assert.equal(FULLSCREEN_HIDE_CLASS, 'fullscreen-controls-hidden');
  ctrl.dispose();
});

test('悬停控制栏、拖拽进度或暂停播放时不自动隐藏，恢复后继续自动隐藏', () => {
  reset();
  const shell = makeEmitter();
  const controls = makeEmitter();
  const video = makeEmitter({ paused: false });
  const clock = makeFakeClock();

  const ctrl = attachFullscreenControls({
    root: null, shell, controls, video,
    delayMs: 2500, schedule: clock.schedule, cancel: clock.cancel,
  });

  ctrl.setFullscreen(true);

  // 悬停在控制栏上：不隐藏
  controls.emit('pointerenter');
  assert.equal(clock.pendingCount(), 0);
  assert.equal(fullscreenChrome.hidden, false);

  // 移出控制栏后恢复倒计时
  controls.emit('pointerleave');
  assert.equal(clock.pendingCount(), 1);
  clock.fireAll();
  assert.equal(fullscreenChrome.hidden, true);

  // 暂停时立即显示且不再自动隐藏
  video.paused = true;
  video.emit('pause');
  assert.equal(fullscreenChrome.hidden, false);
  assert.equal(clock.pendingCount(), 0);

  // 继续播放后重新开始自动隐藏
  video.paused = false;
  video.emit('play');
  assert.equal(clock.pendingCount(), 1);
  clock.fireAll();
  assert.equal(fullscreenChrome.hidden, true);
  ctrl.dispose();
});

test('dispose 后不再响应媒体事件，并清空隐藏状态', () => {
  reset();
  const shell = makeEmitter();
  const controls = makeEmitter();
  const video = makeEmitter({ paused: false });
  const clock = makeFakeClock();
  const ctrl = attachFullscreenControls({
    root: null, shell, controls, video,
    delayMs: 2500, schedule: clock.schedule, cancel: clock.cancel,
  });
  ctrl.setFullscreen(true);
  clock.fireAll();
  assert.equal(fullscreenChrome.hidden, true);
  ctrl.dispose();
  assert.equal(fullscreenChrome.hidden, false);
  video.emit('play');
  assert.equal(clock.pendingCount(), 0);
});
