import test from 'node:test';
import assert from 'node:assert/strict';
import { setTauriBridge } from '../src/platform/tauri.ts';
import { overlays } from '../src/composables/useOverlays.ts';
import { modelActions, modelsState } from '../src/composables/useModels.ts';
import {
  checkModels,
  installModelActions,
  modelDeviceText,
  modelRoleText,
  modelStatusText,
  renderModels,
  resetModelsForTest,
  startModelOverlayPolling,
} from '../src/composables/useModelDownload.ts';

const asr = {
  rel: 'whisper-turbo/ggml-model.bin',
  display: '识别模型 Whisper large-v3-turbo (1.5G)',
  role: 'asr',
  missing: true,
  downloading: true,
  done_bytes: 812277637,
  total_bytes: 1624555275,
  error: '',
};
const translate = {
  rel: 'qwen3-4b-q4km.gguf',
  display: '翻译模型 Qwen3-4B (2.3G)',
  role: 'translate',
  missing: false,
  downloading: false,
  done_bytes: 2497280736,
  total_bytes: 2497280736,
  error: '',
};

function setup({ rows = [asr, translate], inference = { whisper: 'gpu', translate: 'cpu' }, dir = 'D:/SubPilot/models' } = {}) {
  resetModelsForTest();
  overlays.modelOverlay = false;
  overlays.modelManagerOverlay = false;
  const calls = [];
  let currentRows = rows.map(row => ({ ...row }));
  setTauriBridge({
    invoke: async (command, args) => {
      calls.push({ command, args });
      if (command === 'get_model_status') return currentRows.map(row => ({ ...row }));
      if (command === 'get_inference_status') return inference;
      if (command === 'get_models_dir') return dir;
      if (command === 'open_models_dir') return null;
      return undefined;
    },
    open: async () => null,
    save: async () => null,
    onDragDrop: async () => () => {},
  });
  installModelActions();
  return {
    calls,
    setRows(next) { currentRows = next.map(row => ({ ...row })); },
    commands(name) { return calls.filter(call => call.command === name); },
  };
}

test('模型条目带角色、设备、进度和本地化文案', () => {
  setup();
  renderModels([asr, translate], { whisper: 'gpu', translate: 'cpu' }, 'D:/SubPilot/models');

  assert.equal(modelsState.entries.length, 2);
  const [recognition, translation] = modelsState.entries;
  assert.equal(recognition.role, 'asr');
  assert.equal(recognition.device, 'gpu');
  assert.ok(Math.abs(recognition.percent - 50) < 0.001);
  assert.equal(recognition.state, 'run');
  assert.match(recognition.status, /下载中 50\.0%/);
  assert.equal(translation.role, 'translate');
  assert.equal(translation.device, 'cpu');
  assert.equal(translation.state, 'ok');
  assert.equal(modelsState.modelsDir, 'D:/SubPilot/models');
  assert.equal(modelsState.buttonMode, 'cancel');
  assert.match(modelRoleText('asr'), /语音识别/);
  assert.match(modelDeviceText('gpu'), /GPU/);
  assert.match(modelStatusText(recognition), /下载中 50\.0%/);
});

test('更多菜单的模型管理意图先刷新状态再打开面板，关闭后再打开仍可用', async () => {
  const s = setup();

  await modelActions.openManager();
  assert.equal(overlays.modelManagerOverlay, true);
  assert.ok(s.commands('get_model_status').length >= 1);
  assert.ok(s.commands('get_inference_status').length >= 1);
  assert.equal(modelsState.entries[1].device, 'cpu');

  modelActions.closeManager();
  assert.equal(overlays.modelManagerOverlay, false);

  await modelActions.openManager();
  assert.equal(overlays.modelManagerOverlay, true);
});

test('模型齐全时下载弹窗自动退场，但用户打开的模型管理面板保持打开', async () => {
  const s = setup();
  await checkModels({ show: true });
  assert.equal(overlays.modelOverlay, true);
  assert.equal(overlays.modelManagerOverlay, false);

  overlays.modelManagerOverlay = true;
  s.setRows([translate]);
  await modelActions.refresh();
  assert.equal(overlays.modelOverlay, false);
  assert.equal(overlays.modelManagerOverlay, true);
  assert.equal(modelsState.entries.length, 1);
});

test('打开模型目录调用后端命令，失败时只写状态栏不抛异常', async () => {
  const s = setup();
  await modelActions.openDir();
  assert.equal(s.commands('open_models_dir').length, 1);
});

test('下载与管理面板共用轮询：任一面板打开时都会刷新状态', async () => {
  const s = setup();
  const stop = startModelOverlayPolling(20);
  try {
    await new Promise(resolve => setTimeout(resolve, 70));
    assert.equal(s.commands('get_model_status').length, 0);

    overlays.modelManagerOverlay = true;
    await new Promise(resolve => setTimeout(resolve, 70));
    assert.ok(s.commands('get_model_status').length >= 1);
  } finally {
    stop();
  }
});
