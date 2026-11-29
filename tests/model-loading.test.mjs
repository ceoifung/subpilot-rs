import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { ModelLoadingIndicator } from '../src/model-loading.mjs';

function element() {
  const classes = new Set(), attributes = new Map();
  return {
    textContent: '', style: { props: {}, setProperty(key, value) { this.props[key] = value; } },
    classList: { toggle(name, on) { on ? classes.add(name) : classes.delete(name); },
      remove(...names) { names.forEach(name => classes.delete(name)); }, contains(name) { return classes.has(name); } },
    setAttribute(key, value) { attributes.set(key, value); },
    getAttribute(key) { return attributes.get(key); }, removeAttribute(key) { attributes.delete(key); },
  };
}
function setup() {
  const bar = element(), text = element(), progress = element();
  return { bar, text, progress, indicator: new ModelLoadingIndicator(bar, text, progress) };
}
function status(stage, completed = 0) {
  return { whisper: completed ? 'gpu' : 'loading', translate: stage === 'ready' ? 'cpu' : 'loading',
    loading: { stage, completed, total: 2, message: { whisper: '加载识别（1/2）', translate: '加载翻译（2/2）',
      ready: 'AI模型已加载（2/2）', error: '翻译加载失败', waiting_models: '缺少模型，等待下载' }[stage] || '检查设备' } };
}

test('加载阶段显示活动动画和完成模型数；第二个加载中不能显示全部完成', () => {
  const s = setup();
  assert.equal(s.indicator.render(status('whisper')), true);
  assert.equal(s.bar.style.props['--progress'], '0%');
  assert.equal(s.bar.classList.contains('model-loading'), true);
  s.indicator.render(status('translate', 1));
  assert.equal(s.bar.style.props['--progress'], '50%');
  assert.equal(s.progress.getAttribute('aria-valuenow'), '1');
  assert.equal(s.progress.getAttribute('aria-valuemax'), '2');
  assert.equal(s.progress.getAttribute('aria-busy'), 'true');
});

test('失败和缺失停止动画，保留完成数，不误报就绪；重试可恢复', () => {
  const s = setup();
  s.indicator.render(status('translate', 1));
  for (const phase of ['error', 'waiting_models']) {
    s.indicator.render(status(phase, 1));
    assert.equal(s.bar.classList.contains('model-loading'), false);
    assert.equal(s.bar.style.props['--progress'], '50%');
    assert.match(s.text.textContent, /^⚠/);
    assert.equal(s.progress.getAttribute('aria-busy'), 'false');
  }
  s.indicator.render(status('translate', 1));
  assert.equal(s.bar.classList.contains('model-loading'), true);
});

test('空闲时就绪显示一次，后续通知不会被反复覆盖', () => {
  const s = setup();
  s.indicator.render(status('translate', 1));
  s.indicator.render(status('ready', 2));
  assert.match(s.text.textContent, /已加载（2\/2）.*识别GPU \/ 翻译CPU/);
  assert.equal(s.bar.style.props['--progress'], '100%');
  s.text.textContent = '字幕已保存';
  s.indicator.render(status('ready', 2));
  assert.equal(s.text.textContent, '字幕已保存');
});

test('已有任务时就绪立即交还进度；后续轮询不能将任务进度清零', () => {
  const s = setup();
  s.indicator.render(status('translate', 1), true);
  assert.equal(s.indicator.render(status('ready', 2), true), false);
  assert.equal(s.bar.classList.contains('model-loading'), false);
  assert.equal(s.bar.style.props['--progress'], '0%');
  s.bar.style.setProperty('--progress', '38%');
  s.indicator.render(status('ready', 2), true);
  assert.equal(s.bar.style.props['--progress'], '38%');
});

test('模型状态查询暂时失败保留加载提示和占用权', () => {
  const s = setup();
  s.indicator.render(status('translate', 1));
  assert.equal(s.indicator.render(null, true), true);
  assert.equal(s.bar.classList.contains('model-loading'), true);
  assert.match(s.text.textContent, /加载翻译/);
});

test('相同加载阶段重复轮询不重写状态文本，避免辅助阅读器重复播报', () => {
  const s = setup(); let text = '', writes = 0;
  Object.defineProperty(s.text, 'textContent', { get: () => text, set: value => { text = value; writes++; } });
  s.indicator.render(status('whisper'));
  s.indicator.render(status('whisper'));
  assert.equal(writes, 1);
  s.indicator.render(status('translate', 1));
  assert.equal(writes, 2);
});

const source = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const blockStart = source.indexOf('let batchFinishedAt = 0;');
const block = source.slice(blockStart, source.indexOf('pollStatusBar();\nsetInterval', blockStart));
function pollSetup() {
  const s = setup(), elements = new Map([['statusProgress', s.progress]]);
  const ctx = {
    statusBar: s.bar, statusText: s.text, modelLoadingIndicator: s.indicator,
    subtitleActive: false, mediaSession: 1, performance: { now: () => 100 },
    batchOverlay: { style: { display: 'none' } }, batchFiles: [], renderBatchList() {}, refreshBatchButtons() {},
    $: id => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); },
    invoke: async command => command === 'get_inference_status' ? status('translate', 1)
      : { running: false, total: 0, done: 0, failed: 0, files: [] },
    playerInvoke: async () => ({ current_message: '翻译进行中', total_entries: 10, translated: 4 }),
  };
  vm.createContext(ctx); vm.runInContext(block, ctx);
  return { ...s, ctx };
}

test('真实底栏轮询在未开视频时显示加载，完成后恢复字幕进度', async () => {
  const s = pollSetup();
  await s.ctx.pollStatusBar();
  assert.match(s.text.textContent, /加载翻译/);
  s.ctx.subtitleActive = true;
  s.ctx.invoke = async command => command === 'get_inference_status' ? status('ready', 2)
    : { running: false, total: 0, done: 0, failed: 0, files: [] };
  await s.ctx.pollStatusBar();
  assert.equal(s.text.textContent, '翻译进行中');
  assert.equal(s.bar.style.props['--progress'], '40.0%');
});

test('模型加载优先于批量底栏，批量面板仍同步；就绪后交还批量进度', async () => {
  const s = pollSetup(); let ready = false;
  s.ctx.batchOverlay.style.display = 'flex';
  s.ctx.invoke = async command => command === 'get_inference_status' ? status(ready ? 'ready' : 'translate', ready ? 2 : 1)
    : { running: true, total: 4, done: 1, failed: 0, files: [], message: '批量处理中' };
  await s.ctx.pollStatusBar();
  assert.match(s.text.textContent, /加载翻译/);
  assert.equal(s.ctx.$('batchProgressBar').style.width, '25.0%');
  ready = true; await s.ctx.pollStatusBar();
  assert.equal(s.text.textContent, '批量处理中');
  assert.equal(s.bar.style.props['--progress'], '25.0%');
});

test('慢查询不会堆积重叠轮询，批量状态查询失败仍可显示模型加载', async () => {
  const s = pollSetup(); let release, calls = 0;
  s.ctx.invoke = async command => {
    if (command === 'get_batch_status') throw new Error('暂不可用');
    calls++; return new Promise(resolve => { release = resolve; });
  };
  const first = s.ctx.pollStatusBar(); await s.ctx.pollStatusBar();
  assert.equal(calls, 1);
  release(status('whisper')); await first;
  assert.match(s.text.textContent, /加载识别/);
});
