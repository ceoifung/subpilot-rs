import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prepareEnvironment } from '../scripts/desktop.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'subpilot-env-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = relative => { const target = path.join(root, relative); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, ''); return target; };
  file('.local-tools/libclang/clang/native/libclang.dll');
  return { root, file, env: { ProgramFiles: path.join(root, 'programs'), USERPROFILE: root, CUDAARCHS: '89' } };
}
test('CPU 源码启动发现本地 libclang，不需要也不选择 CUDA', t => {
  const { root, env } = fixture(t), result = prepareEnvironment('cpu', env, root, 'win32');
  assert.equal(result.LIBCLANG_PATH, path.join(root, '.local-tools/libclang/clang/native'));
  assert.equal(result.CUDA_PATH, undefined);
  assert.equal(env.LIBCLANG_PATH, undefined, '不修改调用者或系统环境');
});
test('GPU 入口选择最新安装的 CUDA 并只给子进程补 PATH', t => {
  const { root, env, file } = fixture(t);
  file('programs/NVIDIA GPU Computing Toolkit/CUDA/v12.9/bin/nvcc.exe');
  file('programs/NVIDIA GPU Computing Toolkit/CUDA/v12.10/bin/nvcc.exe');
  const result = prepareEnvironment('gpu', { ...env, Path: 'original-path' }, root, 'win32');
  assert.equal(result.CUDA_PATH, path.join(env.ProgramFiles, 'NVIDIA GPU Computing Toolkit/CUDA/v12.10'));
  assert.ok(result.Path.endsWith(`${path.delimiter}original-path`));
});
test('显式 CUDA 选择优先于自动发现，错误的 libclang 配置会明确报错', t => {
  const { root, env, file } = fixture(t);
  file('chosen/bin/nvcc.exe');
  const chosen = path.join(root, 'chosen');
  assert.equal(prepareEnvironment('gpu', { ...env, SUBPILOT_CUDA_DIR: chosen }, root, 'win32').CUDA_PATH, chosen);
  assert.throws(() => prepareEnvironment('cpu', { ...env, LIBCLANG_PATH: path.join(root, 'missing') }, root, 'win32'), /LIBCLANG_PATH/);
});
test('未安装 CUDA 时 CPU 入口正常，GPU 入口给出可执行的提示', t => {
  const { root, env } = fixture(t);
  assert.doesNotThrow(() => prepareEnvironment('cpu', env, root, 'win32'));
  assert.throws(() => prepareEnvironment('gpu', env, root, 'win32'), /dev:cpu/);
});
