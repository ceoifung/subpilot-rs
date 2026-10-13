// SubPilot — Tauri 前端控制器 (Tauri v2 API)
import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { getCurrentWebview } from '@tauri-apps/api/webview';

// ===== DOM =====
const $ = id => document.getElementById(id);
const video = $('video');
const subOrig = $('subOrig');
const subZh = $('subZh');
const seekBar = $('seekBar');
const timeLabel = $('timeLabel');
const statusText = $('statusText');
const statusBar = $('statusBar');
const IS_ANDROID = /Android/i.test(navigator.userAgent);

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
let modelDismissed = false;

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
      if (!modelDismissed) modelOverlay.style.display = 'flex';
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
$('modelClose').addEventListener('click', () => {
  modelDismissed = true;
  modelOverlay.style.display = 'none';
});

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

// ===== 拖拽 (Tauri onDragDropEvent, 可拿到绝对路径) =====
getCurrentWebview().onDragDropEvent(event => {
  if (event.payload.type === 'drop') {
    const p = event.payload.paths && event.payload.paths[0];
    if (p) loadVideo(p);
  }
});

// ===== 安全存储: webkit 某些上下文 localStorage 访问会抛异常, 用内存兜底 =====
const memStore = new Map();
function storageGet(k) {
  try { return localStorage.getItem(k); } catch { return memStore.has(k) ? memStore.get(k) : null; }
}
function storageSet(k, v) {
  try { localStorage.setItem(k, v); } catch { memStore.set(k, v); }
}
void storageGet; void storageSet; // 预留: 其他偏好设置仍可用

