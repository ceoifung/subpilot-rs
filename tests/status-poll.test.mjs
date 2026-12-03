import test from 'node:test';
import assert from 'node:assert/strict';
import { setTauriBridge } from '../src/platform/tauri.ts';
import { resetStatusForTest, statusState } from '../src/composables/useStatus.ts';
import { playbackSession } from '../src/composables/usePlaybackSession.ts';
import { overlays } from '../src/composables/useOverlays.ts';
import { batchState } from '../src/composables/useBatch.ts';
import { pollStatusBar, resetStatusPollForTest } from '../src/composables/useStatusPoll.ts';

// 状态栏轮询：模型初始化优先，就绪后交还字幕/批量任务。
function status(stage, completed = 0) {
  return {
    whisper: completed ? 'gpu' : 'loading',
    translate: stage === 'ready' ? 'cpu' : 'loading',
    loading: {
      stage, completed, total: 2,
      message: {
        whisper: '加载识别（1/2）', translate: '加载翻译（2/2）',
        ready: 'AI模型已加载（2/2）', error: '翻译加载失败', waiting_models: '缺少模型，等待下载',
      }[stage] || '检查设备',
    },
  };
}

const emptyBatch = { running: false, total: 0, done: 0, failed: 0, files: [] };

function setup(handler) {
  resetStatusForTest();
  resetStatusPollForTest();
  playbackSession.subtitleActive = false;
  overlays.batchOverlay = false;
  batchState.files = [];
  batchState.progress = 0;
  batchState.summary = '';
  batchState.running = false;
  setTauriBridge({
    invoke: handler,
    open: async () => null,
    save: async () => null,
    onDragDrop: async () => () => {},
  });
}

test('未开视频时显示模型加载，就绪后恢复字幕进度', async () => {
  let inference = status('translate', 1);
  setup(async command => {
    if (command === 'get_inference_status') return inference;
    if (command === 'get_batch_status') return emptyBatch;
    if (command === 'get_engine_status') return { current_message: '翻译进行中', total_entries: 10, translated: 4 };
    return undefined;
  });
  await pollStatusBar();
  assert.match(statusState.text, /加载翻译/);

  inference = status('ready', 2);
  playbackSession.subtitleActive = true;
  await pollStatusBar();
  assert.equal(statusState.text, '翻译进行中');
  assert.equal(statusState.progress, '40%');
});

test('模型加载优先于批量底栏，批量面板仍同步；就绪后交还批量进度', async () => {
  let ready = false;
  setup(async command => {
    if (command === 'get_inference_status') return status(ready ? 'ready' : 'translate', ready ? 2 : 1);
    if (command === 'get_batch_status') return { running: true, total: 4, done: 1, failed: 0, files: [], message: '批量处理中' };
    return undefined;
  });
  overlays.batchOverlay = true;
  await pollStatusBar();
  assert.match(statusState.text, /加载翻译/);
  assert.equal(batchState.progress, 25);

  ready = true;
  await pollStatusBar();
  assert.equal(statusState.text, '批量处理中');
  assert.equal(statusState.progress, '25%');
});

test('慢查询不会堆积重叠轮询，批量状态查询失败仍可显示模型加载', async () => {
  let release;
  let calls = 0;
  setup(async command => {
    if (command === 'get_batch_status') throw new Error('暂不可用');
    calls += 1;
    return new Promise(resolve => { release = resolve; });
  });
  const first = pollStatusBar();
  await pollStatusBar();
  assert.equal(calls, 1);
  release(status('whisper'));
  await first;
  assert.match(statusState.text, /加载识别/);
});
