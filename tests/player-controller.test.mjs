import test from 'node:test';
import assert from 'node:assert/strict';
import { PlayerController } from '../src/player-controller.mjs';

function setup(frames = true) {
  const events = new Map(), callbacks = new Map(), processing = [], targets = [];
  let currentTime = 10, next = 0;
  const v = {
    paused: false, seeking: false, duration: 312, readyState: 2, plays: 0,
    seekable: { length: 1, start: () => 100, end: () => 160 },
    addEventListener(name, f) { events.set(name, f); },
    get currentTime() { return currentTime; },
    set currentTime(t) { currentTime = t; this.seeking = true; },
    pause() { this.paused = true; },
    play() { this.paused = false; this.plays++; return Promise.resolve(); },
  };
  if (frames) {
    v.requestVideoFrameCallback = f => { callbacks.set(++next, f); return next; };
    v.cancelVideoFrameCallback = id => callbacks.delete(id);
  }
  let frozen = false;
  const p = new PlayerController(v, {
    processing: x => processing.push(x), notify: x => targets.push(x),
    freeze: () => { frozen = true; }, thaw: () => { frozen = false; },
  });
  const frame = t => { const [id, f] = callbacks.entries().next().value; callbacks.delete(id); f(0, { mediaTime: t }); };
  const settled = () => { v.seeking = false; events.get('seeked')(); };
  return { p, v, callbacks, processing, targets, frame, settled, frozen: () => frozen };
}

test('seek等待完成，旧帧不能揭开画面，目标帧才能揭开', () => {
  const s = setup(); s.p.seek(150);
  assert.equal(s.v.plays, 0);
  s.frame(10); assert.equal(s.frozen(), true);
  s.settled(); assert.equal(s.v.plays, 1); assert.equal(s.frozen(), true);
  s.frame(150); assert.equal(s.frozen(), false);
});
test('目标帧先到、seeked后到也可以正常结束', () => {
  const s = setup(); s.p.seek(80); s.frame(80);
  assert.equal(s.frozen(), true); s.settled(); assert.equal(s.frozen(), false);
});
test('目标帧之后又到旧帧，seeked不能误撤冻结画面', () => {
  const s = setup(); s.p.seek(80); s.frame(80); s.frame(10); s.settled();
  assert.equal(s.frozen(), true);
  s.frame(80); assert.equal(s.frozen(), false);
});
test('两次快速拖动保留最初的播放意图', () => {
  const s = setup(); s.p.beginDrag(); s.p.endDrag(80);
  s.p.beginDrag(); s.p.endDrag(180);
  s.settled(); assert.equal(s.v.paused, false); s.frame(180);
  assert.deepEqual(s.processing, [true, false, true, false]);
});
test('seek期间主动暂停不能被seeked重新播放', () => {
  const s = setup(); s.p.seek(80); s.p.pause(); s.settled(); s.frame(80);
  assert.equal(s.v.plays, 0); assert.equal(s.v.paused, true);
});
test('按下未改变位置，松开仍恢复处理和播放', () => {
  const s = setup(); s.p.beginDrag(); s.p.endDrag(10);
  assert.deepEqual(s.processing, [true, false]); assert.equal(s.v.paused, false);
});
test('取消/失焦恢复处理，不执行新跳转', () => {
  const s = setup(); s.p.beginDrag(); s.p.endDrag();
  assert.equal(s.p.dragging, false); assert.deepEqual(s.targets, []);
  assert.deepEqual(s.processing, [true, false]); assert.equal(s.v.paused, false);
});
test('暂停状态拖动后保持暂停', () => {
  const s = setup(); s.v.paused = true; s.p.beginDrag(); s.p.endDrag(80);
  s.settled(); s.frame(80); assert.equal(s.v.plays, 0);
});
test('暂停seek结束等待帧期间按播放，帧到达后恢复播放', () => {
  const s = setup(); s.v.paused = true; s.p.beginDrag(); s.p.endDrag(80);
  s.settled(); s.p.play(); s.frame(80);
  assert.equal(s.v.paused, false);
});
test('换源撤销旧帧回调，迟到的seeked不能恢复旧视频', () => {
  const s = setup(); s.p.seek(80); const stale = [...s.callbacks.values()][0];
  s.p.reset(); s.settled(); stale(0, { mediaTime: 80 });
  assert.equal(s.v.plays, 0); assert.equal(s.frozen(), false);
});
test('直播滑动窗口以seekable限制目标，Infinity不进入百分比计算', () => {
  const s = setup(); s.v.duration = Infinity;
  s.p.seek(999); assert.deepEqual(s.targets, [160]);
  s.p.reset(); s.v.duration = 312; s.p.live = true;
  s.p.seek(0); assert.equal(s.targets.at(-1), 100);
});
test('无媒体帧API的环境在seeked且有数据后回退', () => {
  const s = setup(false); s.p.seek(80); s.settled(); assert.equal(s.frozen(), false);
});
test('pointerup和change重复提交同一目标不会重复跳转', () => {
  const s = setup(); s.p.beginDrag(); s.p.endDrag(80); s.p.seek(80);
  assert.deepEqual(s.targets, [80]);
});
