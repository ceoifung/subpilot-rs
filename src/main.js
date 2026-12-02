// SubPilot — Tauri 前端控制器 (Tauri v2 API)
import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { attachWindowChrome } from './window-chrome.mjs';
import { PlayerController } from './player-controller.mjs';
import { ModelLoadingIndicator } from './model-loading.mjs';
import { attachThemePicker } from './themes.mjs';
import { attachFullscreenControls } from './fullscreen-controls.mjs';

// ===== DOM =====
const $ = id => document.getElementById(id);
const video = $('video');
const subOrig = $('subOrig');
const subZh = $('subZh');
const seekBar = $('seekBar');
const timeLabel = $('timeLabel');
const statusText = $('statusText');
const statusBar = $('statusBar');
const modelLoadingIndicator = new ModelLoadingIndicator(statusBar, statusText, $('statusProgress'));
const fullscreenControls = attachFullscreenControls({
  root: document,
  body: document.body,
  shell: $('playbackShell'),
  controls: document.querySelector('.controls'),
  video,
});
attachWindowChrome({ root: document, host: window, nativeWindow: getCurrentWindow(), onError: error => { statusText.textContent = `窗口操作失败：${error}`; } });

// ===== 面板开关 =====
// 所有浮层只允许由用户操作打开：hidden 与内联 display 同步，避免初始状态或样式覆盖导致自动弹出。
function setOverlay(target, open) {
  const el = typeof target === 'string' ? $(target) : target;
  if (!el) return;
  el.hidden = !open;
  el.style.display = open ? 'flex' : 'none';
}
// 启动守卫：脚本接管前先把所有面板关掉，模型缺失检查之后再按需打开。
for (const id of ['subtitleSettingsOverlay', 'inferenceOverlay', 'batchOverlay', 'modelOverlay']) {
  setOverlay(id, false);
}

// ===== 状态 =====
let subDelay = 0;        // 字幕同步偏移(秒, 正=延后)
let bilingual = true;
let lastPlayheadReport = 0;
let mediaSession = Date.now();
let subtitleActive = false;
let streamInfo = null;
const playerInvoke = (command, args = {}) => invoke(command, { ...args, sessionId: mediaSession });
// 画布只显示跳转前的最后一帧，避免主动隐藏视频造成黑闪。
const seekFrame = document.createElement('canvas');
seekFrame.className = 'seek-frame';
video.after(seekFrame);
let processingQueue = Promise.resolve();
const player = new PlayerController(video, {
  processing: p => {
    const sessionId = mediaSession;
    processingQueue = processingQueue.catch(() => {}).then(() => invoke('set_processing_paused', { p, sessionId }));
    processingQueue.catch(() => {});
  },
  notify: t => playerInvoke('seek_notify', { t }).catch(() => {}),
  freeze: () => {
    if (seekFrame.classList.contains('show') || !video.videoWidth || video.readyState < 2) return;
    try {
      seekFrame.width = video.videoWidth;
      seekFrame.height = video.videoHeight;
      seekFrame.getContext('2d').drawImage(video, 0, 0);
      seekFrame.classList.add('show');
    } catch (_) { seekFrame.classList.remove('show'); }
  },
  thaw: () => seekFrame.classList.remove('show'),
});
function reportStreamInfo(info) {
  streamInfo = info;
  player.live = !info.seekable;
  if (subtitleActive) playerInvoke('set_stream_info', info).catch(() => {});
}

// ===== 启动: 首帧后再预载模型, 避免模型加载和首屏抢磁盘/GPU =====
setTimeout(() => { invoke('preload_models').catch(() => {}); }, 400);

// ===== 模型下载引导 (缺模型时弹出, 对齐 Python 版) =====
const modelOverlay = $('modelOverlay');
let modelsReady = false;   // 后端确认过模型齐全才置 true

// 只检查模型文件是否存在；缺失才弹下载面板。
// show=false 时只刷新状态/面板内容，不主动弹出（用户点“稍后再说”后本次运行不再打扰）。
async function checkModels({ show = false } = {}) {
  try {
    const st = await invoke('get_model_status');
    if (!Array.isArray(st) || st.length === 0) return null; // 调用未就绪, 不判定
    modelsReady = st.every(m => !m.missing);
    if (modelsReady) {
      setOverlay(modelOverlay, false);
    } else if (show || modelOverlay.style.display !== 'none') {
      renderModels(st);
      if (show) {
        invoke('diag_log', { msg: `模型自检: ${st.map(m => (m.missing ? '缺' : '有') + m.rel.split('/').pop()).join(', ')} => 弹下载面板` }).catch(() => {});
        setOverlay(modelOverlay, true);
      }
    }
    return st;
  } catch (e) { return null; /* 调用失败保持未知 */ }
}

function fmtGB(b) { return (b / 1073741824).toFixed(2) + 'G'; }

function renderModels(st) {
  const list = $('modelList');
  list.innerHTML = '';
  let anyDownloading = false;
  for (const m of st) {
    anyDownloading = anyDownloading || m.downloading;
    const pct = m.total_bytes > 0 ? (m.done_bytes / m.total_bytes) * 100 : 0;
    const row = document.createElement('div');
    row.className = 'bf';
    row.style.flexDirection = 'column';
    row.style.gap = '4px';
    const status = !m.missing ? '✓ 已就绪' :
      (m.downloading ? `⬇ 下载中 ${pct.toFixed(1)}%` :
        (m.error ? `⚠ ${m.error}` : (m.done_bytes > 0 ? `已下载 ${fmtGB(m.done_bytes)} (断点续传)` : '待下载')));
    row.innerHTML = `
      <span class="name">${esc(m.display)}</span>
      <div class="batch-progress" style="margin:0"><div style="width:${pct.toFixed(1)}%"></div></div>
      <span class="st ${!m.missing ? 'ok' : (m.error ? 'err' : (m.downloading ? 'run' : ''))}">${esc(status)}</span>`;
    list.appendChild(row);
  }
  const btn = $('modelDownload');
  btn.textContent = anyDownloading ? '✕ 取消下载' : '⬇ 开始下载';
  btn.disabled = false;
  btn.dataset.mode = anyDownloading ? 'cancel' : 'start';
}

