import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

test('更新资产为安装包 + 同名签名（Tauri v2），不再依赖 v1 归档', () => {
  assert.ok(workflow.includes('SubPilot-$env:VERSION-windows-x86_64-$env:VARIANT-setup.exe'));
  assert.ok(workflow.includes('Copy-Item $sig.FullName "$out/$asset.sig"'), 'Windows 安装包签名未收集');
  assert.ok(workflow.includes('.deb'), '缺少 .deb');
  assert.ok(workflow.includes('SubPilot_${VERSION}_amd64-${VARIANT}.AppImage'));
  assert.ok(workflow.includes('cp "$appimage.sig" "$out/$asset.sig"'), 'Linux 安装包签名未收集');
  const commands = workflow.split('\n').filter(line => !line.trimStart().startsWith('#')).join('\n');
  assert.ok(!commands.includes('.nsis.zip'), '不应再查找 Tauri v1 风格的 .nsis.zip');
  assert.ok(!commands.includes('.AppImage.tar.gz'), '不应再查找 Tauri v1 风格的 .AppImage.tar.gz');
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

test('清单从安装包 + .sig 生成，CPU/GPU 互不串版', () => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'subpilot-manifest-'));
  const assets = path.join(dir, 'assets');
  const out = path.join(dir, 'manifests');
  fs.mkdirSync(assets);
  const names = [];
  for (const variant of ['cpu', 'gpu']) {
    names.push(
      `SubPilot-0.2.2-windows-x86_64-${variant}-setup.exe`,
      `SubPilot-0.2.2-windows-x86_64-${variant}-setup.exe.sig`,
      `SubPilot_0.2.2_amd64-${variant}.AppImage`,
      `SubPilot_0.2.2_amd64-${variant}.AppImage.sig`,
    );
  }
  names.push('SubPilot_0.2.2_amd64-cpu.deb');
  for (const name of names) {
    fs.writeFileSync(path.join(assets, name), name.endsWith('.sig') ? `SIG-${name}` : 'binary');
  }

  const result = spawnSync(process.execPath, [
    fileURLToPath(new URL('../scripts/generate-update-manifest.mjs', import.meta.url)),
    '--version', '0.2.2',
    '--tag', 'v0.2.2',
    '--repo', 'ceoifung/subpilot-rs',
    '--assets-dir', assets,
    '--out-dir', out,
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);

  for (const variant of ['cpu', 'gpu']) {
    const manifest = JSON.parse(fs.readFileSync(path.join(out, `latest-${variant}.json`), 'utf8'));
    assert.equal(manifest.version, '0.2.2');
    assert.deepEqual(Object.keys(manifest.platforms).sort(), ['linux-x86_64', 'windows-x86_64']);
    const win = manifest.platforms['windows-x86_64'];
    const linux = manifest.platforms['linux-x86_64'];
    assert.equal(win.signature, `SIG-SubPilot-0.2.2-windows-x86_64-${variant}-setup.exe.sig`);
    assert.equal(linux.signature, `SIG-SubPilot_0.2.2_amd64-${variant}.AppImage.sig`);
    assert.ok(win.url.endsWith(`SubPilot-0.2.2-windows-x86_64-${variant}-setup.exe`));
    assert.ok(linux.url.endsWith(`SubPilot_0.2.2_amd64-${variant}.AppImage`));
  }
});

test('构建前准备 ffmpeg 与 Windows GPU CUDA 运行库资源', () => {
  const prep = workflow.indexOf('准备 ffmpeg / CUDA 运行库资源');
  const build = workflow.indexOf('Build and sign update artifacts');
  assert.ok(prep > 0 && prep < build, '资源准备必须在构建之前');
  assert.ok(workflow.includes('src-tauri/ffmpeg/bin/ffmpeg'), '缺少 Linux ffmpeg 拷贝');
  assert.ok(workflow.includes('ffmpeg-master-latest-win64-gpl.zip'), '缺少 Windows ffmpeg 下载');
  assert.ok(workflow.includes('cudart64_*.dll'), '缺少 cudart 运行库');
  assert.ok(workflow.includes('cublas64_*.dll'), '缺少 cublas 运行库');
  assert.ok(workflow.includes('cublasLt64_*.dll'), '缺少 cublasLt 运行库');
  assert.ok(workflow.includes('src-tauri/cuda/'), '缺少 CUDA 资源目录');
  const linuxDeps = workflow.match(/name: Install linux system deps[\s\S]*?\n      - name:/)?.[0] || '';
  assert.ok(/\bffmpeg\b/.test(linuxDeps), 'Linux 系统依赖未安装 ffmpeg，command -v 会取到空值');
});

test('Pages 产物名按 attempt 唯一，且部署步骤带重试', () => {
  // 重跑同一 run 的 pages job 会残留旧的 github-pages 产物，
  // 导致 deploy-pages 报 "Multiple artifacts named github-pages"。
  assert.ok(
    workflow.includes('name: github-pages-${{ github.run_attempt }}'),
    '上传产物名必须带 run_attempt，避免重跑时同名产物冲突'
  );
  const deployCount = (workflow.match(/uses: actions\/deploy-pages@v4/g) || []).length;
  assert.equal(deployCount, 2, 'deploy-pages 应有首次 + 重试两步');
  assert.ok(
    workflow.includes("if: steps.deployment.outcome == 'failure'"),
    '缺少部署失败后的重试条件'
  );
  assert.ok(
    (workflow.match(/artifact_name: github-pages-\$\{\{ github\.run_attempt \}\}/g) || []).length === 2,
    '两个 deploy 步骤都要用同一个唯一产物名'
  );
});
