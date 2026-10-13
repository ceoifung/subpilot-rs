// SubPilot — 字幕引擎核心 (追赶式预跑, 原生 Rust ML)
//
// 架构: whisper 分块识别(读文件不等播放) → LLM 带上下文批量翻译 → BTreeMap 缓冲池
//       播放器按播放位置取字幕; 拖动进度条时识别从目标点重启优先补字幕

use crate::paths;
use crate::translate::TranslateEngine;
use crate::whisper_engine::{WhisperEngine, WhisperParams};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use regex::Regex;

/// ASR 分块大小: 越小 seek 响应越快, 但块边界切词风险越大
const ASR_CHUNK_SEC: f64 = 60.0;

/// 全局 ML 互斥: whisper.cpp 与 llama.cpp 各内嵌一份 ggml, 同进程并发推理会
/// 相互踩踏底层状态 (Android 上 FORTIFY 检出 destroyed mutex → 闪退)。
/// 识别与翻译的 C++ 推理 + 模型加载永不并发, 以正确性优先。
static ML_LOCK: Mutex<()> = Mutex::new(());

// ============================================================
// 数据结构
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubtitleEntry {
    pub start: f64,
    pub end: f64,
    pub orig: String,
    pub zh: String,
    #[serde(skip)]
    pub uid: u64,
    #[serde(skip)]
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct EngineStatus {
    pub total_entries: u64,
    pub translated: u64,
    pub asr_done: bool,
    pub asr_watermark: f64,
    pub detected_language: Option<String>,
    pub current_message: String,
}

// ============================================================
// 字幕缓冲池 (线程安全, 按时间有序)
// ============================================================

#[derive(Default)]
struct SubtitleStore {
    entries: BTreeMap<u64, SubtitleEntry>, // key: start 微秒
    index: HashMap<u64, u64>,              // uid → start 微秒
    translating: HashSet<u64>,
    tries: HashMap<u64, u32>,
    asr_done: bool,
    asr_watermark: f64,
}

fn to_us(sec: f64) -> u64 {
    (sec.max(0.0) * 1_000_000.0) as u64
}

impl SubtitleStore {
    fn add(&mut self, entry: SubtitleEntry) {
        let mut key = to_us(entry.start);
        // 同一时刻的多条字幕错开 1µs, 避免互相覆盖
        while self.entries.contains_key(&key) {
            key += 1;
        }
        self.index.insert(entry.uid, key);
        self.asr_watermark = self.asr_watermark.max(entry.end);
        self.entries.insert(key, entry);
    }

    /// 待翻译条目: 距播放位置最近的优先 (马上要看到的字幕先译好), 并标记 translating
    fn pending(&mut self, n: usize, near_t: Option<f64>) -> Vec<(u64, String)> {
        let mut pend: Vec<(f64, u64, &SubtitleEntry)> = self
            .entries
            .values()
            .filter(|e| !e.done && !self.translating.contains(&e.uid))
            .map(|e| (((e.start + e.end) / 2.0), e.uid, e))
            .collect();
        if let Some(t) = near_t {
            pend.sort_by(|a, b| {
                (a.0 - t)
                    .abs()
                    .partial_cmp(&(b.0 - t).abs())
                    .unwrap_or(std::cmp::Ordering::Equal)
            });
        }
        let out = pend
            .into_iter()
            .take(n)
            .map(|(_, uid, e)| (uid, e.orig.clone()))
            .collect::<Vec<_>>();
        for (uid, _) in &out {
            self.translating.insert(*uid);
        }
        out
    }

    fn set_done(&mut self, uid: u64, zh: String) {
        self.translating.remove(&uid);
        if let Some(&key) = self.index.get(&uid) {
            if let Some(e) = self.entries.get_mut(&key) {
                e.zh = zh;
                e.done = true;
            }
        }
    }

    /// 翻译失败: 回队重试 (保留重试计数)
    fn reset_translating(&mut self, uids: &[u64]) {
        for uid in uids {
            self.translating.remove(uid);
        }
    }

    fn bump_tries(&mut self, uid: u64) -> u32 {
        let v = self.tries.entry(uid).or_insert(0);
        *v += 1;
        *v
    }

    fn get_at(&self, t: f64) -> Option<&SubtitleEntry> {
        // 不提前显示, 结束后稍作停留更自然 (与 Python 版一致)
        self.entries
            .range(..=to_us(t))
            .next_back()
            .map(|(_, e)| e)
            .filter(|e| e.end + 0.3 > t)
    }

    /// 某条字幕之前最近的 n 条已译文 (做翻译上下文)
    fn context_before(&self, uid: u64, n: usize) -> Vec<String> {
        let key = match self.index.get(&uid) {
            Some(k) => *k,
            None => return Vec::new(),
        };
        let mut ctx: Vec<String> = self
            .entries
            .range(..key)
            .rev()
            .filter(|(_, e)| e.done && !e.zh.is_empty())
            .map(|(_, e)| e.zh.clone())
            .take(n)
            .collect();
        ctx.reverse();
        ctx
    }

    fn stats(&self) -> (u64, u64) {
        let total = self.entries.len() as u64;
        let done = self.entries.values().filter(|e| e.done).count() as u64;
        (total, done)
    }

    fn clear(&mut self) {
        self.entries.clear();
        self.index.clear();
        self.translating.clear();
        self.tries.clear();
        self.asr_done = false;
        self.asr_watermark = 0.0;
    }

    // ---------- SRT 缓存 ----------

    fn save_srt(&self, path: &PathBuf) -> Result<(), String> {
        fn ts(sec: f64) -> String {
            let h = (sec / 3600.0) as u64;
            let m = ((sec % 3600.0) / 60.0) as u64;
            let s = (sec % 60.0) as u64;
            let ms = ((sec % 1.0) * 1000.0) as u64;
            format!("{:02}:{:02}:{:02},{:03}", h, m, s, ms)
        }
        let mut out = String::new();
        for (i, e) in self.entries.values().enumerate() {
            out.push_str(&format!(
                "{}\n{} --> {}\n{}\n{}\n\n",
                i + 1,
                ts(e.start),
                ts(e.end),
                e.orig,
                e.zh
            ));
        }
        // utf-8-sig BOM: 兼容 Windows 播放器
        std::fs::write(path, format!("\u{feff}{}", out))
            .map_err(|e| format!("写入 SRT 失败: {}", e))
    }

    /// 载入已有缓存; 成功返回条数
    fn load_srt(&mut self, path: &PathBuf, next_uid: &mut u64) -> usize {
        let txt = match std::fs::read_to_string(path) {
            Ok(t) => t.trim_start_matches('\u{feff}').to_string(),
            Err(_) => return 0,
        };
        let mut n = 0;
        for block in txt.split("\n\n") {
            let lines: Vec<&str> = block.lines().filter(|l| !l.trim().is_empty()).collect();
            if lines.len() >= 3 && lines[1].contains("-->") {
                let mut it = lines[1].split("-->");
                let (a, b) = match (it.next(), it.next()) {
                    (Some(a), Some(b)) => (srt_secs(a.trim()), srt_secs(b.trim())),
                    _ => continue,
                };
                let orig = lines[2].trim().to_string();
                let zh = lines.get(3).map(|s| s.trim().to_string()).unwrap_or_default();
                let uid = *next_uid;
                *next_uid += 1;
                let mut e = SubtitleEntry {
                    start: a,
                    end: b,
                    orig,
                    zh,
                    uid,
                    done: false,
                };
                if !e.zh.is_empty() {
                    e.done = true;
                }
                self.add(e);
                n += 1;
            }
        }
        if n > 0 {
            self.asr_done = true;
            self.asr_watermark = f64::MAX / 2.0;
        }
        n
    }
}

fn srt_secs(t: &str) -> f64 {
    // HH:MM:SS,mmm
    let parts: Vec<&str> = t.split(':').collect();
    if parts.len() != 3 {
        return 0.0;
    }
    let sec_ms: Vec<&str> = parts[2].split(',').collect();
    let (s, ms) = match (sec_ms.first(), sec_ms.get(1)) {
        (Some(s), Some(ms)) => (s.parse::<f64>().unwrap_or(0.0), ms.parse::<f64>().unwrap_or(0.0)),
        _ => (parts[2].parse::<f64>().unwrap_or(0.0), 0.0),
    };
    parts[0].parse::<f64>().unwrap_or(0.0) * 3600.0
        + parts[1].parse::<f64>().unwrap_or(0.0) * 60.0
        + s
        + ms / 1000.0
}

// ============================================================
// 识别结果清洗: 幻觉过滤 + 超长段落拆分 (移植自 Python engine.py)
// ============================================================

fn hallucination_re() -> &'static Regex {
    static RE: std::sync::OnceLock<Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(
            r"(?i)(thank(s| you) for watching|ご視聴|視聴ありがとうございました|字幕|amara\.org|subtitles? by|www\.[a-z0-9]|英文字幕|中文字幕)",
        )
        .unwrap()
    })
}

