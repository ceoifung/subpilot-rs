// SubPilot — Tauri 前端控制器 (Tauri v2 API)
import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import Hls from 'hls.js';

// ===== DOM =====
const $ = id => document.getElementById(id);
const video = $('video');
const subOrig = $('subOrig');
const subZh = $('subZh');
const seekBar = $('seekBar');
const timeLabel = $('timeLabel');
const statusText = $('statusText');
const statusBar = $('statusBar');

// ===== 状态 =====
let subDelay = 0;        // 字幕同步偏移(秒, 正=延后)
let bilingual = true;
let lastPlayheadReport = 0;
let seeking = false;

// ===== 启动: 预载模型, 打开视频零等待 =====
invoke('preload_models').catch(() => {});

// ===== 模型下载引导 (缺模型时弹出, 对齐 Python 版) =====
const modelOverlay = $('modelOverlay');
let modelsReady = false;   // 后端确认过模型齐全才置 true
let modelChecked = false;  // 是否成功拿到过一次状态

async function checkModels() {
  try {
    const st = await invoke('get_model_status');
    if (!Array.isArray(st) || st.length === 0) return; // 调用未就绪, 不判定
    modelChecked = true;
    modelsReady = st.every(m => !m.missing);
    invoke('diag_log', { msg: `模型自检: ${st.map(m => (m.missing ? '缺' : '有') + m.rel.split('/').pop()).join(', ')} => ${modelsReady ? '齐全不弹窗' : '弹下载面板'}` }).catch(() => {});
    if (modelsReady) {
      modelOverlay.style.display = 'none';
    } else {
      renderModels(st);
      modelOverlay.style.display = 'flex';
    }
  } catch (e) { /* 调用失败保持未知, 轮询会重试 */ }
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
$('modelClose').addEventListener('click', () => { modelOverlay.style.display = 'none'; });

// 启动检查 + 持续轮询 (未确认前不放弃; 面板可见时刷新进度)
checkModels();
setInterval(async () => {
  if (modelChecked && modelsReady && modelOverlay.style.display === 'none') return;
  await checkModels();
  if (modelOverlay.style.display !== 'none' && modelChecked) {
    try { renderModels(await invoke('get_model_status')); } catch (e) { /* 忽略 */ }
  }
}, 1200);

// ===== 文件打开 =====
$('btnOpen').addEventListener('click', async () => {
  const file = await open({
    filters: [{ name: '视频/音频', extensions: ['mp4','mkv','avi','mov','wmv','flv','webm','ts','m4v','mp3','wav','m4a','flac'] }],
  });
  if (file) loadVideo(file);
});

// ===== 在线视频地址: 回车直接播放 (m3u8 用 hls.js 走 MSE, 不依赖 GStreamer HLS) =====
let hlsPlayer = null;
function destroyHls() {
  if (hlsPlayer) { hlsPlayer.destroy(); hlsPlayer = null; }
}
function attachRemoteSource(url) {
  destroyHls();
  const isHls = /\.m3u8(\?|$)/i.test(url) || /format=m3u8/i.test(url);
  if (!isHls) {
    video.src = url; // 直链 (mp4/webm...) 交给原生播放
    return;
  }
  if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = url; // 原生支持 HLS 时优先原生 (可 seek 体验更好)
    return;
  }
  if (!Hls.isSupported()) {
    statusText.textContent = '⚠ 当前环境不支持 HLS 播放 (缺 MSE)';
    return;
  }
  hlsPlayer = new Hls({ maxBufferLength: 30 });
  hlsPlayer.on(Hls.Events.ERROR, (_e, data) => {
    if (data.fatal) {
      statusText.textContent = `⚠ HLS 播放错误: ${data.details}`;
      destroyHls();
    }
  });
  hlsPlayer.loadSource(url);
  hlsPlayer.attachMedia(video);
}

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
let settings = { ask_language: true, source_lang: '', target_lang: '简体中文' };
async function loadSettings() {
  try {
    settings = await invoke('get_settings');
    if (settings.source_lang !== null && [...$('langSelect').options].some(o => o.value === settings.source_lang)) {
      $('langSelect').value = settings.source_lang;
    }
    if ([...$('targetSelect').options].some(o => o.value === settings.target_lang)) {
      $('targetSelect').value = settings.target_lang;
    }
    $('askLangChk').checked = settings.ask_language;
  } catch (e) { /* 后端未就绪时用默认值 */ }
}
function saveSettings() {
  invoke('set_settings', { settings }).catch(e => console.warn('保存配置失败:', e));
}
loadSettings();
// 顶栏直接改语言 = 修改默认值, 同步落盘 (弹窗确认路径在各自处理函数里保存)
$('langSelect').addEventListener('change', () => {
  settings.source_lang = $('langSelect').value;
  saveSettings();
});
$('targetSelect').addEventListener('change', () => {
  settings.target_lang = $('targetSelect').value;
  saveSettings();
});

