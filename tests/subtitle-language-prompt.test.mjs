import test from 'node:test';
import assert from 'node:assert/strict';
import { isOverlayOpen } from '../src/composables/useOverlays.ts';
import {
  requestSubtitleLanguageChoice,
  resolveSubtitleLanguageChoice,
  resetSubtitleLanguagePromptForTest,
  subtitleLanguagePrompt,
} from '../src/composables/useSubtitleLanguagePrompt.ts';

test('语言提示使用已保存值预填，并将确认选择传回加载流程', async () => {
  resetSubtitleLanguagePromptForTest();
  const pending = requestSubtitleLanguageChoice('ja', 'English');
  assert.equal(isOverlayOpen('languagePromptOverlay'), true);
  assert.equal(subtitleLanguagePrompt.source, 'ja');
  assert.equal(subtitleLanguagePrompt.target, 'English');
  resolveSubtitleLanguageChoice({ source: 'en', target: '简体中文' });
  assert.deepEqual(await pending, { source: 'en', target: '简体中文' });
  assert.equal(isOverlayOpen('languagePromptOverlay'), false);
});

test('取消或被后续视频请求替代时返回空选择', async () => {
  resetSubtitleLanguagePromptForTest();
  const cancelled = requestSubtitleLanguageChoice('', '简体中文');
  resolveSubtitleLanguageChoice(null);
  assert.equal(await cancelled, null);

  const superseded = requestSubtitleLanguageChoice('ja', 'English');
  const latest = requestSubtitleLanguageChoice('en', '繁體中文');
  assert.equal(await superseded, null);
  resolveSubtitleLanguageChoice({ source: 'en', target: '繁體中文' });
  assert.deepEqual(await latest, { source: 'en', target: '繁體中文' });
});