/// 把文本分成 n 组: 优先按标点, 其次按空格, 最后按长度
fn split_parts(text: &str, n: usize) -> Vec<String> {
    const PUNCTS: [char; 11] = ['。', '．', '！', '？', '!', '?', '.', '、', '，', ',', ';'];

    // 1. 按标点切
    let mut parts: Vec<String> = Vec::new();
    let mut cur = String::new();
    for ch in text.chars() {
        cur.push(ch);
        if PUNCTS.contains(&ch) {
            parts.push(cur.clone());
            cur.clear();
        }
    }
    if !cur.is_empty() {
        parts.push(cur);
    }
    parts.retain(|p| !p.trim().is_empty());

    // 2. 按空格切
    if parts.len() < n {
        let ws: Vec<String> = text
            .split_whitespace()
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if ws.len() > parts.len() {
            parts = ws;
        }
    }

    // 3. 按长度硬切
    if parts.len() < n {
        let chars: Vec<char> = text.chars().collect();
        let size = (chars.len() + n - 1) / n;
        parts = chars
            .chunks(size.max(1))
            .map(|c| c.iter().collect::<String>())
            .filter(|s| !s.is_empty())
            .collect();
    }

    // 重组进 n 个桶 (字符数均衡)
    let total: usize = parts.iter().map(|p| p.chars().count()).sum();
    let mut buckets: Vec<Vec<String>> = vec![Vec::new(); n];
    let mut acc = 0usize;
    let mut bi = 0usize;
    for p in parts {
        let len = p.chars().count();
        buckets[bi.min(n - 1)].push(p);
        acc += len;
        if bi < n - 1 && acc as f64 >= total as f64 / n as f64 * (bi + 1) as f64 {
            bi += 1;
        }
    }
    buckets
        .into_iter()
        .map(|b| b.join("").trim().to_string())
        .filter(|s| !s.is_empty())
        .collect()
}