// ===== 加载视频 =====
async function loadVideo(path) {
  if (IS_ANDROID && String(path).startsWith('content:')) {
    statusText.textContent = '未找到视频 — 请授权媒体权限, 或把视频放入 下载/Movies 目录';
    return;
  }
  video.dataset.path = path;
  let src;
  if (IS_ANDROID) {
    src = convertFileSrc(path);  // Android WebView(Chromium) 的 asset 协议可用, 不走媒体服务器
  } else {
    try {
      src = await invoke('get_media_url', { path });
    } catch (e) {
      statusText.textContent = `⚠ ${e}`;
      return;
    }
  }
  video.src = src;
  video.play().catch(() => { /* 自动播放可能被拦截, 用户手动点播放 */ });
  $('videoArea').classList.add('has-video');
  $('btnPlay').textContent = '⏸';
  statusText.textContent = '引擎启动中...';

  // 调用 Rust 后端启动字幕引擎 (已有 SRT 缓存则秒出) — 必须先于播放列表记录,
  // 任何 UI 副作用都不能挡住引擎启动
  const lang = $('langSelect').value || null;
  const target = $('targetSelect').value;
  try {
    const result = await invoke('start_subtitle_engine', {
      videoPath: path,
      language: lang,
      target: target,
    });
    statusText.textContent = `✓ ${result}`;
  } catch (e) {
    statusText.textContent = `⚠ ${e}`;
    // 引擎报找不到模型 → 弹下载面板
    if (String(e).includes('找不到')) {
      modelDismissed = false;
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
    const p = await invoke('export_srt');
    statusText.textContent = `✓ 已导出: ${p}`;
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

function renderPlaylist(l, device = []) {
  $('plCount').textContent = l.length ? `${l.length}` : '';
  const el = $('plList');
  el.innerHTML = '';
  if (IS_ANDROID && device.length) {
    const head = document.createElement('div');
    head.className = 'pl-empty';
    head.style.textAlign = 'left';
    head.textContent = '📱 本机视频 (拷入 Movies 目录)';
    el.appendChild(head);
    for (const p of device) {
      const div = document.createElement('div');
      div.className = 'pl-item';
      div.innerHTML = `<span class="name">${esc(p.split('/').pop())}</span>`;
      div.addEventListener('click', () => loadVideo(p));
      el.appendChild(div);
    }
    const sep = document.createElement('div');
    sep.className = 'pl-empty';
    sep.style.textAlign = 'left';
    sep.textContent = '🕘 播放记录';
    el.appendChild(sep);
  }
  if (!l.length) {
    const empty = document.createElement('div');
    empty.className = 'pl-empty';
    empty.textContent = '暂无播放记录';
    el.appendChild(empty);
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
  let device = [];
  if (IS_ANDROID) {
    try { device = await invoke('list_device_videos'); } catch (e) { /* 忽略 */ }
  }
  try { renderPlaylist(await invoke('get_playlist'), device); } catch (e) { /* 忽略 */ }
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

// Android 使用独立的播放器交互，复用原有设置控件及事件处理。
if (IS_ANDROID) setupMobilePlayer();

function setupMobilePlayer() {
  document.body.classList.add('mobile-ui');
  statusText.textContent = '选择视频开始 · 模型下载后离线可用';
  const settings = $('mobileSettings');
  $('mobileLanguage').append($('langSelect'));
  $('mobileTarget').append($('targetSelect'));
  $('mobileBilingual').append($('bilingual').closest('label'));
  $('mobileSync').append($('btnSyncEarly'), $('syncLabel'), $('btnSyncLate'));
  $('mobileActions').append($('btnExport'), $('btnBatch'));
  $('btnBack').textContent = '−10';
  $('btnFwd').textContent = '+10';
  $('btnPlay').setAttribute('aria-label', '播放或暂停');
  $('btnMute').setAttribute('aria-label', '切换静音');
  $('seekBar').setAttribute('aria-label', '播放进度');
  const openInAppList = async () => {
    // Android 系统选择器返回 content:// URI, 后端 File::open 无法使用;
    // 改为本机视频列表(应用 Movies 目录, 分区存储内可直读)
    playlistPanel.classList.add('open');
    let device = [];
    try { device = await invoke('list_device_videos'); } catch (e) { /* 忽略 */ }
    try { renderPlaylist(await invoke('get_playlist'), device); } catch (e) { /* 忽略 */ }
    if (!device.length) {
      const card = document.createElement('div');
      card.className = 'perm-card';
      card.innerHTML = `
        <div class="perm-title">📱 访问全机视频</div>
        <div class="perm-desc">授权「照片和视频」后, 下载/相册/DCIM 里的视频都会出现在这里, 点开即播。<br/>
        若错过了授权弹窗: 系统设置 → 应用 → SubPilot → 权限 → 开启「照片和视频」。</div>`;
      const list = $('plList');
      if (list) list.prepend(card);
    }
  };
  $('mobileOpen').addEventListener('click', openInAppList);
  // 顶栏旧打开按钮防御性重定向(克隆节点剥离旧监听器, 替换系统选择器行为)
  const oldBtn = $('btnOpen');
  const newBtn = oldBtn.cloneNode(true);
  oldBtn.replaceWith(newBtn);
  newBtn.addEventListener('click', e => { e.preventDefault(); openInAppList(); });
  $('btnMore').addEventListener('click', () => settings.showModal());
  $('mobileSettingsClose').addEventListener('click', () => settings.close());
  settings.addEventListener('click', e => {
    if (e.target !== settings) return;
    const r = settings.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) settings.close();
  });
  for (const id of ['btnExport', 'btnBatch', 'mobileModels']) {
    $(id).addEventListener('click', () => settings.close());
  }
  $('mobileModels').addEventListener('click', () => {
    modelDismissed = false;
    invoke('get_model_status').then(st => {
      renderModels(st);
      modelOverlay.style.display = 'flex';
    }).catch(() => {});
  });

  const scrim = $('playlistScrim');
  new MutationObserver(() => {
    scrim.hidden = !playlistPanel.classList.contains('open');
    showControls();
  }).observe(playlistPanel, { attributes: true, attributeFilter: ['class'] });
  scrim.addEventListener('click', () => $('plHide').click());
  $('plList').addEventListener('click', e => {
    if (e.target.closest('.pl-item') && !e.target.closest('.del')) $('plHide').click();
  });

  let hideTimer;
  function showControls() {
    clearTimeout(hideTimer);
    document.body.classList.remove('chrome-hidden');
    if (!video.paused) hideTimer = setTimeout(() => {
      if (seeking || settings.open || playlistPanel.classList.contains('open') ||
          modelOverlay.style.display !== 'none' || batchOverlay.style.display !== 'none' ||
          document.querySelector('.topbar :focus-visible, .controls :focus-visible')) return;
      document.body.classList.add('chrome-hidden');
    }, 3500);
  }
  $('videoArea').addEventListener('click', e => {
    if (e.target.closest('button') || video.paused) return;
    if (document.body.classList.contains('chrome-hidden')) showControls();
    else { clearTimeout(hideTimer); document.body.classList.add('chrome-hidden'); }
  });
  for (const event of ['play', 'pause', 'ended']) video.addEventListener(event, showControls);
  for (const el of [document.querySelector('.topbar'), document.querySelector('.controls')]) {
    el.addEventListener('pointerdown', showControls);
    el.addEventListener('focusout', showControls);
  }
  settings.addEventListener('close', showControls);
}