$('modelDownload').addEventListener('click', async () => {
  const btn = $('modelDownload');
  if (btn.dataset.mode === 'cancel') {
    btn.disabled = true;
    btn.textContent = '取消中…';
    invoke('cancel_download').catch(() => {});
    await new Promise(r => setTimeout(r, 600));
    await checkModels();
    return;
  }
  // 立即反馈, 不等 1.2s 轮询
  btn.disabled = true;
  btn.textContent = '启动中…';
  try {
    await invoke('download_models');
  } catch (e) {
    statusText.textContent = `⚠ ${e}`;
  }
  await checkModels();
  btn.disabled = false;
});
$('modelClose').addEventListener('click', () => { setOverlay(modelOverlay, false); });

// 启动时只做一次模型存在性检查：齐全则不弹任何窗口；后端暂未就绪时短暂重试。
(async () => {
  for (let i = 0; i < 10; i++) {
    if (await checkModels({ show: true })) return;
    await new Promise(r => setTimeout(r, 1000));
  }
})();
// 面板打开期间刷新下载进度；关闭后不再轮询、不会重弹。
setInterval(() => {
  if (modelOverlay.style.display !== 'none') checkModels();
}, 1200);

// ===== 文件打开 =====
$('btnOpen').addEventListener('click', async () => {
  const file = await open({
    filters: [{ name: '视频/音频', extensions: ['mp4','mkv','avi','mov','wmv','flv','webm','ts','m4v','mp3','wav','m4a','flac'] }],
  });
  if (file) loadVideo(file);
});