fn add_cleaned_segment(store: &mut SubtitleStore, uid: &mut u64, start: f64, end: f64, text: &str) {
    let text = text.trim();
    if text.is_empty() || hallucination_re().is_match(text) {
        return;
    }
    let dur = end - start;
    let n = if dur > 7.0 || text.chars().count() > 60 {
        let n = ((dur / 5.0).ceil() as usize).max((text.chars().count() / 45) as usize).max(2);
        n.min(((dur / 1.5).ceil() as usize).max(2))
    } else {
        0
    };
    if n >= 2 {
        let parts = split_parts(text, n);
        if parts.len() >= 2 {
            let total_chars: usize = parts.iter().map(|p| p.chars().count()).sum();
            let mut cur = start;
            for p in parts {
                let d = dur * p.chars().count() as f64 / total_chars as f64;
                store.add(SubtitleEntry {
                    start: cur,
                    end: (cur + d).min(end),
                    orig: p,
                    zh: String::new(),
                    uid: gen_uid(uid),
                    done: false,
                });
                cur += d;
            }
            return;
        }
    }
    store.add(SubtitleEntry {
        start,
        end,
        orig: text.to_string(),
        zh: String::new(),
        uid: gen_uid(uid),
        done: false,
    });
}

fn gen_uid(counter: &mut u64) -> u64 {
    let id = *counter;
    *counter += 1;
    id
}

// ============================================================
// 共享模型缓存 (预载 + 播放器/批量任务复用, 不重复加载)
// ============================================================

pub struct ModelCache {
    whisper: Mutex<Option<Arc<WhisperEngine>>>,
    translate: Mutex<Option<Arc<Mutex<TranslateEngine>>>>,
}

impl ModelCache {
    pub fn new() -> Self {
        Self {
            whisper: Mutex::new(None),
            translate: Mutex::new(None),
        }
    }

