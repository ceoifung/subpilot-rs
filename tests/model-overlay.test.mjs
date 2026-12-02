import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

// 模型下载面板：只在模型缺失时弹出；用户关闭后轮询刷新不会重弹。
const source = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const snippet = source.slice(source.indexOf("const modelOverlay = $('modelOverlay');"), source.indexOf('function fmtGB(b)'));

function setup(status) {
  const overlay = { style: { display: 'none' } };
  const rendered = [];
  const ctx = vm.createContext({
    $: () => overlay,
    renderModels: st => rendered.push(st),
    invoke: async command => (command === 'get_model_status' ? status() : undefined),
    setOverlay: (target, open) => {
      const el = typeof target === 'string' ? overlay : target;
      el.hidden = !open;
      el.style.display = open ? 'flex' : 'none';
    },
  });
  vm.runInContext(snippet + '\nthis.checkModels = checkModels;', ctx);
  return { ctx, overlay, rendered };
}
const ok = { rel: 'a.bin', missing: false };
const miss = { rel: 'b.gguf', missing: true };

test('模型齐全时启动检查不弹任何窗口', async () => {
  const s = setup(() => [ok, ok]);
  await s.ctx.checkModels({ show: true });
  assert.equal(s.overlay.style.display, 'none');
  assert.equal(s.rendered.length, 0);
});

test('模型缺失时启动弹出下载面板，关闭后刷新不再重弹', async () => {
  const s = setup(() => [ok, miss]);
  await s.ctx.checkModels({ show: true });
  assert.equal(s.overlay.style.display, 'flex');
  s.overlay.style.display = 'none'; // 稍后再说
  await s.ctx.checkModels();
  assert.equal(s.overlay.style.display, 'none');
});

test('后端未就绪返回空列表时不判定、不弹窗', async () => {
  const s = setup(() => []);
  assert.equal(await s.ctx.checkModels({ show: true }), null);
  assert.equal(s.overlay.style.display, 'none');
});
