// SubPilot — 字幕引擎核心 (追赶式预跑, 原生 Rust ML)
//
// 架构: whisper 识别(读文件不等播放) → LLM 带上下文批量翻译 → BTreeMap 缓冲池
//       播放器按播放位置取字幕; 拖动进度条时识别从目标点重启

use crate::whisper_engine::{WhisperEngine, WhisperParams};
use crate::translate::TranslateEngine;
use crate::audio;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

// ============================================================
// 数据结构
// ============================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubtitleEntry {
    pub start: f64,
    pub end: f64,
    pub orig: String,
    pub zh: String,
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
    entries: BTreeMap<u64, SubtitleEntry>,
    asr_done: bool,
    asr_watermark: f64,
}

fn to_us(sec: f64) -> u64 { (sec * 1_000_000.0) as u64 }
fn from_us(us: u64) -> f64 { us as f64 / 1_000_000.0 }
pub use from_us as _from_us; // 抑制 unused 警告

impl SubtitleStore {
    fn add(&mut self, entry: SubtitleEntry) {
        let end = entry.end;
        self.entries.insert(to_us(entry.start), entry);
        self.asr_watermark = self.asr_watermark.max(end);
    }

    fn get_at(&self, t: f64) -> Option<&SubtitleEntry> {
        self.entries
            .range(..=to_us(t + 0.2))
            .next_back()
            .map(|(_, e)| e)
            .filter(|e| e.end + 0.3 >= t)
    }

