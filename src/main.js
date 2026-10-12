// SubPilot — Tauri 前端控制器
const { invoke, open: tauriOpen } = window.__TAURI__;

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
let currentSub = null;    // 当前字幕条目 {start, end, orig, zh}

// ===== 文件打开 =====
$('btnOpen').addEventListener('click', async () => {
  const file = await tauriOpen({ filters: [{ name: '视频', extensions: ['mp4','mkv','avi','mov','wmv','flv','webm','ts','m4v','mp3','wav','m4a','flac'] }] });
  if (file) loadVideo(file);
});

// ===== 拖拽 =====
document.addEventListener('dragover', e => { e.preventDefault(); });
document.addEventListener('drop', e => {
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if (file) loadVideo(file.path);
});

// ===== 加载视频 =====
async function loadVideo(path) {
  video.src = `file://${path}`;
  video.play();
  $('videoArea').classList.add('has-video');
  $('btnPlay').textContent = '⏸';
  statusText.textContent = '模型加载中...';

  // 调用 Rust 后端启动字幕引擎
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

video.addEventListener('timeupdate', () => {
  if (!video.duration) return;
  seekBar.value = (video.currentTime / video.duration) * 1000;
  timeLabel.textContent = fmtTime(video.currentTime) + ' / ' + fmtTime(video.duration);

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

// ===== 字幕更新 (每帧调用) =====
async function updateSubtitle() {
  if (!video.src) return;
  const t = video.currentTime - subDelay;
  try {
    const sub = await invoke('get_subtitle_at', { timeSec: t });
    if (sub) {
      currentSub = sub;
      subOrig.textContent = bilingual ? (sub.orig || '') : '';
      subZh.textContent = sub.zh || '⟳ 翻译中…';
      subOrig.style.display = bilingual && sub.orig ? 'block' : 'none';
      subZh.style.display = 'block';
    } else {
      currentSub = null;
      subOrig.textContent = '';
      subZh.textContent = '';
    }
  } catch (e) {
    // Rust 后端未就绪时静默
  }
}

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
