import { reactive } from 'vue';
import { setOverlay } from './useOverlays.ts';

export interface SubtitleLanguageChoice {
  source: string;
  target: string;
}

export const subtitleLanguagePrompt = reactive({
  source: '',
  target: '简体中文',
});

let resolvePending: ((choice: SubtitleLanguageChoice | null) => void) | null = null;

export function requestSubtitleLanguageChoice(source: string, target: string): Promise<SubtitleLanguageChoice | null> {
  resolvePending?.(null);
  subtitleLanguagePrompt.source = source;
  subtitleLanguagePrompt.target = target;
  setOverlay('languagePromptOverlay', true);
  return new Promise(resolve => {
    resolvePending = resolve;
  });
}

export function resolveSubtitleLanguageChoice(choice: SubtitleLanguageChoice | null): void {
  const resolve = resolvePending;
  if (!resolve) return;
  resolvePending = null;
  setOverlay('languagePromptOverlay', false);
  resolve(choice);
}

export function resetSubtitleLanguagePromptForTest(): void {
  resolveSubtitleLanguageChoice(null);
  subtitleLanguagePrompt.source = '';
  subtitleLanguagePrompt.target = '简体中文';
}
