// 播放意图与媒体暂时暂停分开记录，异步 seek 只允许当前请求恢复播放。
// 纯逻辑：video 由播放会话注入，不依赖其他前端模块。

export interface PlayerControllerHooks {
  processing?(active: boolean): void;
  notify?(time: number): void;
  freeze?(): void;
  thaw?(): void;
}

interface PendingSeek {
  id: number;
  target: number;
  settled: boolean;
  frame: boolean;
}

type FrameCallback = (now: number, info: { mediaTime: number }) => void;

/** 播放器需要的 video 能力子集；便于测试传入轻量替身。 */
export interface PlayerVideoLike {
  readonly duration: number;
  readonly currentTime: number;
  readonly seeking: boolean;
  readonly paused: boolean;
  readonly readyState: number;
  readonly seekable: { length: number; start(index: number): number; end(index: number): number };
  play(): Promise<void> | void;
  pause(): void;
  addEventListener(type: string, listener: () => void): void;
  requestVideoFrameCallback?(callback: FrameCallback): number;
  cancelVideoFrameCallback?(handle: number): void;
}

export class PlayerController {
  video: PlayerVideoLike;
  processing: (active: boolean) => void;
  notify: (time: number) => void;
  freeze: () => void;
  thaw: () => void;
  dragging = false;
  wantPlay = false;
  /** 直播流不能用 duration 当作完整点播范围。 */
  live = false;
  pending: PendingSeek | null = null;
  frameId: number | null = null;
  serial = 0;

  constructor(video: PlayerVideoLike, hooks: PlayerControllerHooks = {}) {
    this.video = video;
    this.processing = hooks.processing ?? (() => {});
    this.notify = hooks.notify ?? (() => {});
    this.freeze = hooks.freeze ?? (() => {});
    this.thaw = hooks.thaw ?? (() => {});
    video.addEventListener('seeked', () => this.complete());
    video.addEventListener('loadeddata', () => this.complete());
    video.addEventListener('canplay', () => this.complete());
  }

  range(): [number, number] | null {
    const { duration, seekable } = this.video;
    if (!this.live && Number.isFinite(duration) && duration > 0) return [0, duration];
    if (seekable?.length) return [seekable.start(0), seekable.end(seekable.length - 1)];
    return null;
  }

  play(): void {
    this.wantPlay = true;
    if (!this.dragging && (!this.pending || this.pending.settled) && !this.video.seeking) {
      const started = this.video.play();
      if (started && typeof (started as Promise<void>).catch === 'function') (started as Promise<void>).catch(() => {});
    }
  }

  pause(): void {
    this.wantPlay = false;
    this.video.pause();
  }

  toggle(): void {
    if (this.wantPlay || !this.video.paused) this.pause();
    else this.play();
  }

  beginDrag(): void {
    if (this.dragging) return;
    // 尚未结束的 seek 保留原播放意图，不能从临时 paused 推导用户意图。
    if (!this.pending) this.wantPlay = !this.video.paused;
    this.dragging = true;
    this.video.pause();
    this.processing(true);
  }

  endDrag(target: number | null = null): void {
    if (!this.dragging) return;
    this.dragging = false;
    this.processing(false);
    if (target !== null) this.seek(target);
    else {
      this.complete();
      if (!this.pending && this.wantPlay) this.play();
    }
  }

  seek(target: number): void {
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
    (this.video as { currentTime: number }).currentTime = target;
    this.notify(target);
    if (!this.video.seeking) this.complete();
  }

  watchFrame(id: number): void {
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

  complete(): void {
    const p = this.pending;
    if (!p || this.video.seeking || Math.abs(this.video.currentTime - p.target) > 0.5) return;
    p.settled = true;
    // seeked 后可恢复解码；冻结帧等目标媒体帧送达后才移除。
    if (this.wantPlay && !this.dragging) this.play();
    if (p.frame || !this.video.requestVideoFrameCallback || this.video.readyState < 2) {
      if (this.video.readyState >= 2) this.finish();
    }
  }

  finish(): void {
    this.pending = null;
    this.cancelFrame();
    this.thaw();
    if (this.wantPlay && !this.dragging && !this.video.seeking && this.video.paused) this.play();
  }

  cancelFrame(): void {
    if (this.frameId !== null) this.video.cancelVideoFrameCallback?.(this.frameId);
    this.frameId = null;
  }

  reset(): void {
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