    fn log(msg: &str) {
        eprintln!("[SubPilot] {}", msg);
    }

    pub fn get_whisper(&self) -> Result<Arc<WhisperEngine>, String> {
        let mut guard = self.whisper.lock().map_err(|e| e.to_string())?;
        if let Some(w) = guard.as_ref() {
            return Ok(Arc::clone(w));
        }
        let path = WhisperEngine::find_model()
            .ok_or_else(|| "找不到 Whisper 模型 (models/whisper-turbo/ggml-model.bin)".to_string())?;
        Self::log(&format!("加载 Whisper 模型: {}", path.display()));
        let w = Arc::new(WhisperEngine::new(&path)?);
        *guard = Some(Arc::clone(&w));
        Ok(w)
    }

    pub fn get_translate(&self) -> Result<Arc<Mutex<TranslateEngine>>, String> {
        let mut guard = self.translate.lock().map_err(|e| e.to_string())?;
        if let Some(t) = guard.as_ref() {
            return Ok(Arc::clone(t));
        }
        let path = TranslateEngine::find_model()
            .ok_or_else(|| "找不到翻译模型 (models/qwen3-4b-q4km.gguf)".to_string())?;
        Self::log(&format!("加载翻译模型: {}", path.display()));
        let t = Arc::new(Mutex::new(TranslateEngine::new(&path)?));
        *guard = Some(Arc::clone(&t));
        Ok(t)
    }

    /// 后台预载 (软件启动时调用, 打开视频时零等待)
    pub fn preload(&self) {
        if let Err(e) = self.get_whisper() {
            Self::log(&format!("识别模型预载失败: {}", e));
        }
        if let Err(e) = self.get_translate() {
            Self::log(&format!("翻译模型预载失败: {}", e));
        }
    }
}

// ============================================================
// 字幕引擎 (whisper 识别 + llama 翻译)
// ============================================================

pub struct SubtitleEngine {
    store: Arc<Mutex<SubtitleStore>>,
    status: Arc<Mutex<EngineStatus>>,
    running: Arc<AtomicBool>,
    asr_thread: Option<std::thread::JoinHandle<()>>,
    tr_thread: Option<std::thread::JoinHandle<()>>,
    uid_counter: Arc<AtomicU64>,
    /// seek 触发的识别重启点
    restart_from: Arc<Mutex<Option<f64>>>,
    /// 拖动进度条期间暂停识别/翻译, 让核给视频解码 (松手恢复)
    paused: Arc<AtomicBool>,
    /// 播放器上报的当前位置 (翻译优先级参考)
    playhead: Arc<Mutex<f64>>,
    /// 当前视频 (导出 SRT 用)
    current_video: Mutex<Option<String>>,
    models: Arc<ModelCache>,
}

impl SubtitleEngine {
    pub fn new(models: Arc<ModelCache>) -> Self {
        Self {
            store: Arc::new(Mutex::new(SubtitleStore::default())),
            status: Arc::new(Mutex::new(EngineStatus::default())),
            running: Arc::new(AtomicBool::new(false)),
            asr_thread: None,
            tr_thread: None,
            uid_counter: Arc::new(AtomicU64::new(1)),
            restart_from: Arc::new(Mutex::new(None)),
            paused: Arc::new(AtomicBool::new(false)),
            playhead: Arc::new(Mutex::new(0.0)),
            current_video: Mutex::new(None),
            models,
        }
    }

    fn set_msg(&self, msg: &str) {
        if let Ok(mut st) = self.status.lock() {
            st.current_message = msg.to_string();
        }
    }

