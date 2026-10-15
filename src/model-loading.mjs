// 复用底部处理进度。只显示真实加载阶段/已完成模型数，不推算模型内部百分比。
export class ModelLoadingIndicator {
  constructor(bar, text, progress) {
    this.bar = bar;
    this.text = text;
    this.progress = progress;
    this.ownsBar = false;
    this.readyAnnounced = false;
  }

  release() {
    this.bar.classList.remove('model-loading', 'model-load-error');
    if (this.ownsBar) {
      this.bar.style.setProperty('--progress', '0%');
      this.progress.setAttribute('aria-label', '处理进度');
      this.progress.setAttribute('aria-valuemax', '100');
      this.progress.setAttribute('aria-valuenow', '0');
      this.progress.setAttribute('aria-busy', 'false');
      this.progress.removeAttribute('aria-valuetext');
    }
    this.ownsBar = false;
  }

  // true表示本次轮询由模型状态占用底栏；hasTask表示已有字幕或批量任务接管。
  render(status, hasTask = false) {
    if (!status) return this.ownsBar; // 查询暂时失败时保留已知加载状态，不能误交还进度条。
    const load = status?.loading;
    if (!load) { this.release(); return false; }
    if (load.stage === 'ready') {
      this.release();
      if (!this.readyAnnounced && !hasTask) {
        const label = device => ({ cpu: 'CPU', gpu: 'GPU' }[device] || '未加载');
        this.text.textContent = `✓ ${load.message} · 识别${label(status.whisper)} / 翻译${label(status.translate)}`;
        this.bar.style.setProperty('--progress', '100%');
        this.progress.setAttribute('aria-label', '模型加载进度');
        this.progress.setAttribute('aria-valuenow', '100');
      }
      this.readyAnnounced = true;
      return false;
    }
    this.readyAnnounced = false;
    this.ownsBar = true;
    const busy = ['pending', 'preparing', 'whisper', 'translate'].includes(load.stage);
    const error = ['error', 'waiting_models'].includes(load.stage);
    this.bar.classList.toggle('model-loading', busy);
    this.bar.classList.toggle('model-load-error', error);
    const message = `${error ? '⚠ ' : ''}${load.message}`;
    if (this.text.textContent !== message) this.text.textContent = message;
    const total = Math.max(1, load.total || 2);
    const done = Math.min(total, Math.max(0, load.completed || 0));
    this.bar.style.setProperty('--progress', `${done / total * 100}%`);
    this.progress.setAttribute('aria-label', '模型加载进度');
    this.progress.setAttribute('aria-valuemax', String(total));
    this.progress.setAttribute('aria-valuenow', String(done));
    this.progress.setAttribute('aria-valuetext', `${load.message}，已完成${done}/${total}`);
    this.progress.setAttribute('aria-busy', String(busy));
    return true;
  }
}