// ===== 语言选择弹窗: 每次打开视频询问源/目标语言, 不默认自动推断 =====
let dlgResolve = null;
function askLanguages(path) {
  // 上一个弹窗未决时先按取消关闭, 避免叠窗
  if (dlgResolve) { dlgResolve(null); dlgResolve = null; }
  $('dlgFile').textContent = path.split(/[\\/]/).pop();
  // 预选: 顶栏当前值 (顶栏在启动时已从配置文件同步)
  $('dlgSrc').value = $('langSelect').value;
  $('dlgTarget').value = $('targetSelect').value;
  $('dlgRemember').checked = false;
  $('langOverlay').style.display = 'flex';
  $('dlgStart').focus();
  return new Promise(resolve => { dlgResolve = resolve; });
}
function closeLangDialog() {
  $('langOverlay').style.display = 'none';
  const r = dlgResolve;
  dlgResolve = null;
  return r;
}
$('dlgStart').addEventListener('click', () => {
  const remember = $('dlgRemember').checked;
  const r = closeLangDialog();
  if (!r) return;
  const src = $('dlgSrc').value || null;
  const target = $('dlgTarget').value;
  // 同步顶栏 (批量导出等沿用) + 写入配置文件
  $('langSelect').value = $('dlgSrc').value;
  $('targetSelect').value = target;
  settings.source_lang = $('dlgSrc').value;
  settings.target_lang = target;
  settings.ask_language = !remember;
  $('askLangChk').checked = !remember;
  saveSettings();
  r({ src, target });
});
$('dlgCancel').addEventListener('click', () => { const r = closeLangDialog(); if (r) r(null); });
$('langOverlay').addEventListener('keydown', e => {
  if (e.key === 'Enter') $('dlgStart').click();
  if (e.key === 'Escape') $('dlgCancel').click();
});
// 顶栏镜像开关: 勾选=每次询问, 取消=用默认不再弹
$('askLangChk').addEventListener('change', () => {
  settings.ask_language = $('askLangChk').checked;
  saveSettings();
});

// ===== 加载视频 (本地路径或 http/https 直链) =====
async function loadVideo(path) {
  const remote = /^https?:\/\//i.test(path);
  video.dataset.path = path;
  let src = null;
  if (remote) {
    src = true; // 播放源在弹窗确认后由 attachRemoteSource 接入 (hls.js 或直连)
  } else {
    destroyHls(); // 切回本地文件时释放 hls.js
    try {
      src = await invoke('get_media_url', { path });
    } catch (e) {
      statusText.textContent = `⚠ ${e}`;
      return;
    }
  }

  // 先定语言, 后播放: 弹窗未关闭前视频不动 (选择=出字幕播放, 仅播放=不启动引擎)
  // ask_language=false (记住选择) 时直接用顶栏默认语言, 顶栏启动时已从配置文件同步
  const choice = settings.ask_language
    ? await askLanguages(path)
    : { src: $('langSelect').value || null, target: $('targetSelect').value };

  if (remote) {
    attachRemoteSource(path); // m3u8 → hls.js (MSE), 其他直链 → video.src
  } else {
    video.src = src;
  }
  video.play().catch(() => { /* 自动播放可能被拦截, 用户手动点播放 */ });
  $('videoArea').classList.add('has-video');
  $('btnPlay').textContent = '⏸';

  if (!choice) {
    statusText.textContent = '仅播放 (未启动字幕), 重新打开视频可再选语言';
    try { addToPlaylist(path); } catch (e) { /* 记录失败不影响播放 */ }
    return;
  }

  statusText.textContent = '引擎启动中...';
  // 调用 Rust 后端启动字幕引擎 (已有 SRT 缓存则秒出) — 必须先于播放列表记录,
  // 任何 UI 副作用都不能挡住引擎启动
  try {
    const result = await invoke('start_subtitle_engine', {
      videoPath: path,
      language: choice.src,
      target: choice.target,
    });
    statusText.textContent = `✓ ${result}`;
  } catch (e) {
    statusText.textContent = `⚠ ${e}`;
    // 引擎报找不到模型 → 弹下载面板
    if (String(e).includes('找不到')) {
      modelChecked = false;
      modelsReady = false;
      checkModels();
    }
  }
  try { addToPlaylist(path); } catch (e) { /* 记录失败不影响播放 */ }
}

// 视频加载失败提示 (缺解码器/文件不存在)
video.addEventListener('error', () => {
  const c = video.error ? video.error.code : '?';
  statusText.textContent = `⚠ 视频加载失败(code ${c}): 可能缺少解码器或文件不可访问`;
});

// ===== 播放控制 =====
$('btnPlay').addEventListener('click', () => {
  if (video.paused) { video.play(); $('btnPlay').textContent = '⏸'; }
  else { video.pause(); $('btnPlay').textContent = '▶'; }
});

