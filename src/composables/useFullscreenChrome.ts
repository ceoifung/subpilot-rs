/**
 * 全屏模式下控制栏自动隐藏。
 * 状态是响应式的，App.vue 用 `:class` 绑定；这里只负责「何时隐藏」的判定，
 * 不再直接往 document.body 上 toggle class。
 */
import { reactive } from 'vue';

export const FULLSCREEN_HIDE_CLASS = 'fullscreen-controls-hidden';

export const fullscreenChrome = reactive({
  fullscreen: false,
  hidden: false,
});

export interface FullscreenEvents {
  reveal(): void;
  setFullscreen(enabled: boolean): void;
  dispose(): void;
}

interface FullscreenOptions {
  root: EventTarget | null;
  shell: EventTarget | null;
  controls: EventTarget | null;
  video: (EventTarget & { paused: boolean }) | null;
  delayMs?: number;
  schedule?: typeof setTimeout;
  cancel?: typeof clearTimeout;
}

/**
 * 把「播放中静止 2.5s 自动隐藏」的判定接到 store 上。
 * 传入的 root / shell / controls / video 是组件暴露的元素，可为 null（测试或未挂载）。
 */
export function attachFullscreenControls({
  root,
  shell,
  controls,
  video,
  delayMs = 2500,
  schedule = globalThis.setTimeout,
  cancel = globalThis.clearTimeout,
}: FullscreenOptions): FullscreenEvents {
  let hoveringControls = false;
  let dragging = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
  };

  const setHidden = (hidden: boolean) => {
    fullscreenChrome.hidden = Boolean(hidden);
  };

  const canAutoHide = () => fullscreenChrome.fullscreen && !hoveringControls && !dragging && Boolean(video && !video.paused);

  const scheduleHide = () => {
    clearTimer();
    if (!canAutoHide()) return;
    timer = schedule(() => {
      timer = null;
      if (canAutoHide()) setHidden(true);
    }, delayMs);
  };

  const reveal = () => {
    if (!fullscreenChrome.fullscreen) return;
    setHidden(false);
    scheduleHide();
  };

  const setFullscreen = (enabled: boolean) => {
    fullscreenChrome.fullscreen = Boolean(enabled);
    clearTimer();
    if (!fullscreenChrome.fullscreen) {
      hoveringControls = false;
      dragging = false;
      setHidden(false);
      return;
    }
    setHidden(false);
    scheduleHide();
  };

  const onReveal = () => reveal();
  const onKeydown = (event: Event) => {
    if (!fullscreenChrome.fullscreen) return;
    const code = (event as KeyboardEvent).code;
    if (code === 'Space' || code === 'ArrowLeft' || code === 'ArrowRight' || code === 'ArrowUp' || code === 'ArrowDown') {
      reveal();
    }
  };
  shell?.addEventListener('pointermove', onReveal);
  shell?.addEventListener('mousemove', onReveal);
  shell?.addEventListener('pointerdown', onReveal);
  root?.addEventListener('keydown', onKeydown);

  const onControlsEnter = () => {
    hoveringControls = true;
    clearTimer();
    if (fullscreenChrome.fullscreen) setHidden(false);
  };
  const onControlsLeave = () => {
    hoveringControls = false;
    scheduleHide();
  };
  const onControlsDown = () => {
    dragging = true;
    clearTimer();
    if (fullscreenChrome.fullscreen) setHidden(false);
  };
  controls?.addEventListener('pointerenter', onControlsEnter);
  controls?.addEventListener('pointerleave', onControlsLeave);
  controls?.addEventListener('pointerdown', onControlsDown);

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    scheduleHide();
  };
  shell?.addEventListener('pointerup', endDrag);
  shell?.addEventListener('pointercancel', endDrag);

  const onPlay = () => {
    if (fullscreenChrome.fullscreen) scheduleHide();
  };
  const onPause = () => {
    clearTimer();
    if (fullscreenChrome.fullscreen) setHidden(false);
  };
  video?.addEventListener('play', onPlay);
  video?.addEventListener('pause', onPause);
  video?.addEventListener('ended', onPause);

  return {
    reveal,
    setFullscreen,
    dispose() {
      clearTimer();
      setHidden(false);
      shell?.removeEventListener('pointermove', onReveal);
      shell?.removeEventListener('mousemove', onReveal);
      shell?.removeEventListener('pointerdown', onReveal);
      shell?.removeEventListener('pointerup', endDrag);
      shell?.removeEventListener('pointercancel', endDrag);
      root?.removeEventListener('keydown', onKeydown);
      controls?.removeEventListener('pointerenter', onControlsEnter);
      controls?.removeEventListener('pointerleave', onControlsLeave);
      controls?.removeEventListener('pointerdown', onControlsDown);
      video?.removeEventListener('play', onPlay);
      video?.removeEventListener('pause', onPause);
      video?.removeEventListener('ended', onPause);
    },
  };
}
