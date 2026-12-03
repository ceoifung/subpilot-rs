import test from 'node:test';
import assert from 'node:assert/strict';
import { setTauriBridge } from '../src/platform/tauri.ts';
import { overlays } from '../src/composables/useOverlays.ts';
import { resetModelsForTest, checkModels } from '../src/composables/useModelDownload.ts';

// 模型下载面板：只在模型缺失时弹出；用户关闭后轮询刷新不会重弹。
// 现在直接调用 useModelDownload，不再从 main.js 切片执行源码。
const ok = { rel: 'a.bin', display: 'A', missing: false, downloading: false, done_bytes: 0, total_bytes: 1, error: '' };
const miss = { rel: 'b.gguf', display: 'B', missing: true, downloading: false, done_bytes: 0, total_bytes: 1, error: '' };

function setup(status) {
  resetModelsForTest();
  overlays.modelOverlay = false;
  setTauriBridge({
    invoke: async command => (command === 'get_model_status' ? status() : undefined),
    open: async () => null,
    save: async () => null,
    onDragDrop: async () => () => {},
  });
  return { isOpen: () => overlays.modelOverlay };
}

test('模型齐全时启动检查不弹任何窗口', async () => {
  const s = setup(() => [ok, ok]);
  await checkModels({ show: true });
  assert.equal(s.isOpen(), false);
});

test('模型缺失时启动弹出下载面板，关闭后刷新不再重弹', async () => {
  const s = setup(() => [ok, miss]);
  await checkModels({ show: true });
  assert.equal(s.isOpen(), true);
  overlays.modelOverlay = false; // 稍后再说
  await checkModels();
  assert.equal(s.isOpen(), false);
});

test('后端未就绪返回空列表时不判定、不弹窗', async () => {
  const s = setup(() => []);
  assert.equal(await checkModels({ show: true }), null);
  assert.equal(s.isOpen(), false);
});
