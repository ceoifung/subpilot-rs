import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../src/components/dialogs/', import.meta.url);
const shell = fs.readFileSync(new URL('DialogShell.vue', root), 'utf8');
const css = fs.readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const dialogs = [
  'SubtitleSettings.vue',
  'SubtitleLanguagePrompt.vue',
  'InferenceSettings.vue',
  'BatchPanel.vue',
  'ModelDownloadPanel.vue',
].map(file => fs.readFileSync(new URL(file, root), 'utf8'));

test('应用弹窗统一使用公共外壳提供的标题、内容和操作区', () => {
  assert.match(shell, /class="batch-head"/);
  assert.match(shell, /class="dialog-shell__body"/);
  assert.match(shell, /<footer class="batch-actions">/);
  for (const dialog of dialogs) {
    assert.match(dialog, /import DialogShell from '\.\/DialogShell\.vue'/);
    assert.match(dialog, /<DialogShell[\s\S]*?#actions/);
    assert.doesNotMatch(dialog, /<section class="batch-panel/);
    assert.doesNotMatch(dialog, /<div class="batch-actions">/);
  }
});

test('公共弹窗固定标题和底部操作区，内容区独立滚动', () => {
  assert.match(css, /\.dialog-shell__body\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto/s);
  assert.match(css, /\.dialog-shell__body\s*\{[^}]*scrollbar-width:\s*none;/s);
  assert.match(css, /\.dialog-shell__body::-webkit-scrollbar\s*\{\s*display:\s*none;/);
  assert.match(css, /\.batch-actions\s*\{[^}]*flex:\s*0 0 auto;[^}]*border-top:\s*1px solid var\(--border-subtle\)/s);
  assert.match(css, /\.subtitle-settings \.batch-actions\s*\{\s*padding:\s*16px 24px;/);
});
