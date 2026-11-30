// 全屏播放控制栏自动隐藏：播放时鼠标静止超时后淡出，移动/悬停/暂停/按键时唤醒。
export const FULLSCREEN_HIDE_CLASS = 'fullscreen-controls-hidden';

export function attachFullscreenControls({
  root,
  body,
  shell,
  controls,
  video,
  delayMs = 2500,
  schedule = globalThis.setTimeout,
  cancel = globalThis.clearTimeout,
}) {
  let fullscreen = false;
  let hoveringControls = false;
  let dragging = false;
  let timer = null;

  const clearTimer = () => {
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
  };

  const setHidden = hidden => {
    body.classList.toggle(FULLSCREEN_HIDE_CLASS, Boolean(hidden));
  };

  const canAutoHide = () => fullscreen && !hoveringControls && !dragging && Boolean(video && !video.paused);

  const scheduleHide = () => {
    clearTimer();
    if (!canAutoHide()) return;
    timer = schedule(() => {
      timer = null;
      if (canAutoHide()) setHidden(true);
    }, delayMs);
  };

  const reveal = () => {
    if (!fullscreen) return;
    setHidden(false);
    scheduleHide();
  };

  const setFullscreen = enabled => {
    fullscreen = Boolean(enabled);
    clearTimer();
    if (!fullscreen) {
      hoveringControls = false;
      dragging = false;
      setHidden(false);
      return;
    }
    setHidden(false);
    scheduleHide();
  };

  shell?.addEventListener('pointermove', reveal);
  shell?.addEventListener('mousemove', reveal);
  shell?.addEventListener('pointerdown', reveal);
  root?.addEventListener('keydown', e => {
    if (!fullscreen) return;
    if (e.code === 'Space' || e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'ArrowUp' || e.code === 'ArrowDown') {
      reveal();
    }
  });

  controls?.addEventListener('pointerenter', () => {
    hoveringControls = true;
    clearTimer();
    if (fullscreen) setHidden(false);
  });
  controls?.addEventListener('pointerleave', () => {
    hoveringControls = false;
    scheduleHide();
  });
  controls?.addEventListener('pointerdown', () => {
    dragging = true;
    clearTimer();
    if (fullscreen) setHidden(false);
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    scheduleHide();
  };
  shell?.addEventListener('pointerup', endDrag);
  shell?.addEventListener('pointercancel', endDrag);

  video?.addEventListener('play', () => {
    if (fullscreen) scheduleHide();
  });
  video?.addEventListener('pause', () => {
    clearTimer();
    if (fullscreen) setHidden(false);
  });
  video?.addEventListener('ended', () => {
    clearTimer();
    if (fullscreen) setHidden(false);
  });

  return {
    setFullscreen,
    reveal,
    dispose() {
      clearTimer();
      setHidden(false);
    },
  };
}
