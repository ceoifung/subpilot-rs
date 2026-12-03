import test from 'node:test';
import assert from 'node:assert/strict';
import { setTauriBridge } from '../src/platform/tauri.ts';
import { resetPlaybackSessionForTest, playbackSession } from '../src/composables/usePlaybackSession.ts';
import { resetPlayerViewForTest, playerView, mediaRefs } from '../src/composables/usePlayerView.ts';
import { settings, resetSettingsForTest } from '../src/composables/useSettings.ts';
import { resetSubtitleViewForTest } from '../src/composables/useSubtitles.ts';
import { resetRemoteSourceForTest, inspectNativeHls, configureRemoteSource } from '../src/composables/useRemoteSource.ts';
import { resetModelsForTest } from '../src/composables/useModelDownload.ts';
import { resetPlaylistSessionForTest } from '../src/composables/usePlaylistSession.ts';
import { overlays } from '../src/composables/useOverlays.ts';
import { resetStatusForTest, statusState } from '../src/composables/useStatus.ts';
import { installPlaybackSession, loadVideo } from '../src/composables/usePlayerSession.ts';

const tick = () => new Promise(resolve => setImmediate(resolve));

/** 最小 video 桩：只实现播放会话读写的成员。 */
function fakeVideo() {
  const listeners = new Map();
  return {
    dataset: {},
    paused: true,
    seeking: false,
    currentTime: 0,
    duration: 0,
    readyState: 0,
    videoWidth: 0,
    src: '',
    buffered: { length: 0 },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
    removeAttribute() { this.src = ''; },
    load() {},
    play() { this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; },
  };
}

function setup(handler) {
  resetPlaybackSessionForTest();
  resetPlayerViewForTest();
  resetSettingsForTest();
  resetSubtitleViewForTest();
  resetRemoteSourceForTest();
  resetModelsForTest();
  resetPlaylistSessionForTest();
  resetStatusForTest();
  overlays.languagePromptOverlay = false;
  const video = fakeVideo();
  mediaRefs.video = video;
  const calls = [];
  const bridge = {
    invoke: async (command, args) => {
      calls.push({ command, ...(args || {}) });
      return handler ? handler(command, args) : `media:${args?.path}`;
    },
    open: async () => null,
    save: async () => null,
    onDragDrop: async () => () => {},
  };
  setTauriBridge(bridge);
  installPlaybackSession();
  return { video, calls, bridge };
}

test('旧 get_media_url 迟到不能覆盖新视频，且旧会话不启动引擎', async () => {
  const s = setup();
  let resolveOld;
  setTauriBridge({
    invoke: async (command, args) => {
      s.calls.push({ command, ...(args || {}) });
      if (command === 'get_media_url') {
        return args.path === 'old.mp4'
          ? new Promise(resolve => { resolveOld = resolve; })
          : 'media:new';
      }
      return 'ok';
    },
    open: async () => null,
    save: async () => null,
    onDragDrop: async () => () => {},
  });
  const old = loadVideo('old.mp4');
  await tick();
  await loadVideo('new.mp4');
  resolveOld('media:old');
  await old;
  assert.equal(s.video.src, 'media:new');
  assert.equal(s.calls.filter(x => x.command === 'stop_subtitle_engine').length, 2);
  const starts = s.calls.filter(x => x.command === 'start_subtitle_engine');
  assert.equal(starts.length, 1);
  assert.equal(starts[0].videoPath, 'new.mp4');
});

test('关闭逐视频询问时直接用已保存语言启动字幕引擎', async () => {
  const s = setup();
  settings.source_lang = 'en';
  settings.target_lang = '简体中文';
  await loadVideo('a.mp4');
  const start = s.calls.find(x => x.command === 'start_subtitle_engine');
  assert.equal(start.language, 'en');
  assert.equal(start.target, '简体中文');
  assert.equal(playbackSession.subtitleActive, true);
});

test('每次换源都会递增会话编号并重启引擎', async () => {
  const s = setup();
  const first = playbackSession.sessionId;
  await loadVideo('keep-current.mp4');
  const second = playbackSession.sessionId;
  await loadVideo('next.mp4');
  assert.equal(second, first + 1);
  assert.equal(playbackSession.sessionId, second + 1);
  const starts = s.calls.filter(x => x.command === 'start_subtitle_engine');
  assert.equal(starts.length, 2);
  assert.equal(starts[1].videoPath, 'next.mp4');
});

test('原生 HLS 重定向主清单按最终 URL 解析，ENDLIST 点播和直播分别分类', async () => {
  const reports = [];
  const urls = [];
  resetRemoteSourceForTest();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    urls.push(url);
    return {
      ok: true,
      url: 'https://cdn.example/media/master.m3u8',
      text: async () => urls.length === 1
        ? '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nvod/index.m3u8\n'
        : '#EXTM3U\n#EXTINF:9.333333,\na.ts\n#EXTINF:2.666667,\nb.ts\n#EXT-X-ENDLIST\n',
    };
  };
  configureRemoteSource({ reportStreamInfo: info => reports.push(info) });
  try {
    await inspectNativeHls('https://origin.example/start', playbackSession.sessionId, { aborted: false });
    assert.equal(urls[1], 'https://cdn.example/media/vod/index.m3u8');
    assert.equal(reports[0].seekable, true);
    assert.equal(reports[0].duration, 12);

    globalThis.fetch = async () => ({ ok: true, text: async () => '#EXTM3U\n#EXTINF:6,\na.ts\n' });
    await inspectNativeHls('https://cdn.example/live', playbackSession.sessionId, { aborted: false });
    assert.equal(reports[1].seekable, false);
    assert.equal(reports[1].duration, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('加载新视频会清空字幕与进度展示', async () => {
  const s = setup();
  playerView.origText = '旧字幕';
  playerView.zhText = '旧译文';
  playerView.origVisible = true;
  playerView.zhVisible = true;
  playerView.seekValue = 500;
  await loadVideo('b.mp4');
  assert.equal(playerView.origText, '');
  assert.equal(playerView.zhText, '');
  assert.equal(playerView.origVisible, false);
  assert.equal(playerView.zhVisible, false);
  assert.equal(playerView.seekValue, 0);
  assert.equal(playerView.hasVideo, true);
  assert.equal(s.video.dataset.path, 'b.mp4');
});

test('字幕引擎启动失败时把错误写进状态栏，不误标为已启动', async () => {
  setup(async command => {
    if (command === 'start_subtitle_engine') throw new Error('找不到模型');
    return 'ok';
  });
  await loadVideo('c.mp4');
  assert.equal(playbackSession.subtitleActive, false);
  assert.match(statusState.text, /找不到模型/);
});