    /// 启动引擎; 已有 SRT 缓存则直接使用, 否则起识别+翻译线程
    pub fn start(
        &mut self,
        video_path: &str,
        language: Option<&str>,
        target: &str,
    ) -> Result<(), String> {
        self.stop();

        // 每次启动用全新的会话状态(store/running/队列), 旧线程持旧 Arc 自行退出,
        // 识别中的 whisper 块还要跑几十秒 — 丢后台线程收尸, 不阻塞本次启动与状态查询
        self.store = Arc::new(Mutex::new(SubtitleStore::default()));
        self.status = Arc::new(Mutex::new(EngineStatus::default()));
        self.running = Arc::new(AtomicBool::new(true));
        self.restart_from = Arc::new(Mutex::new(None));
        self.uid_counter = Arc::new(AtomicU64::new(1));

        if let Ok(mut v) = self.current_video.lock() {
            *v = Some(video_path.to_string());
        }

        // SRT 缓存: 同视频二次打开秒出
        let cache = paths::srt_cache_path(video_path);
        {
            let mut store = self.store.lock().map_err(|e| e.to_string())?;
            let mut uid = self.uid_counter.load(Ordering::SeqCst);
            let n = store.load_srt(&cache, &mut uid);
            self.uid_counter.store(uid, Ordering::SeqCst);
            if n > 0 {
                self.set_msg(&format!("✓ 使用已有字幕缓存 ({})", n));
                if let Ok(mut st) = self.status.lock() {
                    st.asr_done = true;
                }
                return Ok(());
            }
        }

        let store = Arc::clone(&self.store);
        let status = Arc::clone(&self.status);
        let running = Arc::clone(&self.running);
        let restart = Arc::clone(&self.restart_from);
        let paused = Arc::clone(&self.paused);
        let playhead = Arc::clone(&self.playhead);
        let uid_counter = Arc::clone(&self.uid_counter);
        let models = Arc::clone(&self.models);
        running.store(true, Ordering::SeqCst);

        let video = video_path.to_string();
        let lang = language.map(|s| s.to_string());
        let tgt = target.to_string();

        // ========== 线程 1: Whisper 分块识别 (追赶式) ==========
        let store_asr = Arc::clone(&store);
        let status_asr = Arc::clone(&status);
        let running_asr = Arc::clone(&running);
        let restart_asr = Arc::clone(&restart);
        let models_asr = Arc::clone(&models);
        let paused_asr = Arc::clone(&paused);
        self.asr_thread = Some(std::thread::spawn(move || {
            if let Err(e) = run_asr(
                &video,
                &lang,
                &store_asr,
                &status_asr,
                &restart_asr,
                &paused_asr,
                &running_asr,
                &models_asr,
                &uid_counter,
            ) {
                if let Ok(mut st) = status_asr.lock() {
                    st.current_message = format!("识别错误: {}", e);
                }
            }
        }));

        // ========== 线程 2: LLM 翻译 ==========
        let store_tr = Arc::clone(&store);
        let status_tr = Arc::clone(&status);
        let running_tr = Arc::clone(&running);
        let models_tr = Arc::clone(&models);
        let paused_tr = Arc::clone(&paused);
        self.tr_thread = Some(std::thread::spawn(move || {
            if let Err(e) = run_translation(&store_tr, &status_tr, &playhead, &paused_tr, &running_tr, &models_tr, &tgt) {
                if let Ok(mut st) = status_tr.lock() {
                    st.current_message = format!("翻译错误: {}", e);
                }
            }
        }));

        Ok(())
    }

    pub fn stop(&mut self) {
        self.running.store(false, Ordering::SeqCst);
        // 后台收尸: 识别中的 whisper 块还要跑几十秒, 不在这里阻塞等它
        if let Some(t) = self.asr_thread.take() {
            std::thread::spawn(move || {
                let _ = t.join();
            });
        }
        if let Some(t) = self.tr_thread.take() {
            std::thread::spawn(move || {
                let _ = t.join();
            });
        }
        if let Ok(mut s) = self.store.lock() {
            s.clear();
        }
        if let Ok(mut st) = self.status.lock() {
            *st = EngineStatus::default();
        }
        if let Ok(mut r) = self.restart_from.lock() {
            *r = None;
        }
    }

    pub fn get_at(&self, t: f64) -> Option<SubtitleEntry> {
        self.store.lock().ok()?.get_at(t).cloned()
    }

    pub fn status(&self) -> EngineStatus {
        let mut st = self.status.lock().map(|s| s.clone()).unwrap_or_default();
        if let Ok(store) = self.store.lock() {
            let (total, done) = store.stats();
            st.total_entries = total;
            st.translated = done;
            st.asr_watermark = store.asr_watermark;
            st.asr_done = store.asr_done;
        }
        st
    }

    /// 拖动进度条期间暂停后台计算 (让核给视频解码), 松手恢复
    pub fn set_paused(&self, p: bool) {
        self.paused.store(p, Ordering::SeqCst);
    }

