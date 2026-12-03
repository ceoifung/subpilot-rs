import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelLoadingIndicator } from '../src/model-loading.ts';
import { resetStatusForTest, statusState } from '../src/composables/useStatus.ts';

// 指示器现在只写 useStatus 的响应式状态；这里直接读状态断言，不再构造 DOM 假对象。
function setup() {
  resetStatusForTest();
  return { state: statusState, indicator: new ModelLoadingIndicator() };
}
function status(stage, completed = 0) {
  return { whisper: completed ? 'gpu' : 'loading', translate: stage === 'ready' ? 'cpu' : 'loading',
    loading: { stage, completed, total: 2, message: { whisper: '加载识别（1/2）', translate: '加载翻译（2/2）',
      ready: 'AI模型已加载（2/2）', error: '翻译加载失败', waiting_models: '缺少模型，等待下载' }[stage] || '检查设备' } };
}

test('加载阶段显示活动动画和完成模型数；第二个加载中不能显示全部完成', () => {
  const s = setup();
  assert.equal(s.indicator.render(status('whisper')), true);
  assert.equal(s.state.progress, '0%');
  assert.equal(s.state.modelLoading, true);
  s.indicator.render(status('translate', 1));
  assert.equal(s.state.progress, '50%');
  assert.equal(s.state.ariaNow, '1');
  assert.equal(s.state.ariaMax, '2');
  assert.equal(s.state.ariaBusy, 'true');
});

test('失败和缺失停止动画，保留完成数，不误报就绪；重试可恢复', () => {
  const s = setup();
  s.indicator.render(status('translate', 1));
  for (const phase of ['error', 'waiting_models']) {
    s.indicator.render(status(phase, 1));
    assert.equal(s.state.modelLoading, false);
    assert.equal(s.state.modelError, true);
    assert.equal(s.state.progress, '50%');
    assert.match(s.state.text, /^⚠/);
    assert.equal(s.state.ariaBusy, 'false');
  }
  s.indicator.render(status('translate', 1));
  assert.equal(s.state.modelLoading, true);
  assert.equal(s.state.modelError, false);
});

test('空闲时就绪显示一次，后续通知不会被反复覆盖', () => {
  const s = setup();
  s.indicator.render(status('translate', 1));
  s.indicator.render(status('ready', 2));
  assert.match(s.state.text, /已加载（2\/2）.*识别GPU \/ 翻译CPU/);
  assert.equal(s.state.progress, '100%');
  s.state.text = '字幕已保存';
  s.indicator.render(status('ready', 2));
  assert.equal(s.state.text, '字幕已保存');
});

test('已有任务时就绪立即交还进度；后续轮询不能将任务进度清零', () => {
  const s = setup();
  s.indicator.render(status('translate', 1), true);
  assert.equal(s.indicator.render(status('ready', 2), true), false);
  assert.equal(s.state.modelLoading, false);
  assert.equal(s.state.progress, '0%');
  s.state.progress = '38%';
  s.indicator.render(status('ready', 2), true);
  assert.equal(s.state.progress, '38%');
});

test('模型状态查询暂时失败保留加载提示和占用权', () => {
  const s = setup();
  s.indicator.render(status('translate', 1));
  assert.equal(s.indicator.render(null, true), true);
  assert.equal(s.state.modelLoading, true);
  assert.match(s.state.text, /加载翻译/);
});

test('相同加载阶段重复轮询不重写状态文本，避免辅助阅读器重复播报', () => {
  const s = setup();
  const written = [];
  let current = s.state.text;
  Object.defineProperty(s.state, 'text', {
    configurable: true,
    get: () => current,
    set: value => { current = value; written.push(value); },
  });
  s.indicator.render(status('whisper'));
  s.indicator.render(status('whisper'));
  assert.equal(written.length, 1);
  s.indicator.render(status('translate', 1));
  assert.equal(written.length, 2);
});