$('btnBack').addEventListener('click', () => { video.currentTime -= 10; });
$('btnFwd').addEventListener('click', () => { video.currentTime += 10; });

// 进度条 (拖动中只预览时间标签, 松手才真正 seek — 拖动中反复 seek 会叠加
// 解码管线冲洗+识别重启成 CPU 风暴, 整个界面卡死)
let wasPlayingBeforeDrag = false;
seekBar.addEventListener('pointerdown', () => {
  seeking = true;
  wasPlayingBeforeDrag = !video.paused;
  video.pause();  // 拖动期间暂停解码 (WSL 软解下持续解码+重绘会拖死界面)
  // 同时暂停识别/翻译, 整机让给界面
  invoke('set_processing_paused', { p: true }).catch(() => {});
});
seekBar.addEventListener('input', () => {
  const pct = seekBar.value / 1000;
  if (video.duration) {
    timeLabel.textContent = fmtTime(pct * video.duration) + ' / ' + fmtTime(video.duration);
  }
});
seekBar.addEventListener('change', () => {
  invoke('set_processing_paused', { p: false }).catch(() => {});
  const pct = seekBar.value / 1000;
  if (video.duration) video.currentTime = pct * video.duration;
  seeking = false;
  if (wasPlayingBeforeDrag) video.play().catch(() => {});
  // 拖动结束: 通知引擎目标区域没识别就优先补那里
  invoke('seek_notify', { t: video.currentTime }).catch(() => {});
});

video.addEventListener('timeupdate', () => {
  if (!video.duration) return;
  if (!seeking) seekBar.value = (video.currentTime / video.duration) * 1000;
  timeLabel.textContent = fmtTime(video.currentTime) + ' / ' + fmtTime(video.duration);

  // 上报播放位置 (翻译优先级参考), 节流 500ms
  const now = performance.now();
  if (now - lastPlayheadReport > 500) {
    lastPlayheadReport = now;
    invoke('set_playhead', { t: video.currentTime }).catch(() => {});
  }

  // 获取当前字幕
  updateSubtitle();
});

// 音量
$('btnMute').addEventListener('click', () => {
  video.muted = !video.muted;
  $('btnMute').textContent = video.muted ? '🔇' : '🔊';
});
$('volBar').addEventListener('input', () => { video.volume = $('volBar').value / 100; });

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
    const content = await invoke('get_srt_content');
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
  batchOverlay.style.display = 'flex';
  refreshBatchButtons();
});

$('batchClose').addEventListener('click', () => { batchOverlay.style.display = 'none'; });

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
  if (!video.src || subBusy) return;
  subBusy = true;
  const t = video.currentTime - subDelay;
  try {
    const sub = await invoke('get_subtitle_at', { timeSec: t });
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

// ===== 状态栏轮询 (进度/消息; 批量任务优先显示并驱动面板) =====
let batchFinishedAt = 0;
setInterval(async () => {
  try {
    const b = await invoke('get_batch_status');
    if (b.running) {
      batchFinishedAt = 0;
      statusText.textContent = b.message;
      const pct = b.total > 0 ? ((b.done + b.failed) / b.total) * 100 : 0;
      statusBar.style.setProperty('--progress', `${pct.toFixed(1)}%`);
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
    if (batchFinishedAt > 0 && performance.now() - batchFinishedAt < 10000) return;
    if (b.done + b.failed > 0 && batchFinishedAt === 0 && b.total > 0) {
      batchFinishedAt = performance.now();
      statusText.textContent = b.message;
      return;
    }
    batchFinishedAt = 0;
    const st = await invoke('get_engine_status');
    if (st.current_message) statusText.textContent = st.current_message;
    const pct = st.total_entries > 0 ? (st.translated / st.total_entries) * 100 : 0;
    statusBar.style.setProperty('--progress', `${pct.toFixed(1)}%`);
  } catch (e) { /* 忽略 */ }
}, 800);

// ===== 快捷键 =====
document.addEventListener('keydown', e => {
  if (e.code === 'Space') { e.preventDefault(); $('btnPlay').click(); }
  else if (e.code === 'ArrowLeft') video.currentTime -= 5;
  else if (e.code === 'ArrowRight') video.currentTime += 5;
  else if (e.code === 'ArrowUp') { video.volume = Math.min(1, video.volume + 0.1); $('volBar').value = video.volume * 100; }
  else if (e.code === 'ArrowDown') { video.volume = Math.max(0, video.volume - 0.1); $('volBar').value = video.volume * 100; }
});

// ===== 播放列表 (右侧隐藏面板, 后端 JSON 文件持久化) =====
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
  sec = Math.floor(sec);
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
    modelOverlay.style.display = 'flex';
  },
};
