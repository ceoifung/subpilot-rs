// 只观测真实媒体和控件事件；不模拟seek，不替换播放器实现。
const style = document.createElement('style');
style.textContent = `
  body { display:flex; flex-direction:column; height:100vh; max-height:100vh; overflow:hidden; }
  #app { flex:1; min-height:0; height:auto; }
  #repro-tools { padding:8px 12px; display:flex; gap:16px; align-items:center; background:#202530; font-size:13px; }
  #repro-log { flex:0 0 110px; overflow:auto; padding:8px 12px; margin:0; background:#10131a; font:12px/1.4 monospace; white-space:pre-wrap; }
  body.repro-old-overlay .video-loading { inset:0; max-width:none; padding:0; border-radius:0; flex-direction:column; background:rgba(0,0,0,0.55); }
`;
document.head.append(style);
const tools = document.createElement('div');
tools.id = 'repro-tools';
tools.innerHTML = '<strong>真实前端浏览器复现 · 无Rust/AI</strong><label><input id="reproOld" type="checkbox">旧全屏遮罩（对照）</label><button id="reproClear">清空记录</button><span id="reproState"></span>';
document.body.prepend(tools);
const log = document.createElement('pre');
log.id = 'repro-log';
log.setAttribute('aria-label', '播放诊断记录');
document.body.append(log);
const video = document.getElementById('video');
const loading = document.getElementById('videoLoading');
const area = document.getElementById('videoArea');
const frozen = document.querySelector('.seek-frame');
const state = document.getElementById('reproState');
const start = performance.now();
const records = [];
function record(event, extra = '') {
  records.push(`${((performance.now() - start) / 1000).toFixed(3)}s ${event} t=${video.currentTime.toFixed(3)} paused=${video.paused} seeking=${video.seeking} ${extra}`);
  if (records.length > 30) records.shift();
  log.textContent = records.join('\n');
  log.scrollTop = log.scrollHeight;
}
document.getElementById('reproOld').addEventListener('change', e => {
  document.body.classList.toggle('repro-old-overlay', e.target.checked);
  record('mode', e.target.checked ? '旧全屏遮罩' : '当前角落提示');
});
document.getElementById('reproClear').onclick = () => { records.length = 0; log.textContent = ''; };
for (const event of ['loadedmetadata', 'play', 'pause', 'seeking', 'seeked', 'waiting', 'playing', 'stalled', 'error']) {
  video.addEventListener(event, () => record(event));
}
for (const event of ['pointerdown', 'pointerup', 'input', 'change', 'pointercancel']) {
  document.getElementById('seekBar').addEventListener(event, () => record(`slider:${event}`));
}
new MutationObserver(() => {
  const rect = loading.getBoundingClientRect(), full = area.getBoundingClientRect();
  record('loading', `visible=${loading.classList.contains('show')} area=${(100 * rect.width * rect.height / (full.width * full.height)).toFixed(1)}%`);
}).observe(loading, { attributes: true, attributeFilter: ['class'] });
new MutationObserver(() => record('freeze', `visible=${frozen.classList.contains('show')}`))
  .observe(frozen, { attributes: true, attributeFilter: ['class'] });
let lastFrame = null, frameCount = 0, observingUntil = 0;
video.addEventListener('seeking', () => { observingUntil = performance.now() + 10000; lastFrame = null; frameCount = 0; });
function frame(now, info) {
  if (now < observingUntil && frameCount++ < 10) {
    record('frame', `media=${info.mediaTime.toFixed(3)} delta=${lastFrame === null ? '-' : (info.mediaTime - lastFrame).toFixed(3)} displayIn=${(info.expectedDisplayTime - now).toFixed(1)}ms`);
  }
  lastFrame = info.mediaTime;
  video.requestVideoFrameCallback(frame);
}
if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(frame);
setInterval(() => { state.textContent = `t=${video.currentTime.toFixed(2)} / ${Number.isFinite(video.duration) ? video.duration.toFixed(2) : '?'} · ${video.paused ? '暂停' : '播放'} · rVFC=${!!video.requestVideoFrameCallback}`; }, 250);
record('browser', navigator.userAgent);