    /// 播放器每帧上报当前位置
    pub fn set_playhead(&self, t: f64) {
        if let Ok(mut p) = self.playhead.lock() {
            *p = t;
        }
    }

    /// 播放器拖动后调用: 目标区域没识别就从目标点前 3s 优先补识别
    pub fn seek_notify(&self, t: f64) {
        let covered = self
            .store
            .lock()
            .map(|s| s.get_at(t).is_some())
            .unwrap_or(true);
        if covered {
            return;
        }
        if let Ok(mut r) = self.restart_from.lock() {
            *r = Some((t - 3.0).max(0.0));
        }
    }

    /// 导出 SRT 到视频旁 (同时充当缓存)
    pub fn export_srt(&self) -> Result<String, String> {
        let video = self
            .current_video
            .lock()
            .map_err(|e| e.to_string())?
            .clone()
            .ok_or("尚未打开视频")?;
        let path = paths::srt_cache_path(&video);
        self.store
            .lock()
            .map_err(|e| e.to_string())?
            .save_srt(&path)?;
        Ok(path.to_string_lossy().to_string())
    }

    /// 导出 SRT 到指定路径 (批量导出用: <视频名>.srt)
    pub fn export_srt_as(&self, out_path: &str) -> Result<String, String> {
        self.store
            .lock()
            .map_err(|e| e.to_string())?
            .save_srt(&PathBuf::from(out_path))?;
        Ok(out_path.to_string())
    }
}

// ============================================================
// 识别线程: 抽音频 → 分块 whisper → 清洗入库
// ============================================================

fn run_asr(
    video: &str,
    lang: &Option<String>,
    store: &Arc<Mutex<SubtitleStore>>,
    status: &Arc<Mutex<EngineStatus>>,
    restart: &Arc<Mutex<Option<f64>>>,
    paused: &AtomicBool,
    running: &AtomicBool,
    models: &Arc<ModelCache>,
    uid_counter: &Arc<AtomicU64>,
) -> Result<(), String> {
    fn set_msg(status: &Arc<Mutex<EngineStatus>>, msg: &str) {
        if let Ok(mut st) = status.lock() {
            st.current_message = msg.to_string();
        }
    }

    set_msg(status, "音轨抽取中...");
    let cache_dir = std::env::temp_dir();
    let samples = crate::audio::extract_audio_16k(video, &cache_dir)?;
    let total_sec = samples.len() as f64 / 16000.0;

    set_msg(status, "识别引擎加载中...");
    let whisper = {
        let _ml = ML_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        models.get_whisper()?
    };
    let params = WhisperParams {
        language: lang.clone(),
    };

    set_msg(status, "开始识别(追赶播放进度)...");
    let mut start_from = 0.0f64;
    // seek/启动后的第一块用小块: 新位置字幕几秒内可出 (对齐 Python 版流式响应性),
    // 之后恢复大块保证识别质量
    let mut first_chunk = true;
    loop {
        if !running.load(Ordering::SeqCst) {
            return Ok(());
        }
        // 拖动进度条期间暂停识别, 让核给视频解码
        while paused.load(Ordering::SeqCst) && running.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(100));
        }

        // seek 请求: 优先识别跳转目标处
        let req = restart.lock().ok().and_then(|mut r| r.take());
        if let Some(r) = req {
            start_from = r;
            first_chunk = true;
            if let Ok(mut s) = store.lock() {
                s.asr_done = false;
            }
            set_msg(
                status,
                &format!("↻ 跳转, 优先识别 {:02}:{:02} 处", (r / 60.0) as u64, (r % 60.0) as u64),
            );
        }

        if start_from >= total_sec - 0.5 {
            // 本轮跑完: 常驻待命, 随时响应新的跳转请求
            if let Ok(mut s) = store.lock() {
                s.asr_done = true;
            }
            set_msg(status, "识别完成, 等翻译收尾...");
            std::thread::sleep(Duration::from_secs(2));
            continue;
        }

        let chunk_len = if first_chunk { 20.0 } else { ASR_CHUNK_SEC };
        let chunk_end = (start_from + chunk_len).min(total_sec);
        first_chunk = false;
        let segs = {
            let _ml = ML_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            whisper.transcribe_clip(
                &samples,
                start_from,
                chunk_end,
                &params,
            )?
        };

        {
            let mut s = store.lock().map_err(|e| e.to_string())?;
            let mut uid = uid_counter.load(Ordering::SeqCst);
            for seg in segs {
                if !running.load(Ordering::SeqCst) {
                    return Ok(());
                }
                add_cleaned_segment(&mut s, &mut uid, seg.start, seg.end, &seg.text);
            }
            uid_counter.store(uid, Ordering::SeqCst);
        }

        start_from = chunk_end;
    }
}

