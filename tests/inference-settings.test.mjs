import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const block = source.slice(source.indexOf('let settings = {'), source.indexOf('// 顶栏直接改语言'));
const tick = () => new Promise(resolve => setImmediate(resolve));
function setup(invoke) {
  const elements = new Map();
  const $ = id => {
    if (!elements.has(id)) elements.set(id, {
      value: '', style: {}, options: [{ value: 'ja' }, { value: 'English' }],
      handlers: {}, addEventListener(name, fn) { this.handlers[name] = fn; },
    });
    return elements.get(id);
  };
  const setOverlay = (target, open) => {
    const el = typeof target === 'string' ? $(target) : target;
    el.hidden = !open;
    el.style.display = open ? 'flex' : 'none';
  };
  const context = vm.createContext({ $, invoke, console: { warn() {} }, setOverlay });
  vm.runInContext(block + '\nglobalThis.api = { ready: settingsReady, saveSettings, get settings() { return settings; } };', context);
  return { api: context.api, $ };
}
const old = { ask_language: false, source_lang: 'ja', target_lang: 'English' };
const status = { active_mode: 'auto', whisper: 'gpu', translate: 'cpu', plan: { reason: '自动预算' }, notes: [] };

test('旧设置保留语言，设备面板默认GPU识别CPU翻译并显示本次配置', async () => {
  const { api, $ } = setup(async command => command === 'get_settings' ? old : status);
  await api.ready;
  await $('btnInference').handlers.click(); await tick();
  assert.equal(api.settings.inference_mode, 'hybrid');
  assert.equal($('langSelect').value, 'ja');
  assert.equal($('targetSelect').value, 'English');
  assert.equal($('inferenceMode').value, 'hybrid');
  assert.match($('inferenceStatus').textContent, /识别设备配置：GPU · 翻译设备配置：CPU/);
});

test('快速保存按提交顺序写入独立快照，避免旧请求覆盖新模式', async () => {
  const writes = []; let release;
  const { api } = setup(async (command, args) => {
    if (command === 'get_settings') return old;
    if (command === 'set_settings') {
      writes.push(args.settings);
      if (writes.length === 1) await new Promise(resolve => { release = resolve; });
    }
  });
  await api.ready;
  api.settings.inference_mode = 'cpu'; const first = api.saveSettings(); await tick();
  api.settings.inference_mode = 'gpu'; const second = api.saveSettings(); await tick();
  assert.equal(writes.length, 1);
  release(); await Promise.all([first, second]);
  assert.deepEqual(writes.map(s => s.inference_mode), ['cpu', 'gpu']);
  assert.equal(writes[1].source_lang, 'ja');
});

test('保存GPU只更新下次模式，设备状态继续显示当前自动配置', async () => {
  let written;
  const { api, $ } = setup(async (command, args) => {
    if (command === 'get_settings') return old;
    if (command === 'set_settings') { written = args.settings; return; }
    return status;
  });
  await api.ready;
  $('inferenceMode').value = 'gpu';
  await $('inferenceMode').handlers.change();
  assert.equal(written.inference_mode, 'gpu');
  assert.match($('inferenceNotice').textContent, /重启应用后/);
  assert.match($('inferenceStatus').textContent, /本次运行：自动/);
  assert.equal($('inferenceMode').disabled, false);
});

test('保存失败撤回选择并显示错误，后续保存仍可成功', async () => {
  let fail = true;
  const { api, $ } = setup(async command => {
    if (command === 'get_settings') return old;
    if (command === 'set_settings' && fail) throw new Error('磁盘不可写');
    return status;
  });
  await api.ready;
  $('inferenceMode').value = 'cpu'; await $('inferenceMode').handlers.change();
  assert.equal(api.settings.inference_mode, 'hybrid');
  assert.equal($('inferenceMode').value, 'hybrid');
  assert.match($('inferenceNotice').textContent, /保存失败.*磁盘不可写/);
  fail = false; $('inferenceMode').value = 'gpu'; await $('inferenceMode').handlers.change();
  assert.equal(api.settings.inference_mode, 'gpu');
});

test('模式保存失败但较新语言快照成功时，界面与磁盘都保留较新模式', async () => {
  let rejectFirst, disk = { ...old, inference_mode: 'auto' }, writes = 0;
  const { api, $ } = setup(async (command, args) => {
    if (command === 'get_settings') return disk;
    if (command === 'set_settings') {
      if (++writes === 1) await new Promise((_resolve, reject) => { rejectFirst = reject; });
      disk = { ...args.settings };
    }
    return status;
  });
  await api.ready;
  $('inferenceMode').value = 'cpu'; const first = $('inferenceMode').handlers.change(); await tick();
  await $('btnInference').handlers.click();
  assert.equal($('inferenceMode').disabled, true, '重开面板不能绕过保存中的禁用');
  api.settings.source_lang = 'en'; const second = api.saveSettings();
  rejectFirst(new Error('第一次写失败')); await Promise.all([first, second]);
  assert.equal(api.settings.inference_mode, 'cpu');
  assert.equal($('inferenceMode').value, 'cpu');
  assert.equal(disk.inference_mode, 'cpu');
  assert.equal(disk.source_lang, 'en');
});
