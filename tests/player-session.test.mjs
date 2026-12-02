import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

// 执行真实前端函数，IPC/DOM仅作桩，不启动浏览器或应用。
const source = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
function sessionSetup() {
  const elements = new Map();
  const $ = id => {
    if (!elements.has(id)) elements.set(id, { value: '', style: {}, classList: { add() {} } });
    return elements.get(id);
  };
  const calls = [], attached = [];
  const ctx = {
    mediaSession: 100, subtitleActive: true, streamInfo: null, sourceAbort: null, AbortController,
    player: { reset() {}, play() {} }, destroyHls() {}, hideLoading() {}, stallRetries: 0,
    video: { dataset: {}, removeAttribute() {}, load() {}, set src(value) { attached.push(value); } },
    lastSubKey: '', subOrig: { style: {} }, subZh: { style: {} }, statusText: {}, $, settings: { ask_language: true },
    addToPlaylist: async () => {}, attachRemoteSource: value => attached.push(value),
    invoke: async (command, args) => { calls.push({ command, ...args }); return `media:${args.path}`; },
  };
  ctx.playerInvoke = async (command, args = {}) => { calls.push({ command, ...args, sessionId: ctx.mediaSession }); return 'ok'; };
  vm.createContext(ctx);
  vm.runInContext(source.slice(source.indexOf('async function loadVideo(path)'), source.indexOf('// 普通直链')), ctx);
  return { ctx, calls, attached };
}
test('旧get_media_url迟到不能覆盖新视频，且旧会话不启动引擎', async () => {
  const s = sessionSetup(); let resolveOld;
  s.ctx.invoke = async (_command, { path }) => path === 'old.mp4'
    ? new Promise(resolve => { resolveOld = resolve; }) : 'media:new';
  const old = s.ctx.loadVideo('old.mp4'); await tick();
  await s.ctx.loadVideo('new.mp4'); resolveOld('media:old'); await old;
  assert.deepEqual(s.attached, ['media:new']);
  assert.equal(s.calls.filter(x => x.command === 'stop_subtitle_engine').length, 2);
  const starts = s.calls.filter(x => x.command === 'start_subtitle_engine');
  assert.equal(starts.length, 1);
  assert.equal(starts[0].videoPath, 'new.mp4');
});
test('打开视频不弹语言选择（即使旧配置ask_language=true），直接按字幕设置语言启动', async () => {
  const s = sessionSetup();
  s.ctx.$('langSelect').value = 'en';
  s.ctx.$('targetSelect').value = '简体中文';
  await s.ctx.loadVideo('a.mp4');
  assert.equal('askLanguages' in s.ctx, false);
  const start = s.calls.find(x => x.command === 'start_subtitle_engine');
  assert.equal(start.language, 'en');
  assert.equal(start.target, '简体中文');
  assert.equal(s.ctx.subtitleActive, true);
});
test('原生HLS重定向主清单按最终URL解析，ENDLIST点播和直播分别分类', async () => {
  const reports = [], urls = [];
  const ctx = {
    mediaSession: 1, URL, reportStreamInfo: info => reports.push(info),
    fetch: async url => {
      urls.push(url);
      return { ok: true, url: 'https://cdn.example/media/master.m3u8', text: async () => urls.length === 1
        ? '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nvod/index.m3u8\n'
        : '#EXTM3U\n#EXTINF:9.333333,\na.ts\n#EXTINF:2.666667,\nb.ts\n#EXT-X-ENDLIST\n' };
    },
  };
  vm.createContext(ctx);
  vm.runInContext(source.slice(source.indexOf('async function inspectNativeHls'), source.indexOf('async function attachRemoteSource')), ctx);
  await ctx.inspectNativeHls('https://origin.example/start', 1, { aborted: false });
  assert.equal(urls[1], 'https://cdn.example/media/vod/index.m3u8');
  assert.equal(reports[0].seekable, true); assert.equal(reports[0].duration, 12);
  ctx.fetch = async () => ({ ok: true, text: async () => '#EXTM3U\n#EXTINF:6,\na.ts\n' });
  await ctx.inspectNativeHls('https://cdn.example/live', 1, { aborted: false });
  assert.equal(reports[1].seekable, false); assert.equal(reports[1].duration, 0);
});

test('原生全屏按钮保持状态，焦点在按钮上时Escape仍能退出', async () => {
  const classes = new Set(), handlers = {}, elements = new Map();
  const $ = id => {
    if (!elements.has(id)) elements.set(id, { attrs: {}, addEventListener(name, fn) { handlers[id + ':' + name] = fn; }, setAttribute(k, v) { this.attrs[k] = v; } });
    return elements.get(id);
  };
  let enabled = false, calls = 0;
  const document = { querySelector() { return { addEventListener() {} }; }, body: { classList: {
    toggle(k, v) { if (v) classes.add(k); else classes.delete(k); }, contains(k) { return classes.has(k); },
  } }, addEventListener(name, fn) { handlers[name] = fn; } };
  const ctx = vm.createContext({ $, document, video: { addEventListener() {} }, statusText: {}, invoke: async command => {
    assert.equal(command, 'toggle_fullscreen'); calls++; enabled = !enabled; return enabled;
  } });
  const fullscreen = source.slice(source.indexOf('async function toggleFullscreen()'), source.indexOf("$('splashOpen').addEventListener"));
  const keyboard = source.slice(source.indexOf("document.addEventListener('keydown', e => {"), source.indexOf('// ===== 播放列表'));
  vm.runInContext(fullscreen + keyboard, ctx);
  await handlers['btnFullscreen:click']();
  assert.equal(classes.has('player-fullscreen'), true);
  assert.equal($('btnFullscreen').attrs['aria-label'], '退出全屏');
  let prevented = false;
  handlers.keydown({ code: 'Escape', target: { closest() { return {}; } }, preventDefault() { prevented = true; } });
  await tick();
  assert.equal(prevented, true);
  assert.equal(calls, 2);
  assert.equal(classes.has('player-fullscreen'), false);
  let opened = false; $('btnOpen').click = () => { opened = true; };
  handlers.keydown({ ctrlKey: true, code: 'KeyO', target: { closest() { return {}; } }, preventDefault() {} });
  assert.equal(opened, true);
});

test('单击画面暂停/继续，双击只全屏不切换播放', async () => {
  const handlers = {};
  let toggles = 0, fullscreen = 0;
  const video = { src: 'media:a', currentSrc: 'media:a', addEventListener(name, fn) { handlers[name] = fn; } };
  const $ = () => ({ addEventListener() {}, setAttribute() {} });
  const ctx = vm.createContext({ $, video, setTimeout, clearTimeout, statusText: {},
    document: { body: { classList: { toggle() {} } } },
    player: { toggle() { toggles++; } },
    invoke: async () => { fullscreen++; return true; } });
  vm.runInContext(source.slice(source.indexOf('async function toggleFullscreen()'), source.indexOf("document.querySelector('.tools-menu')")), ctx);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  handlers.click(); await wait(260);
  assert.equal(toggles, 1);
  handlers.click(); handlers.click(); handlers.dblclick(); await wait(260);
  assert.equal(toggles, 1);
  assert.equal(fullscreen, 1);
  video.src = ''; video.currentSrc = '';
  handlers.click(); await wait(260);
  assert.equal(toggles, 1); // 未加载视频时单击无效
});
