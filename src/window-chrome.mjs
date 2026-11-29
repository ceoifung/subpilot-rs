// Keep native window actions separate from media and subtitle state.
export function attachWindowChrome({ root, host, nativeWindow, onError }) {
  const minimize = root.getElementById('windowMinimize');
  const maximize = root.getElementById('windowMaximize');
  const close = root.getElementById('windowClose');
  let revision = 0, disposed = false, resizeTimer;
  const onKey = event => {
    if (event.key === 'Tab') root.documentElement.dataset.keyboardFocus = 'true';
  };
  const onPointer = () => { root.documentElement.dataset.keyboardFocus = 'false'; };
  root.addEventListener('keydown', onKey, true);
  root.addEventListener('pointerdown', onPointer, true);
  async function refresh() {
    const current = ++revision;
    try {
      const maximized = await nativeWindow.isMaximized();
      if (disposed || current !== revision) return;
      maximize.dataset.maximized = String(maximized);
      const label = maximized ? '还原' : '最大化';
      maximize.setAttribute('aria-label', label);
      maximize.title = label;
    } catch (error) { if (!disposed) onError(error); }
  }
  function action(button, operation) {
    return async () => {
      if (button.disabled || disposed) return;
      button.disabled = true;
      try { await operation(); }
      catch (error) { if (!disposed) onError(error); }
      finally { button.disabled = false; }
    };
  }
  const onMinimize = action(minimize, () => nativeWindow.minimize());
  const onMaximize = action(maximize, async () => { await nativeWindow.toggleMaximize(); await refresh(); });
  const onClose = action(close, () => nativeWindow.close());
  const onResize = () => {
    host.clearTimeout(resizeTimer);
    resizeTimer = host.setTimeout(refresh, 80);
  };
  minimize.addEventListener('click', onMinimize);
  maximize.addEventListener('click', onMaximize);
  close.addEventListener('click', onClose);
  host.addEventListener('resize', onResize);
  void refresh();
  return () => {
    disposed = true;
    revision++;
    host.clearTimeout(resizeTimer);
    minimize.removeEventListener('click', onMinimize);
    maximize.removeEventListener('click', onMaximize);
    close.removeEventListener('click', onClose);
    host.removeEventListener('resize', onResize);
    root.removeEventListener('keydown', onKey, true);
    root.removeEventListener('pointerdown', onPointer, true);
  };
}
