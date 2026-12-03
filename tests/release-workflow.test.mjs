import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const workflow = fs.readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
const manifestScript = fs.readFileSync(new URL('../scripts/generate-update-manifest.mjs', import.meta.url), 'utf8');
const desktop = fs.readFileSync(new URL('../scripts/desktop.mjs', import.meta.url), 'utf8');

test('四路构建矩阵：Windows/Linux × CPU/GPU', () => {
  const blocks = workflow.match(/os: (windows-2022|ubuntu-22\.04)[\s\S]*?variant: (cpu|gpu)/g) || [];
  assert.equal(blocks.length, 4, `期望 4 路构建，实际 ${blocks.length}`);
  assert.ok(workflow.includes('windows-2022') && workflow.includes('ubuntu-22.04'));
});

test('单一汇总发布任务，等四路全成功后再发布', () => {
  assert.ok(/needs: build/.test(workflow), 'publish 必须依赖 build');
  assert.ok(/pattern: bundle-\*/.test(workflow), '应汇总所有构建产物');
  assert.ok(/merge-multiple: true/.test(workflow));
});

test('私钥仅来自 GitHub Secrets，不进源码或 payload', () => {
  assert.ok(workflow.includes('secrets.TAURI_SIGNING_PRIVATE_KEY'), '私钥应来自 Secret');
  assert.ok(workflow.includes('TAURI_SIGNING_PRIVATE_KEY_PASSWORD'), '密码应来自 Secret');
  assert.ok(!/TAURI_SIGNING_PRIVATE_KEY:\s*['"]dW50/.test(workflow), '不得把私钥明文写进 workflow');
});

test('发布任务生成并上传两份清单', () => {
  assert.ok(workflow.includes('generate-update-manifest.mjs'));
  assert.ok(workflow.includes('manifests/latest-cpu.json'));
  assert.ok(workflow.includes('manifests/latest-gpu.json'));
});

test('Windows NSIS 安装包 + 更新包，Linux .deb + AppImage', () => {
  assert.ok(workflow.includes('setup.exe'), '缺少 NSIS 安装包');
  assert.ok(workflow.includes('.nsis.zip'), '缺少 Windows 更新包');
  assert.ok(workflow.includes('.deb'), '缺少 .deb');
  assert.ok(workflow.includes('.AppImage.tar.gz'), '缺少 Linux 更新包');
});

test('CPU/GPU 各 embedding 自己的 endpoint', () => {
  assert.ok(desktop.includes('updater.${mode}.json'), '构建时未按变体选 endpoint 配置');
  assert.ok(fs.existsSync(new URL('../src-tauri/updater.cpu.json', import.meta.url)));
  assert.ok(fs.existsSync(new URL('../src-tauri/updater.gpu.json', import.meta.url)));
  const cpu = fs.readFileSync(new URL('../src-tauri/updater.cpu.json', import.meta.url), 'utf8');
  const gpu = fs.readFileSync(new URL('../src-tauri/updater.gpu.json', import.meta.url), 'utf8');
  assert.ok(cpu.includes('latest-cpu.json'));
  assert.ok(gpu.includes('latest-gpu.json'));
});

test('更新产物仅在发布构建开启，避免本地缺密钥构建失败', () => {
  assert.ok(desktop.includes('SUBPILOT_RELEASE_BUILD'), 'desktop.mjs 未检查发布标志');
  assert.ok(workflow.includes("SUBPILOT_RELEASE_BUILD: '1'"), 'CI 未设置发布标志');
});

test('清单生成器内联签名内容而非路径', () => {
  assert.ok(/readFileSync\(path\.join\(assetsDir, sigFile\), 'utf8'\)/.test(manifestScript), '签名应读取内容');
  assert.ok(!/signature:\s*sigFile/.test(manifestScript), 'signature 不应是文件名');
  assert.ok(manifestScript.includes("['cpu', 'gpu']"), '应为 CPU/GPU 各生成清单');
});