// ============================================================
// 翻译线程: 按播放位置优先 → 批量带上下文翻译 → 失败重试兜底
// ============================================================

fn run_translation(
    store: &Arc<Mutex<SubtitleStore>>,
    status: &Arc<Mutex<EngineStatus>>,
    playhead: &Arc<Mutex<f64>>,
    paused: &AtomicBool,
    running: &AtomicBool,
    models: &Arc<ModelCache>,
    target: &str,
) -> Result<(), String> {
    fn set_msg(status: &Arc<Mutex<EngineStatus>>, msg: &str) {
        if let Ok(mut st) = status.lock() {
            st.current_message = msg.to_string();
        }
    }

    let mut llm = None;
    let mut announced_done = false;

    loop {
        if !running.load(Ordering::SeqCst) {
            return Ok(());
        }
        // 拖动进度条期间暂停翻译推理
        while paused.load(Ordering::SeqCst) && running.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(100));
        }

        // 固定小批次: 跳转后最多等一批就能轮到新位置
        let near_t = playhead.lock().ok().map(|p| *p);
        let batch = store
            .lock()
            .map(|mut s| s.pending(4, near_t))
            .unwrap_or_default();

        if batch.is_empty() {
            let (total, done) = store.lock().map(|s| s.stats()).unwrap_or((0, 0));
            let asr_done = store.lock().map(|s| s.asr_done).unwrap_or(false);
            if asr_done && total > 0 && done >= total && !announced_done {
                announced_done = true;
                set_msg(status, "✓ 字幕全部就绪");
            }
            std::thread::sleep(Duration::from_millis(if announced_done { 2000 } else { 400 }));
            continue;
        }
        announced_done = false;

        // 懒加载翻译模型 (无预载时兜底)
        if llm.is_none() {
            set_msg(status, "翻译模型加载中...");
            let t = {
                let _ml = ML_LOCK.lock().unwrap_or_else(|e| e.into_inner());
                models.get_translate()?
            };
            llm = Some(t);
        }
        let llm = llm.as_ref().unwrap();

        // 取前文已译文做上下文, 保证术语/人名一致
        let ctx = store
            .lock()
            .map(|s| s.context_before(batch[0].0, 2))
            .unwrap_or_default();

        set_msg(status, &format!("翻译 {} 条...", batch.len()));
        let result = {
            let _ml = ML_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            llm.lock().map_err(|e| e.to_string())?.translate_batch(&batch, &ctx, target)
        };

        match result {
            Ok(translations) => {
                let mut s = store.lock().map_err(|e| e.to_string())?;
                let got: HashSet<u64> = translations
                    .iter()
                    .filter_map(|r| batch.get(r.id.saturating_sub(1)).map(|(uid, _)| *uid))
                    .collect();
                for r in &translations {
                    if let Some((uid, _)) = batch.get(r.id.saturating_sub(1)) {
                        s.set_done(*uid, r.zh.clone());
                    }
                }
                // 该批缺失的条目: 重试 (最多3次, 超限用原文避免死循环)
                for (uid, orig) in &batch {
                    if !got.contains(uid) {
                        if s.bump_tries(*uid) >= 3 {
                            s.set_done(*uid, orig.clone());
                            set_msg(status, "一条字幕多次翻译失败, 暂以原文显示");
                        }
                    }
                }
            }
            Err(e) => {
                let uids: Vec<u64> = batch.iter().map(|(uid, _)| *uid).collect();
                if let Ok(mut s) = store.lock() {
                    s.reset_translating(&uids);
                }
                set_msg(status, &format!("翻译批次失败重试: {:.80}", e));
                std::thread::sleep(Duration::from_secs(1));
            }
        }
    }
}
