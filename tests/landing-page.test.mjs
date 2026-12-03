import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(root, 'scripts/generate-landing-page.mjs');

function generateLandingPage({ version = '0.2.2', tag = `v${version}`, repo = 'ceoifung/subpilot-rs', date = '2026-12-03', template } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'subpilot-landing-'));
  const out = path.join(dir, 'index.html');
  const args = [script, '--version', version, '--tag', tag, '--repo', repo, '--date', date, '--out', out];
  if (template) args.push('--template', template);
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return { html: readFileSync(out, 'utf8'), out };
}

test('landing page replaces every placeholder with release metadata', () => {
  const { html } = generateLandingPage();
  assert.doesNotMatch(html, /\{\{[A-Z0-9_]+\}\}/);
  assert.match(html, /data-tag="v0\.2\.2"/);
  assert.match(html, /<strong>0\.2\.2<\/strong>/);
  assert.match(html, /2026-12-03/);
  assert.match(html, /github\.com\/ceoifung\/subpilot-rs/);
});

test('download links target tag-specific release assets', () => {
  const { html } = generateLandingPage();
  const assets = [
    'SubPilot-0.2.2-windows-x86_64-cpu-setup.exe',
    'SubPilot-0.2.2-windows-x86_64-gpu-setup.exe',
    'SubPilot_0.2.2_amd64-cpu.deb',
    'SubPilot_0.2.2_amd64-cpu.AppImage',
    'SubPilot_0.2.2_amd64-gpu.deb',
    'SubPilot_0.2.2_amd64-gpu.AppImage',
  ];
  for (const asset of assets) {
    assert.ok(
      html.includes(`/releases/download/v0.2.2/${asset}`),
      `missing download link for ${asset}`,
    );
  }
});

test('landing page keeps bilingual switch and non-commercial notice', () => {
  const { html } = generateLandingPage();
  assert.match(html, /id="langToggle"/);
  assert.match(html, /const dict = \{[\s\S]*zh: \{[\s\S]*en: \{/);
  assert.match(html, /CC BY-NC-SA 4\.0 · 仅限非商业使用/);
});

test('repository navigation uses an accessible GitHub icon', () => {
  const { html } = generateLandingPage();
  const link = html.match(/<a class="github-link"[\s\S]*?<\/a>/)?.[0];
  assert.ok(link, 'missing GitHub navigation link');
  assert.match(link, /aria-label="GitHub"/);
  assert.match(link, /<svg[^>]*aria-hidden="true"/);
  assert.doesNotMatch(link, />\s*GitHub\s*<\/a>/);
});

test('landing page leads with the SubPilot brand motto', () => {
  const { html } = generateLandingPage();
  assert.match(html, /<h1>闻弦歌，<br>知雅意<\/h1>/);
  assert.match(html, /<title>闻弦歌，知雅意 — SubPilot/);
  assert.match(html, /播放视频时自动识别对白并生成双语字幕/);
  assert.match(html, /SubPilot recognizes dialogue and brings original and translated subtitles together/);
  assert.match(html, /批量导出双语 SRT/);
  assert.match(html, /Batch bilingual SRT export/);
  assert.doesNotMatch(html, /无需 Python|no Python|Whisper \+ Qwen3|CUDA Toolkit|CUDA Runtime/i);
});

test('unknown placeholders fail the generation instead of leaking into the site', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'subpilot-landing-template-'));
  const template = path.join(dir, 'template.html');
  writeFileSync(template, '<p>{{VERSION}} {{UNKNOWN_FIELD}}</p>', 'utf8');
  const out = path.join(dir, 'index.html');
  const result = spawnSync(
    process.execPath,
    [script, '--version', '0.2.2', '--template', template, '--out', out],
    { encoding: 'utf8' },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /UNKNOWN_FIELD/);
});
