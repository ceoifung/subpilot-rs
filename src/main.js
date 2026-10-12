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

// ===== 状态 =====
let subDelay = 0;        // 字幕同步偏移(秒, 正=延后)
let bilingual = true;
let lastPlayheadReport = 0;
let seeking = false;

// ===== 启动: 预载模型, 打开视频零等待 =====
invoke('preload_models').catch(() => {});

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

// ===== 加载视频 =====
async function loadVideo(path) {
  video.src = convertFileSrc(path);
  video.play();
  $('videoArea').classList.add('has-video');
  $('btnPlay').textContent = '⏸';
  statusText.textContent = '模型加载中...';

  // 调用 Rust 后端启动字幕引擎 (已有 SRT 缓存则秒出)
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
  }
}

// ===== 播放控制 =====
$('btnPlay').addEventListener('click', () => {
  if (video.paused) { video.play(); $('btnPlay').textContent = '⏸'; }
  else { video.pause(); $('btnPlay').textContent = '▶'; }
});

$('btnBack').addEventListener('click', () => { video.currentTime -= 10; });
$('btnFwd').addEventListener('click', () => { video.currentTime += 10; });

// 进度条
seekBar.addEventListener('input', () => {
  const pct = seekBar.value / 1000;
  if (video.duration) video.currentTime = pct * video.duration;
});
seekBar.addEventListener('change', () => {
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
$('btnBatch').addEventListener('click', () => {
  statusText.textContent = '批量导出: 后续版本提供, 当前请逐个打开后点「导出」';
});

// ===== 字幕更新 =====
async function updateSubtitle() {
  if (!video.src) return;
  const t = video.currentTime - subDelay;
  try {
    const sub = await invoke('get_subtitle_at', { timeSec: t });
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
  }
}

// ===== 状态栏轮询 (进度/消息) =====
setInterval(async () => {
  try {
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

// ===== 工具 =====
function fmtTime(sec) {
  sec = Math.floor(sec);
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}