// ===== 在线视频地址: 回车直接播放 (m3u8 用 hls.js 走 MSE, 不依赖 GStreamer HLS) =====
// hls.js 体积较大且只在网络 HLS 时需要，改为按需加载，缩短首屏脚本解析时间。
let Hls = null;
async function loadHls() {
  if (!Hls) Hls = (await import('hls.js')).default;
  return Hls;
}
let sourceAbort = null;
let hlsPlayer = null;
let hlsRetryTimer = null;
function destroyHls() {
  clearTimeout(hlsRetryTimer);
  clearTimeout(stallTimer);
  if (hlsPlayer) { hlsPlayer.destroy(); hlsPlayer = null; }
}
// 原生HLS也解析媒体清单，不能用duration把直播窗口当作完整点播。
async function inspectNativeHls(url, session, signal, depth = 0) {
  if (depth > 4) throw new Error('HLS主清单嵌套过深');
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HLS清单加载失败: ${response.status}`);
  const text = await response.text();
  if (text.length > 1024 * 1024 || !text.trimStart().startsWith('#EXTM3U')) throw new Error('无效HLS清单');
  const lines = text.split(/\r?\n/).map(line => line.trim());
  const variant = lines.findIndex(line => line.startsWith('#EXT-X-STREAM-INF:'));
  if (variant >= 0) {
    const uri = lines.slice(variant + 1).find(line => line && !line.startsWith('#'));
    if (!uri) throw new Error('HLS主清单缺少媒体地址');
    return inspectNativeHls(new URL(uri, response.url || url).href, session, signal, depth + 1);
  }
  if (session !== mediaSession || signal.aborted) return;
  const ended = lines.includes('#EXT-X-ENDLIST');
  const duration = lines.filter(line => line.startsWith('#EXTINF:'))
    .reduce((sum, line) => sum + (Number.parseFloat(line.slice(8)) || 0), 0);
  reportStreamInfo({ seekable: ended && duration > 0, duration: ended ? duration : 0 });
}
async function attachRemoteSource(url) {
  destroyHls();
  const isHls = /\.m3u8(\?|$)/i.test(url) || /format=m3u8/i.test(url);
  if (!isHls) {
    video.src = url; // 直链 (mp4/webm...) 交给原生播放
    return;
  }
  // 按需加载 hls.js；加载期间可能已经切换到别的视频。
  const abort = sourceAbort;
  const Hls = await loadHls();
  if (abort !== sourceAbort) return;
  if (!Hls.isSupported() && video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = url;
    const session = mediaSession;
    const signal = sourceAbort.signal;
    const timer = setTimeout(() => { if (session === mediaSession) sourceAbort.abort(); }, 10000);
    inspectNativeHls(url, session, signal).catch(() => {
      // 清单未知时保持顺序识别，不误判为可回拉点播。
      if (session === mediaSession) reportStreamInfo({ seekable: false, duration: 0 });
    }).finally(() => clearTimeout(timer));
    return;
  }
  if (!Hls.isSupported()) {
    statusText.textContent = '⚠ 当前环境不支持 HLS 播放 (缺 MSE)';
    return;
  }
  const session = mediaSession;
  const hls = hlsPlayer = new Hls({
    maxBufferLength: 60,
    backBufferLength: 90,
    enableWorker: true,
    lowLatencyMode: false,
  });
  // 错误自愈设上限: 无限重试会在源不可达时形成重试风暴拖死界面
  let netRetries = 0, mediaRetries = 0;
  hls.on(Hls.Events.ERROR, (_e, data) => {
    if (session !== mediaSession || hls !== hlsPlayer) return;
    if (!data.fatal) return;
    if (data.type === Hls.ErrorTypes.NETWORK_ERROR && netRetries < 3) {
      netRetries += 1;
      statusText.textContent = `⚠ HLS 网络错误, 第 ${netRetries}/3 次重试...`;
      hlsRetryTimer = setTimeout(() => {
        if (session === mediaSession && hls === hlsPlayer) hls.startLoad(video.currentTime);
      }, 2000);
    } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
      mediaRetries += 1;
      statusText.textContent = `⚠ HLS 媒体错误, 恢复 ${mediaRetries}/2...`;
      hlsPlayer.recoverMediaError();
    } else {
      statusText.textContent = '⚠ 流加载失败 (网络过慢或地址不可达), 可更换地址或稍后重试';
      player.reset();
      subtitleActive = false;
      playerInvoke('stop_subtitle_engine').catch(() => {});
      destroyHls();
    }
  });
  // 有数据到达即重置重试计数 (网络恢复了)
  hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
    if (session === mediaSession && hls === hlsPlayer) {
      reportStreamInfo({ seekable: !data.details.live, duration: data.details.live ? 0 : data.details.totalduration });
    }
  });
  hls.on(Hls.Events.FRAG_BUFFERED, () => { netRetries = 0; mediaRetries = 0; });
  hls.on(Hls.Events.MEDIA_ATTACHED, () => {
    if (session === mediaSession && hls === hlsPlayer && player.wantPlay) player.play();
  });
  hlsPlayer.loadSource(url);
  hlsPlayer.attachMedia(video);
}

// ===== 缓冲状态：保持原画面，跳转画面由媒体帧回调确认 =====
const loadingBox = $('videoLoading');
const loadingText = $('loadingText');
let loadingTimer = null;   // 300ms 防抖: 正常换段不闪遮罩
let loadingShownAt = 0;    // 遮罩停留时长 → 判定网络慢
function bufferedAt(t) {
  const b = video.buffered;
  for (let i = 0; i < b.length; i++) {
    if (t >= b.start(i) && t <= b.end(i)) return true;
  }
  return false;
}
function showLoading(text) {
  clearTimeout(loadingTimer);
  loadingTimer = setTimeout(() => {
    loadingText.textContent = text || '缓冲中…';
    loadingBox.classList.add('show');
    loadingShownAt = Date.now();
  }, 300);
}
function hideLoading() {
  clearTimeout(loadingTimer);
  loadingBox.classList.remove('show');
  loadingShownAt = 0;
}
// 缓冲等待超过 3s 且当前点无数据 → 明确提示是网络/源的问题 (区别于程序卡死)
setInterval(() => {
  if (!loadingShownAt || video.paused) return;
  if (Date.now() - loadingShownAt > 3000 && !bufferedAt(video.currentTime)) {
    loadingText.textContent = hlsPlayer
      ? '网络较慢或流不可达, 正在等待数据… (程序仍在运行)'
      : '解码缓冲中…';
  }
}, 1000);
video.addEventListener('seeking', () => {
  showLoading('定位中…');
});
video.addEventListener('waiting', () => showLoading('缓冲中…'));
video.addEventListener('stalled', () => showLoading('缓冲中…'));
video.addEventListener('playing', hideLoading);
video.addEventListener('seeked', () => {
  if (bufferedAt(video.currentTime)) hideLoading();
  else showLoading('缓冲中…');
});

// seek 自愈看门狗: 拖拽/快进到未缓冲位置后, 若 4 秒仍取不到当前点的数据
// (WebKit MSE 偶发衔接停滞, 画面停在上一帧), 让 hls 从当前点重新定位拉流 (最多 2 次)
let stallTimer = null;
let stallRetries = 0;
function armStallWatchdog() {
  clearTimeout(stallTimer);
  const hls = hlsPlayer, session = mediaSession;
  stallTimer = setTimeout(() => {
    if (session !== mediaSession || hls !== hlsPlayer || !hls || !video.currentTime) return;
    const b = video.buffered;
    for (let i = 0; i < b.length; i++) {
      if (video.currentTime >= b.start(i) && video.currentTime <= b.end(i)) return; // 有数据, 单纯解码慢
    }
    if (stallRetries < 2) {
      stallRetries += 1;
      statusText.textContent = `⏳ 定位中, 重新拉流 (${stallRetries}/2)...`;
      loadingText.textContent = '重新定位拉流…';
      hlsPlayer.startLoad(video.currentTime);
    } else {
      statusText.textContent = '⚠ 流响应过慢 (网络或源受限), 建议更换地址';
      loadingText.textContent = '网络较慢或流不可达 (程序仍在运行, 可更换地址)';
    }
  }, 4000);
}
video.addEventListener('waiting', () => { if (hlsPlayer) armStallWatchdog(); });
video.addEventListener('stalled', () => { if (hlsPlayer) armStallWatchdog(); });
video.addEventListener('playing', () => { clearTimeout(stallTimer); stallRetries = 0; });

$('urlInput').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  const url = $('urlInput').value.trim();
  if (!/^https?:\/\//i.test(url)) {
    statusText.textContent = '⚠ 地址需要以 http:// 或 https:// 开头';
    return;
  }
  $('urlInput').blur();
  loadVideo(url);
});

// ===== 拖拽 (Tauri onDragDropEvent, 可拿到绝对路径) =====
getCurrentWebview().onDragDropEvent(event => {
  if (event.payload.type === 'drop') {
    const p = event.payload.paths && event.payload.paths[0];
    if (p) loadVideo(p);
  }
});

// ===== 应用配置: 后端 settings.json (与 playlist.json 同目录), 不依赖 localStorage =====
let settings = { ask_language: false, source_lang: '', target_lang: '简体中文', inference_mode: 'hybrid', theme: 'dark' };
let savedInferenceMode = 'hybrid';
async function loadSettings() {
  try {
    settings = { ...settings, ...await invoke('get_settings') };
    savedInferenceMode = settings.inference_mode;
    if (settings.source_lang !== null && [...$('langSelect').options].some(o => o.value === settings.source_lang)) {
      $('langSelect').value = settings.source_lang;
    }
    if ([...$('targetSelect').options].some(o => o.value === settings.target_lang)) {
      $('targetSelect').value = settings.target_lang;
    }
    settings.ask_language = false; // 旧版“每次询问语言”已移除
  } catch (e) { /* 后端未就绪时用默认值 */ }
}
let settingsSaveQueue = Promise.resolve();
let settingsSaveRevision = 0;
let modeSavesPending = 0;
function saveSettings() {
  const snapshot = { ...settings };
  const revision = ++settingsSaveRevision;
  settingsSaveQueue = settingsSaveQueue.catch(() => {}).then(async () => {
    await invoke('set_settings', { settings: snapshot });
    savedInferenceMode = snapshot.inference_mode;
    if (revision === settingsSaveRevision) await refreshInferenceStatus();
  }).catch(e => {
    // 仅最后一次保存失败才回滚；较新的快照仍排队时不能撤回它的设备选择。
    if (revision === settingsSaveRevision) {
      settings.inference_mode = savedInferenceMode;
      $('inferenceMode').value = savedInferenceMode;
      $('inferenceNotice').textContent = `保存失败：${e}`;
    }
    throw e;
  });
  settingsSaveQueue.catch(e => console.warn('保存配置失败:', e));
  return settingsSaveQueue;
}
const settingsReady = loadSettings();

// 设备策略由后端在启动时确定；保存后提示重启，避免并发加载新旧模型。
async function refreshInferenceStatus() {
  const modeLabels = { hybrid: 'GPU识别 / CPU翻译', auto: '自动', cpu: 'CPU', gpu: 'GPU' };
  const deviceLabels = { pending: '尚未加载', loading: '加载中', cpu: 'CPU', gpu: 'GPU', error: '加载失败' };
  try {
    const state = await invoke('get_inference_status');
    $('inferenceStatus').textContent = `本次运行：${modeLabels[state.active_mode]}\n识别设备配置：${deviceLabels[state.whisper]} · 翻译设备配置：${deviceLabels[state.translate]}`
      + (state.plan ? `\n${state.plan.reason}` : '')
      + (state.notes?.length ? `\n${state.notes.join('\n')}` : '');
    $('inferenceNotice').textContent = state.active_mode !== settings.inference_mode
      ? '已保存，重启应用后使用新模式；本次运行继续使用上面的设备配置。'
      : '修改后自动保存，重启应用生效。';
  } catch (e) { $('inferenceStatus').textContent = `无法读取设备状态：${e}`; }
}
$('btnInference').addEventListener('click', async () => {
  await settingsReady;
  $('inferenceMode').value = settings.inference_mode;
  $('inferenceMode').disabled = modeSavesPending > 0;
  setOverlay('inferenceOverlay', true);
  refreshInferenceStatus();
});
$('inferenceClose').addEventListener('click', () => { setOverlay('inferenceOverlay', false); });
$('inferenceOverlay').addEventListener('keydown', e => {
  if (e.key === 'Escape') setOverlay('inferenceOverlay', false);
});
$('inferenceMode').addEventListener('change', async () => {
  settings.inference_mode = $('inferenceMode').value;
  modeSavesPending++;
  $('inferenceMode').disabled = true;
  try {
    await saveSettings();
  } catch (_) { /* 保存队列统一处理回滚及提示 */ }
  finally { modeSavesPending--; $('inferenceMode').disabled = modeSavesPending > 0; }
});
// 顶栏直接改语言 = 修改默认值, 同步落盘 (弹窗确认路径在各自处理函数里保存)
$('langSelect').addEventListener('change', () => {
  settings.source_lang = $('langSelect').value;
  saveSettings();
});
$('targetSelect').addEventListener('change', () => {
  settings.target_lang = $('targetSelect').value;
  saveSettings();
});

// ===== 播放器皮肤主题: 偏好落 settings.json，localStorage 仅作首帧缓存 =====
const themePicker = attachThemePicker({
  root: document,
  picker: $('themePicker'),
  button: $('btnTheme'),
  popover: $('themePopover'),
  storage: localStorage,
  onSelect: themeId => {
    settings.theme = themeId;
    saveSettings().catch(() => {});
  },
});
settingsReady.then(() => {
  settings.theme = themePicker.applyTheme(settings.theme);
});

// ===== 加载视频 (本地路径或 http/https 直链) =====
async function loadVideo(path) {
  const session = ++mediaSession;
  sourceAbort?.abort();
  sourceAbort = new AbortController();
  subtitleActive = false;
  streamInfo = null;
  player.reset();
  player.live = false;
  destroyHls();
  hideLoading();
  stallRetries = 0;
  video.removeAttribute('src');
  video.load();
  video.dataset.path = path;
  $('mediaTitle').textContent = path.split(/[\\/]/).pop().split('?')[0] || '正在播放';
  $('mediaTitle').title = path;
  lastSubKey = '';
  subOrig.textContent = subZh.textContent = '';
  subOrig.style.display = subZh.style.display = 'none';
  if ($('btnPlay').dataset) $('btnPlay').dataset.playing = 'false';
  const bar = $('seekBar');
  if (bar) { bar.value = 0; bar.style?.setProperty?.('--fill', '0%'); }
  const remote = /^https?:\/\//i.test(path);
  try {
    // 后端也检查会话编号，过期启动/暂停/查询不能影响新视频。
    await playerInvoke('stop_subtitle_engine');
    if (session !== mediaSession) return;
    const src = remote ? path : await invoke('get_media_url', { path });
    if (session !== mediaSession) return;
    // 不再每次弹语言选择：直接使用字幕设置中的语言（默认自动检测 → 简体中文）。
    const choice = { src: $('langSelect').value || null, target: $('targetSelect').value };
    if (session !== mediaSession) return;
    if (remote) await attachRemoteSource(path);
    else video.src = src;
    $('videoArea').classList.add('has-video');
    player.play();
    if (!choice) {
      statusText.textContent = '仅播放 (未启动字幕), 重新打开视频可再选语言';
    } else {
      statusText.textContent = '引擎启动中...';
      const result = await playerInvoke('start_subtitle_engine', {
        videoPath: path, language: choice.src, target: choice.target,
      });
      if (session !== mediaSession) return;
      subtitleActive = true;
      await playerInvoke('set_playhead', { t: video.currentTime });
      if (session !== mediaSession) return;
      if (streamInfo) await playerInvoke('set_stream_info', streamInfo);
      if (session !== mediaSession) return;
      statusText.textContent = `✓ ${result}`;
    }
    addToPlaylist(path).catch(() => {});
  } catch (e) {
    if (session !== mediaSession) return;
    statusText.textContent = `⚠ ${e}`;
    if (String(e).includes('找不到')) {
      checkModels({ show: true }); // 真正需要模型时才提示下载
    }
  }
}
// 普通直链由有限时长确认可回拉；HLS以选定媒体清单的live标记为准。
video.addEventListener('loadedmetadata', () => {
  const path = video.dataset.path || '';
  if (/^https?:/i.test(path) && !hlsPlayer) {
    if (/\.m3u8(?:[?#]|$)|format=m3u8/i.test(path)) return;
    reportStreamInfo({ seekable: Number.isFinite(video.duration) && video.duration > 0, duration: Number.isFinite(video.duration) ? video.duration : 0 });
  }
});

// 视频加载失败提示 (缺解码器/文件不存在)
video.addEventListener('error', () => {
  hideLoading();
  if (hlsPlayer) return; // 交给HLS有限次恢复，不能提前丢掉播放意图。
  player.reset();
  subtitleActive = false;
  playerInvoke('stop_subtitle_engine').catch(() => {});
  const c = video.error ? video.error.code : '?';
  statusText.textContent = `⚠ 视频加载失败(code ${c}): 可能缺少解码器或文件不可访问`;
});

// ===== 播放控制 =====
$('btnSubtitle').addEventListener('click', () => { setOverlay('subtitleSettingsOverlay', true); });
$('subtitleSettingsClose').addEventListener('click', () => { setOverlay('subtitleSettingsOverlay', false); $('btnSubtitle').focus(); });
$('subtitleSettingsOverlay').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.stopPropagation(); $('subtitleSettingsClose').click(); }
});
async function toggleFullscreen() {
  try {
    // Native window fullscreen keeps video and playback controls together in WebView2.
    const enabled = await invoke('toggle_fullscreen');
    document.body.classList.toggle('player-fullscreen', Boolean(enabled));
    $('btnFullscreen').setAttribute('aria-label', enabled ? '退出全屏' : '全屏');
    if (typeof fullscreenControls !== 'undefined') fullscreenControls.setFullscreen(Boolean(enabled));
  } catch (e) { statusText.textContent = `无法全屏：${e}`; }
}
$('btnFullscreen').addEventListener('click', toggleFullscreen);
// 单击画面暂停/继续；延迟判定以免双击全屏时先暂停再播放。
let videoClickTimer = null;
video.addEventListener('click', () => {
  if (!video.currentSrc && !video.src) return;
  clearTimeout(videoClickTimer);
  videoClickTimer = setTimeout(() => { videoClickTimer = null; player.toggle(); }, 220);
});
video.addEventListener('dblclick', () => {
  clearTimeout(videoClickTimer);
  videoClickTimer = null;
  toggleFullscreen();
});
document.querySelector('.tools-menu').addEventListener('click', e => {
  if (e.target.closest('button')) e.currentTarget.open = false;
});
$('splashOpen').addEventListener('click', () => $('btnOpen').click());
const setSliderFill = (el, pct) => el?.style?.setProperty('--fill', `${Math.max(0, Math.min(100, pct))}%`);
$('btnPlay').addEventListener('click', () => player.toggle());
video.addEventListener('play', () => { $('btnPlay').dataset.playing = 'true'; });
video.addEventListener('pause', () => { $('btnPlay').dataset.playing = 'false'; });
video.addEventListener('ended', () => player.pause());
$('btnBack').addEventListener('click', () => player.seek(video.currentTime - 10));
$('btnFwd').addEventListener('click', () => player.seek(video.currentTime + 10));
const sliderTarget = () => {
  const range = player.range();
  return range ? range[0] + (seekBar.value / 1000) * (range[1] - range[0]) : null;
};
seekBar.addEventListener('pointerdown', e => {
  player.beginDrag();
  seekBar.setPointerCapture?.(e.pointerId);
});
seekBar.addEventListener('input', () => {
  setSliderFill(seekBar, (Number(seekBar.value) / 1000) * 100);
  const target = sliderTarget();
  if (target !== null) timeLabel.textContent = fmtTime(target) + ' / ' + fmtTime(video.duration);
});
seekBar.addEventListener('change', () => {
  const target = sliderTarget();
  if (player.dragging) player.endDrag(target);
  else if (target !== null) player.seek(target);
});
seekBar.addEventListener('pointerup', () => player.endDrag(sliderTarget()));
seekBar.addEventListener('pointercancel', () => player.endDrag());
seekBar.addEventListener('lostpointercapture', () => player.endDrag());
window.addEventListener('blur', () => player.endDrag());
video.addEventListener('timeupdate', () => {
  const range = player.range();
  seekBar.disabled = !range;
  if (range && !player.dragging) {
    const ratio = (video.currentTime - range[0]) / (range[1] - range[0]);
    seekBar.value = ratio * 1000;
    setSliderFill(seekBar, ratio * 100);
  }
  if (!player.dragging) timeLabel.textContent = fmtTime(video.currentTime) + ' / ' + fmtTime(video.duration);
  const now = performance.now();
  if (now - lastPlayheadReport > 500) {
    lastPlayheadReport = now;
    playerInvoke('set_playhead', { t: video.currentTime }).catch(() => {});
  }
  updateSubtitle();
});

// 音量
$('btnMute').addEventListener('click', () => {
  video.muted = !video.muted;
  $('btnMute').setAttribute('aria-pressed', String(video.muted));
  $('btnMute').title = video.muted ? '取消静音' : '切换静音';
  setSliderFill($('volBar'), video.muted ? 0 : Number($('volBar').value));
});
$('volBar').addEventListener('input', () => {
  video.volume = $('volBar').value / 100;
  setSliderFill($('volBar'), Number($('volBar').value));
});
setSliderFill($('volBar'), Number($('volBar').value));

// 双语切换
$('bilingual').addEventListener('change', () => {
  bilingual = $('bilingual').checked;
});

// 同步微调
$('btnSyncEarly').addEventListener('click', () => adjustDelay(-0.2));
$('btnSyncLate').addEventListener('click', () => adjustDelay(0.2));

function adjustDelay(d) {
  subDelay = Math.max(-5, Math.min(5, subDelay + d));
  $('syncLabel').textContent = `同步${subDelay >= 0 ? '+' : ''}${subDelay.toFixed(1)}s`;
}

// ===== 导出 SRT / 批量 =====
$('btnExport').addEventListener('click', async () => {
  try {
    const content = await playerInvoke('get_srt_content');
    // 默认文件名取自当前视频 (在线视频取 URL 末段)
    const raw = (video.dataset.path || '字幕').split(/[\\/?#]/).pop() || '字幕';
    const stem = raw.replace(/\.[^.]+$/, '') || '字幕';
    const p = await save({
      title: '保存字幕文件',
      defaultPath: `${stem}.srt`,
      filters: [{ name: 'SRT 字幕', extensions: ['srt'] }],
    });
    if (!p) return; // 用户取消
    await invoke('write_text_file', { path: p, content });
    statusText.textContent = `✓ 字幕已保存: ${p}`;
  } catch (e) {
    statusText.textContent = `⚠ ${e}`;
  }
});

// ===== 批量导出面板 (Python 版交互: 先组列表 → 开始导出 → 逐文件处理) =====
let batchFiles = [];   // [{path, name}] 编辑中的列表
const batchOverlay = $('batchOverlay');

$('btnBatch').addEventListener('click', async () => {
  $('batchTarget').textContent = `译成: ${$('targetSelect').value}`;
  renderBatchList();
  setOverlay(batchOverlay, true);
  refreshBatchButtons();
});

$('batchClose').addEventListener('click', () => { setOverlay(batchOverlay, false); });

$('batchAdd').addEventListener('click', async () => {
  const files = await open({
    multiple: true,
    filters: [{ name: '视频/音频', extensions: ['mp4','mkv','avi','mov','wmv','flv','webm','ts','m4v','mp3','wav','m4a','flac'] }],
  });
  if (!files) return;
  const arr = Array.isArray(files) ? files : [files];
  const defLang = $('batchLang').value || '';
  const defTarget = $('targetSelect').value;
  for (const p of arr) {
    if (!batchFiles.some(f => f.path === p)) {
      batchFiles.push({ path: p, name: p.split(/[\\/]/).pop(), lang: defLang, target: defTarget });
    }
  }
  renderBatchList();
  refreshBatchButtons();
});

$('batchRemove').addEventListener('click', () => {
  batchFiles = batchFiles.filter(f => !f.sel);
  renderBatchList();
  refreshBatchButtons();
});

$('batchStart').addEventListener('click', async () => {
  if (!batchFiles.length) return;
  try {
    const r = await invoke('batch_export', {
      files: batchFiles.map(f => ({
        path: f.path,
        language: f.lang || null,
        target: f.target || $('targetSelect').value,
      })),
    });
    statusText.textContent = `📦 ${r}`;
    batchFiles.forEach(f => { f.state = '待处理'; delete f.sel; });
    renderBatchList();
    refreshBatchButtons();
  } catch (e) {
    statusText.textContent = `⚠ ${e}`;
  }
});

$('batchStop').addEventListener('click', () => invoke('cancel_batch').catch(() => {}));

const LANG_OPTS = [['', '自动'], ['zh', '中'], ['en', '英'], ['ja', '日'], ['ko', '韩'], ['fr', '法'], ['de', '德'], ['ru', '俄']];
const TARGET_OPTS = [['简体中文', '译简中'], ['繁體中文', '译繁中'], ['English', '译EN']];

function renderBatchList(running) {
  const list = $('batchList');
  list.innerHTML = '';
  for (const f of batchFiles) {
    const st = f.state || '待处理';
    const cls = st.startsWith('✓') ? 'ok' : (st.startsWith('✗') ? 'err' : (st === '处理中' || st.startsWith('识别') || st.startsWith('翻译') || st.startsWith('音轨') || st.startsWith('Whisper') ? 'run' : ''));
    const div = document.createElement('div');
    div.className = 'bf' + (f.sel ? ' sel' : '');
    div.style.flexWrap = 'wrap';
    const mkSel = (opts, val, key, title) => {
      const s = document.createElement('select');
      s.className = 'mini';
      s.title = title;
      s.disabled = !!running;
      for (const [v, label] of opts) {
        const o = document.createElement('option');
        o.value = v; o.textContent = label;
        s.appendChild(o);
      }
      s.value = val || '';
      s.addEventListener('click', e => e.stopPropagation());
      s.addEventListener('change', () => { f[key] = s.value; });
      return s;
    };
    const row1 = document.createElement('div');
    row1.style.cssText = 'display:flex;gap:6px;flex:1;min-width:0;align-items:center';
    const nameEl = document.createElement('span');
    nameEl.className = 'name';
    nameEl.textContent = f.name;
    const del = document.createElement('span');
    del.className = 'del'; del.title = '移除'; del.textContent = '✕';
    del.addEventListener('click', e => {
      e.stopPropagation();
      batchFiles = batchFiles.filter(x => x !== f);
      renderBatchList();
      refreshBatchButtons();
    });
    row1.append(nameEl, mkSel(LANG_OPTS, f.lang, 'lang', '识别语言'), mkSel(TARGET_OPTS, f.target, 'target', '翻译目标'), del);
    const stEl = document.createElement('span');
    stEl.className = 'st ' + cls;
    stEl.style.cssText = 'width:100%;text-align:right';
    stEl.textContent = st;
    div.append(row1, stEl);
    div.addEventListener('click', () => { f.sel = !f.sel; div.classList.toggle('sel', f.sel); });
    list.appendChild(div);
  }
}

function refreshBatchButtons() {
  let running = false;
  invoke('get_batch_status').then(b => { running = b.running; update(running); }).catch(() => update(false));
  function update(running) {
    $('batchStart').style.display = running ? 'none' : '';
    $('batchStop').style.display = running ? '' : 'none';
    $('batchAdd').disabled = running;
    $('batchRemove').disabled = running;
    $('batchAdd').style.opacity = running ? 0.5 : 1;
    $('batchRemove').style.opacity = running ? 0.5 : 1;
  }
}

// ===== 字幕更新 (防 invoke 风暴: 上一帧未返回则跳过) =====
let subBusy = false;
let lastSubKey = '';
async function updateSubtitle() {
  if (!video.src || subBusy || !subtitleActive) return;
  const session = mediaSession;
  subBusy = true;
  const t = video.currentTime - subDelay;
  try {
    const sub = await playerInvoke('get_subtitle_at', { timeSec: t });
    if (session !== mediaSession || !subtitleActive) return;
    const key = sub ? `${sub.start}|${sub.orig}|${sub.zh}` : '';
    if (key === lastSubKey) return;
    lastSubKey = key;
    if (sub) {
      subOrig.textContent = bilingual ? (sub.orig || '') : '';
      subZh.textContent = sub.zh || '⟳ 翻译中…';
      subOrig.style.display = bilingual && sub.orig ? 'block' : 'none';
      subZh.style.display = 'block';
    } else {
      subOrig.textContent = '';
      subZh.textContent = '';
      subOrig.style.display = 'none';
      subZh.style.display = 'none';
    }
  } catch (e) {
    // Rust 后端未就绪时静默
  } finally {
    subBusy = false;
  }
}

// ===== 状态栏轮询：模型初始化优先；就绪后交还字幕/批量任务 =====
let batchFinishedAt = 0;
let statusPollBusy = false;
async function pollStatusBar() {
  if (statusPollBusy) return;
  statusPollBusy = true;
  try {
    const [b, inference] = await Promise.all([
      invoke('get_batch_status').catch(() => ({ running: false, total: 0, done: 0, failed: 0, files: [] })),
      invoke('get_inference_status').catch(() => null),
    ]);
    const modelsOwnBar = modelLoadingIndicator.render(inference, subtitleActive || b.running || b.total > 0);
    if (b.running) {
      batchFinishedAt = 0;
      const pct = b.total > 0 ? ((b.done + b.failed) / b.total) * 100 : 0;
      if (!modelsOwnBar) {
        statusText.textContent = b.message;
        setTaskProgress(pct);
      }
      // 面板同步: 按文件名匹配更新行状态
      if (batchOverlay.style.display !== 'none') {
        for (const bf of b.files) {
          const local = batchFiles.find(f => f.name === bf.name);
          if (local) local.state = bf.state;
        }
        renderBatchList(true);
        $('batchSummary').textContent = b.total > 0 ? `${b.done + b.failed} / ${b.total} · 失败 ${b.failed}` : '';
        $('batchProgressBar').style.width = `${pct.toFixed(1)}%`;
        $('batchStart').style.display = 'none';
        $('batchStop').style.display = '';
        $('batchAdd').style.opacity = 0.5;
        $('batchRemove').style.opacity = 0.5;
      }
      return;
    }
    if (batchOverlay.style.display !== 'none') {
      $('batchSummary').textContent = b.total > 0 ? `${b.done + b.failed} / ${b.total} · 失败 ${b.failed}` : '';
      if (b.done + b.failed >= b.total && b.total > 0) {
        $('batchProgressBar').style.width = '100%';
        refreshBatchButtons();
      }
    }
    if (modelsOwnBar) return;
    if (batchFinishedAt > 0 && performance.now() - batchFinishedAt < 10000) return;
    if (b.done + b.failed > 0 && batchFinishedAt === 0 && b.total > 0) {
      batchFinishedAt = performance.now();
      statusText.textContent = b.message;
      setTaskProgress((b.done + b.failed) / b.total * 100);
      return;
    }
    batchFinishedAt = 0;
    if (!subtitleActive) return;
    const session = mediaSession;
    const st = await playerInvoke('get_engine_status');
    if (session !== mediaSession || !subtitleActive) return;
    if (st.current_message) statusText.textContent = st.current_message;
    const pct = st.total_entries > 0 ? (st.translated / st.total_entries) * 100 : 0;
    setTaskProgress(pct);
  } catch (e) { /* 忽略 */ }
  finally { statusPollBusy = false; }
}
function setTaskProgress(pct) {
  statusBar.style.setProperty('--progress', `${pct.toFixed(1)}%`);
  $('statusProgress').setAttribute('aria-label', '处理进度');
  $('statusProgress').setAttribute('aria-valuemax', '100');
  $('statusProgress').setAttribute('aria-valuenow', pct.toFixed(1));
  $('statusProgress').setAttribute('aria-busy', 'false');
  $('statusProgress').removeAttribute('aria-valuetext');
}
pollStatusBar();
setInterval(pollStatusBar, 800);

// ===== 快捷键 =====
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyO') { e.preventDefault(); $('btnOpen').click(); return; }
  if (e.code === 'Escape' && document.body.classList.contains('player-fullscreen')) { e.preventDefault(); toggleFullscreen(); return; }
  if (e.target.closest?.('input, select, textarea, button, [contenteditable]')) return;
  if (e.code === 'Space') { e.preventDefault(); $('btnPlay').click(); }
  else if (e.code === 'KeyF') { e.preventDefault(); toggleFullscreen(); }
  else if (e.code === 'ArrowLeft') player.seek(video.currentTime - 5);
  else if (e.code === 'ArrowRight') player.seek(video.currentTime + 5);
  else if (e.code === 'ArrowUp') { video.volume = Math.min(1, video.volume + 0.1); $('volBar').value = video.volume * 100; $('volBar').style?.setProperty('--fill', `${video.volume * 100}%`); }
  else if (e.code === 'ArrowDown') { video.volume = Math.max(0, video.volume - 0.1); $('volBar').value = video.volume * 100; $('volBar').style?.setProperty('--fill', `${video.volume * 100}%`); }
});

// ===== 播放列表 (嵌入视频区右侧, 后端 JSON 文件持久化) =====
const playlistPanel = $('playlistPanel');

function renderPlaylist(l) {
  $('plCount').textContent = l.length ? `${l.length}` : '';
  const el = $('plList');
  el.innerHTML = '';
  if (!l.length) {
    el.innerHTML = '<div class="pl-empty">暂无播放记录<br/>打开或拖入视频后自动添加</div>';
    return;
  }
  for (const e of l) {
    const div = document.createElement('div');
    div.className = 'pl-item' + (video.dataset.path === e.path ? ' active' : '');
    div.innerHTML = `<span class="name" title="${esc(e.path)}">${esc(e.name)}</span><span class="del" title="删除记录">✕</span>`;
    div.addEventListener('click', () => loadVideo(e.path));
    div.querySelector('.del').addEventListener('click', async ev => {
      ev.stopPropagation();
      try { renderPlaylist(await invoke('playlist_remove', { path: e.path })); } catch (err) { /* 忽略 */ }
    });
    el.appendChild(div);
  }
}

async function addToPlaylist(path) {
  try { renderPlaylist(await invoke('playlist_add', { path })); }
  catch (e) { /* 记录失败不影响播放 */ }
}

$('btnPlaylist').addEventListener('click', async () => {
  playlistPanel.classList.toggle('open');
  try { renderPlaylist(await invoke('get_playlist')); } catch (e) { /* 忽略 */ }
});
$('plHide').addEventListener('click', () => playlistPanel.classList.remove('open'));
$('plClear').addEventListener('click', async () => {
  try { renderPlaylist(await invoke('playlist_clear')); } catch (e) { /* 忽略 */ }
});

// ===== 工具 =====
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function fmtTime(sec) {
  if (!Number.isFinite(sec)) return '直播';
  sec = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

// 调试钩子: 浏览器/控制台直接驱动内部逻辑做前端验证 (不影响正常功能)
window.__sp = {
  batchFiles: () => batchFiles,
  addBatchFake: names => {
    for (const n of names) {
      const p = '/tmp/fake/' + n;
      if (!batchFiles.some(f => f.path === p)) batchFiles.push({ path: p, name: n });
    }
    renderBatchList();
    refreshBatchButtons();
  },
  renderBatchList: () => { renderBatchList(); refreshBatchButtons(); },
  showModelOverlay: () => {
    renderModels([
      { rel: 'whisper-turbo/ggml-model.bin', display: '识别模型 Whisper large-v3-turbo (1.5G)', missing: true, downloading: false, done_bytes: 0, total_bytes: 1624555275, error: '' },
      { rel: 'qwen3-4b-q4km.gguf', display: '翻译模型 Qwen3-4B (2.3G)', missing: true, downloading: false, done_bytes: 107374182, total_bytes: 2497280736, error: '' },
    ]);
    setOverlay(modelOverlay, true);
  },
};

// ===== 首屏初始化完成: 显示主窗口 =====
// 按官方推荐顺序：先加载配置、应用主题，再把窗口背景同步成主题色，最后显示窗口。
// 窗口以 visible:false 创建，因此整个加载过程用户看不到。
settingsReady.then(() => {
  const bg = getComputedStyle(document.body).backgroundColor;
  invoke('set_window_bg', { color: bg })
    .catch(() => {})
    .finally(() => { invoke('app_ready').catch(() => {}); });
});


