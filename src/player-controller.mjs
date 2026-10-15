// 播放意图与媒体暂时暂停分开记录，异步 seek 只允许当前请求恢复播放。
export class PlayerController {
  constructor(video, { processing = () => {}, notify = () => {}, freeze = () => {}, thaw = () => {} } = {}) {
    Object.assign(this, { video, processing, notify, freeze, thaw });
    this.dragging = false;
    this.wantPlay = false;
    this.pending = null;
    this.frameId = null;
    this.serial = 0;
    video.addEventListener('seeked', () => this.complete());
    video.addEventListener('loadeddata', () => this.complete());
    video.addEventListener('canplay', () => this.complete());
  }
  range() {
    const { duration, seekable } = this.video;
    if (!this.live && Number.isFinite(duration) && duration > 0) return [0, duration];
    if (seekable?.length) return [seekable.start(0), seekable.end(seekable.length - 1)];
    return null;
  }
  play() {
    this.wantPlay = true;
    if (!this.dragging && (!this.pending || this.pending.settled) && !this.video.seeking) this.video.play().catch(() => {});
  }
  pause() { this.wantPlay = false; this.video.pause(); }
  toggle() { if (this.wantPlay || !this.video.paused) this.pause(); else this.play(); }
  beginDrag() {
    if (this.dragging) return;
    // 尚未结束的 seek 保留原播放意图，不能从临时 paused 推导用户意图。
    if (!this.pending) this.wantPlay = !this.video.paused;
    this.dragging = true;
    this.video.pause();
    this.processing(true);
  }
  endDrag(target = null) {
    if (!this.dragging) return;
    this.dragging = false;
    this.processing(false);
    if (target !== null) this.seek(target);
    else { this.complete(); if (!this.pending && this.wantPlay) this.play(); }
  }
  seek(target) {
    const range = this.range();
    if (!range || !Number.isFinite(target)) return;
    target = Math.max(range[0], Math.min(target, range[1]));
    if (this.pending && Math.abs(this.pending.target - target) < 0.001) return;
    if (!this.pending && !this.video.seeking && Math.abs(this.video.currentTime - target) < 0.001) {
      if (this.wantPlay && !this.dragging) this.play();
      return;
    }
    if (!this.pending && !this.dragging) this.wantPlay = this.wantPlay || !this.video.paused;
    this.cancelFrame();
    const id = ++this.serial;
    this.pending = { id, target, settled: false, frame: false };
    this.freeze();
    this.video.pause();
    // 回调在设置 currentTime 前注册；旧位置帧不会结束本次画面冻结。
    this.watchFrame(id);
    this.video.currentTime = target;
    this.notify(target);
    if (!this.video.seeking) this.complete();
  }
  watchFrame(id) {
    if (!this.video.requestVideoFrameCallback) return;
    this.frameId = this.video.requestVideoFrameCallback((_now, info) => {
      this.frameId = null;
      const p = this.pending;
      if (!p || p.id !== id) return;
      p.frame = Math.abs(info.mediaTime - p.target) <= 0.5;
      if (p.frame && p.settled) this.finish();
      else this.watchFrame(id);
    });
  }
  complete() {
    const p = this.pending;
    if (!p || this.video.seeking || Math.abs(this.video.currentTime - p.target) > 0.5) return;
    p.settled = true;
    // seeked 后可恢复解码；冻结帧等目标媒体帧送达后才移除。
    if (this.wantPlay && !this.dragging) this.video.play().catch(() => {});
    if (p.frame || !this.video.requestVideoFrameCallback || this.video.readyState < 2) {
      if (this.video.readyState >= 2) this.finish();
    }
  }
  finish() {
    this.pending = null;
    this.cancelFrame();
    this.thaw();
    if (this.wantPlay && !this.dragging && !this.video.seeking && this.video.paused) this.play();
  }
  cancelFrame() {
    if (this.frameId !== null) this.video.cancelVideoFrameCallback?.(this.frameId);
    this.frameId = null;
  }
  reset() {
    ++this.serial;
    this.dragging = false;
    this.wantPlay = false;
    this.pending = null;
    this.cancelFrame();
    this.processing(false);
    this.thaw();
    this.video.pause();
  }
}