    fn stats(&self) -> (u64, u64) {
        let total = self.entries.len() as u64;
        let done = self.entries.values().filter(|e| e.done).count() as u64;
        (total, done)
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
    /// 翻译待处理队列 (识别线程 → 翻译线程)
    tr_queue: Arc<Mutex<Vec<SubtitleEntry>>>,
}

impl SubtitleEngine {
    pub fn new() -> Self {
        Self {
            store: Arc::new(Mutex::new(SubtitleStore::default())),
            status: Arc::new(Mutex::new(EngineStatus::default())),
            running: Arc::new(AtomicBool::new(false)),
            asr_thread: None,
            tr_thread: None,
            tr_queue: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// 启动引擎
    pub fn start(&mut self, video_path: &str, language: Option<&str>, target: &str) -> Result<(), String> {
        self.stop();

        let store = Arc::clone(&self.store);
        let status = Arc::clone(&self.status);
        let running = Arc::clone(&self.running);
        let tr_queue = Arc::clone(&self.tr_queue);
        running.store(true, Ordering::SeqCst);

        let video = video_path.to_string();
        let lang = language.map(|s| s.to_string());
        let tgt = target.to_string();

        // ========== 线程 1: Whisper 识别 ==========
        let store_asr = Arc::clone(&store);
        let status_asr = Arc::clone(&status);
        let queue_asr = Arc::clone(&tr_queue);

        self.asr_thread = Some(std::thread::spawn(move || {
            if let Err(e) = run_asr(&video, &lang, &store_asr, &status_asr, &queue_asr, &running) {
                if let Ok(mut st) = status_asr.lock() {
                    st.current_message = format!("识别错误: {}", e);
                }
            }
        }));

        // ========== 线程 2: LLM 翻译 ==========
        let store_tr = Arc::clone(&store);
        let status_tr = Arc::clone(&status);
        let queue_tr = Arc::clone(&tr_queue);
        let running_tr = Arc::clone(&running);
        let tgt_tr = tgt;

        self.tr_thread = Some(std::thread::spawn(move || {
            if let Err(e) = run_translation(&store_tr, &status_tr, &queue_tr, &running_tr, &tgt_tr) {
                if let Ok(mut st) = status_tr.lock() {
                    st.current_message = format!("翻译错误: {}", e);
                }
            }
        }));

        Ok(())
    }

    pub fn stop(&mut self) {
        self.running.store(false, Ordering::SeqCst);
        if let Some(t) = self.asr_thread.take() { let _ = t.join(); }
        if let Some(t) = self.tr_thread.take() { let _ = t.join(); }
        if let Ok(mut s) = self.store.lock() { *s = SubtitleStore::default(); }
        if let Ok(mut q) = self.tr_queue.lock() { q.clear(); }
        if let Ok(mut st) = self.status.lock() { *st = EngineStatus::default(); }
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
        }
        st
    }
}

// ============================================================
// 识别线程
// ============================================================

fn run_asr(
    video: &str,
    lang: &Option<String>,
    store: &Arc<Mutex<SubtitleStore>>,
    status: &Arc<Mutex<EngineStatus>>,
    queue: &Arc<Mutex<Vec<SubtitleEntry>>>,
    running: &AtomicBool,
) -> Result<(), String> {
    // 更新状态
    if let Ok(mut st) = status.lock() { st.current_message = "音频抽取中...".into(); }

    // 1. 抽取音频
    let cache_dir = std::env::temp_dir();
    let samples = audio::extract_audio_16k(video, &cache_dir)?;

    // 2. 加载 Whisper 模型
    if let Ok(mut st) = status.lock() { st.current_message = "Whisper 模型加载中...".into(); }
    let model_path = WhisperEngine::find_model();
    let whisper = WhisperEngine::new(&model_path)?;

    // 3. 识别
    if let Ok(mut st) = status.lock() { st.current_message = "识别中(追赶播放)...".into(); }
    let params = WhisperParams { language: lang.clone() };
    let segments = whisper.transcribe(&samples, &params)?;

    // 4. 入库 + 推入翻译队列
    for seg in segments {
        if !running.load(Ordering::SeqCst) { break; }
        let entry = SubtitleEntry {
            start: seg.start,
            end: seg.end,
            orig: seg.text,
            zh: String::new(),
            done: false,
        };
        if let Ok(mut s) = store.lock() { s.add(entry.clone()); }
        if let Ok(mut q) = queue.lock() { q.push(entry); }
    }

    if let Ok(mut s) = store.lock() { s.asr_done = true; }
    if let Ok(mut st) = status.lock() {
        st.asr_done = true;
        st.current_message = "识别完成, 等翻译收尾".into();
    }
    Ok(())
}

// ============================================================
// 翻译线程
// ============================================================

fn run_translation(
    store: &Arc<Mutex<SubtitleStore>>,
    status: &Arc<Mutex<EngineStatus>>,
    queue: &Arc<Mutex<Vec<SubtitleEntry>>>,
    running: &AtomicBool,
    target: &str,
) -> Result<(), String> {
    // 等待第一批字幕
    loop {
        if !running.load(Ordering::SeqCst) { return Ok(()); }
        if queue.lock().map(|q| !q.is_empty()).unwrap_or(false) { break; }
        std::thread::sleep(std::time::Duration::from_millis(500));
    }

    // 加载翻译模型
    if let Ok(mut st) = status.lock() { st.current_message = "翻译模型加载中...".into(); }
    let model_path = TranslateEngine::find_model();
    let llm = TranslateEngine::new(&model_path)?;

    // 已翻译的上下文 (最近 2 条)
    let mut context: Vec<String> = Vec::new();
    let mut batch: Vec<(usize, String)> = Vec::new();

    loop {
        if !running.load(Ordering::SeqCst) { return Ok(()); }

        // 取一批待翻译 (最多 4 条, 播放点附近优先)
        batch.clear();
        {
            let mut q = queue.lock().map_err(|e| e.to_string())?;
            while batch.len() < 4 && !q.is_empty() {
                let entry = q.remove(0);
                batch.push((batch.len(), entry.orig));
            }
        }

        if batch.is_empty() {
            // 队列空: 检查是否全部完成
            let (total, done) = store.lock().map(|s| s.stats()).unwrap_or((0, 0));
            let asr_done = store.lock().map(|s| s.asr_done).unwrap_or(false);
            if asr_done && done >= total && total > 0 {
                if let Ok(mut st) = status.lock() {
                    st.current_message = "✓ 字幕全部就绪".into();
                }
                return Ok(());
            }
            std::thread::sleep(std::time::Duration::from_millis(1000));
            continue;
        }

        // 调用 LLM 批量翻译
        if let Ok(mut st) = status.lock() {
            st.current_message = format!("翻译 {} 条...", batch.len());
        }

        match llm.translate_batch(&batch, &context, target) {
            Ok(results) => {
                // 写回 store
                if let Ok(mut s) = store.lock() {
                    for r in &results {
                        // 找到对应条目更新
                        for (_, entry) in s.entries.iter_mut() {
                            if !entry.done && entry.orig == batch[r.id.saturating_sub(1)].1 {
                                entry.zh = r.zh.clone();
                                entry.done = true;
                                context.push(r.zh.clone());
                                if context.len() > 2 { context.remove(0); }
                                break;
                            }
                        }
                    }
                }
            }
            Err(e) => {
                eprintln!("翻译批次失败: {}", e);
                std::thread::sleep(std::time::Duration::from_secs(1));
            }
        }
    }
}
