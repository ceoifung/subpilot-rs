import test from 'node:test';
import assert from 'node:assert/strict';
import {
  configureSettingsApi,
  inferenceStatus,
  loadSettings,
  pendingSaves,
  resetSettingsForTest,
  saveError,
  saveSettings,
  setInferenceMode,
  setUiLocale,
  settings,
} from '../src/composables/useSettings.ts';

const tick = () => new Promise(resolve => setImmediate(resolve));
const old = { ask_language: false, source_lang: 'ja', target_lang: 'English' };
const status = { active_mode: 'auto', whisper: 'gpu', translate: 'cpu', plan: { reason: '自动预算' }, notes: [] };

function setup(invoke) {
  resetSettingsForTest();
  configureSettingsApi({ invoke });
}

test('旧设置保留语言，界面语言默认跟随系统，设备状态来自后端', async () => {
  setup(async command => command === 'get_settings' ? old : status);
  await loadSettings();
  assert.equal(settings.source_lang, 'ja');
  assert.equal(settings.target_lang, 'English');
  assert.equal(settings.inference_mode, 'hybrid');
  assert.equal(settings.ui_locale, 'system');
  assert.equal(settings.ask_language, false);
  assert.equal(settings.subtitle_font_size, 24);
  assert.equal(inferenceStatus.value.active_mode, 'auto');
});

test('逐视频语言询问与有效字幕样式可加载并持久化', async () => {
  const writes = [];
  setup(async (command, args) => {
    if (command === 'get_settings') {
      return {
        ...old,
        ask_language: true,
        subtitle_font_size: 32,
        subtitle_orig_color: '#abcdef',
        subtitle_zh_color: 'invalid',
        subtitle_bg_opacity: 0.8,
      };
    }
    if (command === 'set_settings') { writes.push(args.settings); return; }
    return status;
  });
  await loadSettings();
  assert.equal(settings.ask_language, true);
  assert.equal(settings.subtitle_font_size, 32);
  assert.equal(settings.subtitle_orig_color, '#abcdef');
  assert.equal(settings.subtitle_zh_color, '#ffe4a0');
  assert.equal(settings.subtitle_bg_opacity, 0.8);
  settings.source_lang = 'en';
  await saveSettings();
  assert.equal(writes.at(-1).ask_language, true);
  assert.equal(writes.at(-1).subtitle_font_size, 32);
  assert.equal(writes.at(-1).subtitle_orig_color, '#abcdef');
  assert.equal('bilingual' in writes.at(-1), false);
});

test('快速保存按提交顺序写入独立快照，避免旧请求覆盖新模式', async () => {
  const writes = [];
  let release;
  setup(async (command, args) => {
    if (command === 'get_settings') return old;
    if (command === 'set_settings') {
      writes.push(args.settings);
      if (writes.length === 1) await new Promise(resolve => { release = resolve; });
      return;
    }
    return status;
  });
  await loadSettings();
  settings.inference_mode = 'cpu';
  const first = saveSettings();
  await tick();
  settings.inference_mode = 'gpu';
  const second = saveSettings();
  await tick();
  assert.equal(writes.length, 1);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(writes.map(s => s.inference_mode), ['cpu', 'gpu']);
  assert.equal(writes[1].source_lang, 'ja');
});

test('保存GPU只更新下次模式，设备状态继续显示当前自动配置', async () => {
  let written;
  setup(async (command, args) => {
    if (command === 'get_settings') return old;
    if (command === 'set_settings') { written = args.settings; return; }
    return status;
  });
  await loadSettings();
  await setInferenceMode('gpu');
  assert.equal(written.inference_mode, 'gpu');
  assert.equal(settings.inference_mode, 'gpu');
  assert.equal(inferenceStatus.value.active_mode, 'auto');
  assert.notEqual(inferenceStatus.value.active_mode, settings.inference_mode);
  assert.equal(pendingSaves.value, 0);
});

test('保存失败撤回选择并暴露错误，后续保存仍可成功', async () => {
  let fail = true;
  setup(async (command, args) => {
    if (command === 'get_settings') return old;
    if (command === 'set_settings' && fail) throw new Error('磁盘不可写');
    return status;
  });
  await loadSettings();
  await setInferenceMode('cpu');
  assert.equal(settings.inference_mode, 'hybrid');
  assert.match(saveError.value, /磁盘不可写/);
  fail = false;
  await setInferenceMode('gpu');
  assert.equal(settings.inference_mode, 'gpu');
  assert.equal(saveError.value, '');
});

test('模式保存失败但较新语言快照成功时，界面与磁盘都保留较新模式', async () => {
  let rejectFirst;
  let writes = 0;
  let disk = { ...old, inference_mode: 'auto' };
  setup(async (command, args) => {
    if (command === 'get_settings') return disk;
    if (command === 'set_settings') {
      if (++writes === 1) await new Promise((_resolve, reject) => { rejectFirst = reject; });
      disk = { ...args.settings };
      return;
    }
    return status;
  });
  await loadSettings();
  settings.inference_mode = 'cpu';
  const first = saveSettings();
  await tick();
  settings.source_lang = 'en';
  const second = saveSettings();
  rejectFirst(new Error('第一次写失败'));
  await Promise.allSettled([first, second]);
  assert.equal(settings.inference_mode, 'cpu');
  assert.equal(disk.inference_mode, 'cpu');
  assert.equal(disk.source_lang, 'en');
});

test('ui_locale 会落盘，双语偏好保留在前端不污染后端配置', async () => {
  const writes = [];
  setup(async (command, args) => {
    if (command === 'get_settings') return old;
    if (command === 'set_settings') { writes.push(args.settings); return; }
    return status;
  });
  await loadSettings();
  settings.bilingual = false;
  setUiLocale('en-US');
  await tick();
  assert.equal(settings.ui_locale, 'en-US');
  assert.equal(writes.at(-1).ui_locale, 'en-US');
  assert.equal('bilingual' in writes.at(-1), false);
});
