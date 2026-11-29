// SubPilot — 字幕引擎核心 (追赶式预跑, 原生 Rust ML)
//
// 架构: whisper 分块识别(读文件不等播放) → LLM 带上下文批量翻译 → BTreeMap 缓冲池
//       播放器按播放位置取字幕; 拖动进度条时识别从目标点重启优先补字幕

use crate::inference::{self, Capabilities, DeviceState, InferenceMode, InferenceStatus, ModelLoadStage};
use crate::paths;
use crate::translate::TranslateEngine;
use crate::whisper_engine::{WhisperEngine, WhisperParams};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// ASR 分块大小: 越小 seek 响应越快, 但块边界切词风险越大
const ASR_CHUNK_SEC: f64 = 60.0;

#[cfg(test)]
mod session_tests {
    use super::*;

    #[test]
    fn opening_cached_video_isolates_paused_and_playhead() {
        let mut engine = SubtitleEngine::new(Arc::new(ModelCache::new()));
        engine.set_paused(true);
        engine.set_playhead(240.0);
        let old_paused = Arc::clone(&engine.paused);
        let old_playhead = Arc::clone(&engine.playhead);
        let dir =
            std::env::temp_dir().join(format!("subpilot-session-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let video = dir.join("cached.mp4");
        let cache = paths::srt_cache_path(video.to_str().unwrap());
        std::fs::write(&cache, "1\n00:00:00,000 --> 00:00:01,000\nhello\n你好\n\n").unwrap();
        engine
            .start(video.to_str().unwrap(), Some("en"), "简体中文")
            .unwrap();
        assert!(!engine.paused.load(Ordering::SeqCst));
        assert_eq!(*engine.playhead.lock().unwrap(), 0.0);
        assert!(!Arc::ptr_eq(&old_paused, &engine.paused));
        assert!(!Arc::ptr_eq(&old_playhead, &engine.playhead));
        engine.stop();
        std::fs::remove_file(cache).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn online_vod_seek_prioritizes_target_but_live_does_not_restart() {
        let engine = SubtitleEngine::new(Arc::new(ModelCache::new()));
        *engine.current_video.lock().unwrap() = Some("http://localhost/video.m3u8".into());
        engine.seek_notify(200.0);
        assert_eq!(*engine.restart_from.lock().unwrap(), None);
        engine.set_stream_info(true, 312.0);
        assert_eq!(*engine.restart_from.lock().unwrap(), Some(197.0));
        engine.seek_notify(280.0);
        assert_eq!(*engine.restart_from.lock().unwrap(), Some(277.0));
        let snap = engine.seek_epoch.load(Ordering::SeqCst);
        engine.set_paused(true);
        assert!(engine.seek_epoch.load(Ordering::SeqCst) > snap);
    }

    #[test]
    fn covered_seek_still_preempts_translation_and_invalid_time_is_ignored() {
        let engine = SubtitleEngine::new(Arc::new(ModelCache::new()));
        engine.store.lock().unwrap().add_covered(0.0, 100.0);
        engine.seek_notify(50.0);
        assert_eq!(engine.seek_epoch.load(Ordering::SeqCst), 1);
        assert_eq!(*engine.restart_from.lock().unwrap(), None);
        engine.seek_notify(200.0);
        assert_eq!(*engine.restart_from.lock().unwrap(), Some(197.0));
        engine.seek_notify(50.0);
        assert_eq!(*engine.restart_from.lock().unwrap(), None);
        engine.seek_notify(f64::INFINITY);
        engine.set_playhead(f64::NAN);
        assert_eq!(*engine.playhead.lock().unwrap(), 50.0);
    }

    #[test]
    fn vod_windows_end_before_covered_tail_and_bound_long_downloads() {
        let mut store = SubtitleStore::default();
        store.add_covered(277.0, 312.0);
        assert_eq!(store.gap_from(280.0, 312.0), None);
        assert_eq!(store.gap_from(0.0, 312.0), Some((0.0, 277.0)));
        // 回填0..180后，只取180..277，不能重新识别277..312。
        store.add_covered(0.0, 180.0);
        assert_eq!(store.first_gap(312.0), Some((180.0, 277.0)));
        store.add_covered(180.0, 277.0);
        assert_eq!(store.first_gap(312.0), None);
        assert_eq!(
            SubtitleStore::default().gap_from(0.0, 7200.0),
            Some((0.0, 7200.0))
        );
    }

    #[test]
    fn duration_ready_publishes_vod_capability_before_extraction_starts() {
        let engine = Arc::new(SubtitleEngine::new(Arc::new(ModelCache::new())));
        *engine.stream_duration.lock().unwrap() = -1.0;
        let reader = Arc::clone(&engine);
        let thread = std::thread::spawn(move || {
            while *reader.stream_duration.lock().unwrap() < 0.0 {
                std::thread::yield_now();
            }
            assert!(reader.online_seekable.load(Ordering::SeqCst));
        });
        engine.set_stream_info(true, 7200.0);
        thread.join().unwrap();
    }
}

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
    /// 已识别覆盖区间 (合并有序): 有字幕≠已识别(静音段无字幕但已覆盖),
    /// 空洞 = 被 seek 抢占/跳过、待后台回填的区段
    covered: Vec<(f64, f64)>,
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
        self.covered.clear();
    }

    // ---------- 识别覆盖账本 ----------

    /// 登记一段已识别区间并保持合并有序
    fn add_covered(&mut self, a: f64, b: f64) {
        if b <= a {
            return;
        }
        self.covered.push((a, b));
        self.covered
            .sort_by(|x, y| x.0.partial_cmp(&y.0).unwrap_or(std::cmp::Ordering::Equal));
        let mut merged: Vec<(f64, f64)> = Vec::with_capacity(self.covered.len());
        for (a, b) in self.covered.drain(..) {
            match merged.last_mut() {
                Some(last) if a <= last.1 + 0.5 => last.1 = last.1.max(b),
                _ => merged.push((a, b)),
            }
        }
        self.covered = merged;
    }

    /// 时间点是否已被识别覆盖 (静音区无字幕但已覆盖, seek 到此不应重启识别)
    // 找目标之后的首个未覆盖区间，抽取窗口不跨越已完成字幕。
    fn gap_from(&self, from: f64, total: f64) -> Option<(f64, f64)> {
        let mut cursor = from;
        for (a, b) in &self.covered {
            if *b <= cursor {
                continue;
            }
            if *a > cursor + 0.5 {
                return Some((cursor, a.min(total)));
            }
            cursor = cursor.max(*b);
            if cursor >= total {
                return None;
            }
        }
        if cursor + 0.5 < total {
            Some((cursor, total))
        } else {
            None
        }
    }

    fn covers(&self, t: f64) -> bool {
        self.covered.iter().any(|(a, b)| t >= *a && t < *b)
    }

    /// [0, total] 内最早的识别空洞 (全片无缝则 None)
    fn first_gap(&self, total: f64) -> Option<(f64, f64)> {
        let mut cursor = 0.0f64;
        for (a, b) in &self.covered {
            if *a > cursor + 0.5 {
                return Some((cursor, a.min(total)));
            }
            cursor = cursor.max(*b);
            if cursor >= total {
                return None;
            }
        }
        if cursor + 0.5 < total {
            Some((cursor, total))
        } else {
            None
        }
    }

    // ---------- SRT 缓存 ----------

    fn save_srt(&self, path: &PathBuf) -> Result<(), String> {
        // utf-8-sig BOM: 兼容 Windows 播放器
        std::fs::write(path, self.srt_text()).map_err(|e| format!("写入 SRT 失败: {}", e))
    }

    /// 完整 SRT 文本 (含 BOM, 供前端"另存为"对话框使用)
    fn srt_text(&self) -> String {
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
        format!("\u{feff}{}", out)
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
                let zh = lines
                    .get(3)
                    .map(|s| s.trim().to_string())
                    .unwrap_or_default();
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
            // SRT 缓存视为全片已覆盖
            self.add_covered(0.0, f64::MAX / 4.0);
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
        (Some(s), Some(ms)) => (
            s.parse::<f64>().unwrap_or(0.0),
            ms.parse::<f64>().unwrap_or(0.0),
        ),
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

    // joiner 由切分方式决定: 标点切不丢字符(空串拼接还原原文);
    // 空格切必须用空格拼回, 否则拉丁文单词会黏连成一块
    let mut joiner = "";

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

    let has_space = text.contains(' ');

    // 2. 按空格切 (拉丁文无标点时的主路径)
    if parts.len() < n && has_space {
        let ws: Vec<String> = text
            .split_whitespace()
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if ws.len() > parts.len() {
            parts = ws;
            joiner = " ";
        }
    }

    // 3. 按长度硬切: 只用于无空格文本 (CJK); 拉丁文硬切会把单词拦腰斩断,
    // 宁可少返回几组 (调用方按 parts.len() 判断, 少于 2 组则不拆)
    if parts.len() < n && !has_space {
        let chars: Vec<char> = text.chars().collect();
        let size = (chars.len() + n - 1) / n;
        parts = chars
            .chunks(size.max(1))
            .map(|c| c.iter().collect::<String>())
            .filter(|s| !s.trim().is_empty())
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
        .map(|b| b.join(joiner).trim().to_string())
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
        let n = ((dur / 5.0).ceil() as usize)
            .max((text.chars().count() / 45) as usize)
            .max(2);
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
    cache: Mutex<CachedModels>,
    status: Mutex<InferenceStatus>,
}

#[derive(Default)]
struct CachedModels {
    whisper: Option<Arc<WhisperEngine>>,
    translate: Option<Arc<Mutex<TranslateEngine>>>,
    plan: Option<inference::DevicePlan>,
}

impl ModelCache {
    pub fn new() -> Self {
        Self::with_mode(InferenceMode::default())
    }

    pub fn with_mode(mode: InferenceMode) -> Self {
        Self {
            cache: Mutex::new(CachedModels::default()),
            status: Mutex::new(InferenceStatus::new(mode)),
        }
    }

    pub fn inference_status(&self) -> InferenceStatus {
        self.status.lock().unwrap().clone()
    }

    fn prepare_plan(&self, cache: &mut CachedModels) -> Result<(), String> {
        if cache.plan.is_some() {
            return Ok(());
        }
        let bytes = |path: Option<PathBuf>| {
            path.and_then(|p| std::fs::metadata(p).ok())
                .map(|m| m.len())
        };
        let whisper_bytes = bytes(WhisperEngine::find_model());
        let translate_bytes = bytes(TranslateEngine::find_model());
        let mode = self.status.lock().unwrap().active_mode;
        if mode == InferenceMode::Auto && (whisper_bytes.is_none() || translate_bytes.is_none()) {
            return Err("自动设备分配等待两个模型下载完整".into());
        }
        let caps = Capabilities::compiled();
        let free = if mode == InferenceMode::Auto
            && (caps.whisper || caps.translate)
            && whisper_bytes.is_some()
            && translate_bytes.is_some()
        {
            inference::query_free_gib()
        } else {
            None
        };
        let plan = inference::choose_plan(
            mode,
            caps,
            free,
            whisper_bytes.unwrap_or(0),
            translate_bytes.unwrap_or(0),
        );
        Self::log(&plan.reason);
        self.status.lock().unwrap().plan = Some(plan.clone());
        cache.plan = Some(plan);
        Ok(())
    }

    fn log(msg: &str) {
        eprintln!("[SubPilot] {}", msg);
    }

    pub fn get_whisper(&self) -> Result<Arc<WhisperEngine>, String> {
        let mut guard = self.cache.lock().map_err(|e| e.to_string())?;
        if let Some(w) = guard.whisper.as_ref() {
            return Ok(Arc::clone(w));
        }
        self.status.lock().unwrap().set_loading(ModelLoadStage::Preparing, "正在检查模型和推理设备（0/2）");
        let path = WhisperEngine::find_model().ok_or_else(|| {
            let message = "找不到 Whisper 模型 (models/whisper-turbo/ggml-model.bin)".to_string();
            self.status.lock().unwrap().set_loading(ModelLoadStage::WaitingModels, message.clone());
            message
        })?;
        self.prepare_plan(&mut guard).map_err(|e| {
            self.status.lock().unwrap().set_loading(ModelLoadStage::WaitingModels, e.clone()); e
        })?;
        let use_gpu = guard.plan.as_ref().unwrap().whisper_gpu;
        {
            let mut status = self.status.lock().unwrap();
            status.whisper = DeviceState::Loading;
            status.set_loading(ModelLoadStage::Whisper, "正在加载识别模型（1/2）");
        }
        Self::log(&format!("加载 Whisper 模型: {}", path.display()));
        let w = Arc::new(WhisperEngine::with_device(&path, use_gpu).map_err(|e| {
            let mut status = self.status.lock().unwrap();
            status.whisper = DeviceState::Error;
            status.notes.push(e.clone());
            status.set_loading(ModelLoadStage::Error, format!("识别模型加载失败：{e}"));
            e
        })?);
        let mut status = self.status.lock().unwrap();
        status.whisper = if w.on_gpu() {
            DeviceState::Gpu
        } else {
            DeviceState::Cpu
        };
        if use_gpu && !w.on_gpu() {
            status
                .notes
                .push("识别GPU不可用或初始化失败，已回退CPU".into());
        }
        guard.whisper = Some(Arc::clone(&w));
        status.model_loaded();
        Ok(w)
    }

    pub fn get_translate(&self) -> Result<Arc<Mutex<TranslateEngine>>, String> {
        // 翻译先确保识别完成加载；所有入口复用一次预算及同一组模型。
        self.get_whisper()?;
        let mut guard = self.cache.lock().map_err(|e| e.to_string())?;
        if let Some(t) = guard.translate.as_ref() {
            return Ok(Arc::clone(t));
        }
        let path = TranslateEngine::find_model()
            .ok_or_else(|| {
                let message = "找不到翻译模型 (models/qwen3-4b-q4km.gguf)".to_string();
                self.status.lock().unwrap().set_loading(ModelLoadStage::WaitingModels, message.clone());
                message
            })?;
        Self::log(&format!("加载翻译模型: {}", path.display()));
        let use_gpu = guard.plan.as_ref().unwrap().translate_gpu;
        {
            let mut status = self.status.lock().unwrap();
            status.translate = DeviceState::Loading;
            status.set_loading(ModelLoadStage::Translate, "正在加载翻译模型（2/2）");
        }
        let engine = TranslateEngine::with_device(&path, use_gpu).map_err(|e| {
            let mut status = self.status.lock().unwrap();
            status.translate = DeviceState::Error;
            status.notes.push(e.clone());
            status.set_loading(ModelLoadStage::Error, format!("翻译模型加载失败：{e}"));
            e
        })?;
        let mut status = self.status.lock().unwrap();
        status.translate = if engine.on_gpu() {
            DeviceState::Gpu
        } else {
            DeviceState::Cpu
        };
        if use_gpu && !engine.on_gpu() {
            status
                .notes
                .push("翻译GPU不可用或初始化失败，已回退CPU".into());
        }
        let t = Arc::new(Mutex::new(engine));
        guard.translate = Some(Arc::clone(&t));
        status.model_loaded();
        Ok(t)
    }

    /// 后台预载 (软件启动时调用, 打开视频时零等待)
    pub fn preload(&self) {
        if let Err(e) = self.get_whisper() {
            Self::log(&format!("识别模型预载失败: {}", e));
            return;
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
    /// seek 世代号: 每次 seek 重启 +1, 识别/翻译线程据此抢占中止手头的块/批次
    seek_epoch: Arc<AtomicU64>,
    /// 拖动进度条期间暂停识别/翻译, 让核给视频解码 (松手恢复)
    paused: Arc<AtomicBool>,
    online_seekable: Arc<AtomicBool>,
    stream_duration: Arc<Mutex<f64>>,
    /// 播放器上报的当前位置 (翻译优先级/识别块大小参考)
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
            seek_epoch: Arc::new(AtomicU64::new(0)),
            paused: Arc::new(AtomicBool::new(false)),
            online_seekable: Arc::new(AtomicBool::new(false)),
            stream_duration: Arc::new(Mutex::new(0.0)),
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
        self.seek_epoch = Arc::new(AtomicU64::new(0));
        self.uid_counter = Arc::new(AtomicU64::new(1));
        self.paused = Arc::new(AtomicBool::new(false));
        self.playhead = Arc::new(Mutex::new(0.0));
        self.online_seekable = Arc::new(AtomicBool::new(false));
        self.stream_duration = Arc::new(Mutex::new(-1.0));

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
        let seek_epoch = Arc::clone(&self.seek_epoch);
        let paused = Arc::clone(&self.paused);
        let playhead = Arc::clone(&self.playhead);
        let uid_counter = Arc::clone(&self.uid_counter);
        let models = Arc::clone(&self.models);
        running.store(true, Ordering::SeqCst);

        let video = video_path.to_string();
        let lang = language.map(|s| s.to_string());
        let tgt = target.to_string();

        // ========== 线程 1: Whisper 分块识别 (追赶式, 可被 seek 抢占) ==========
        let store_asr = Arc::clone(&store);
        let status_asr = Arc::clone(&status);
        let running_asr = Arc::clone(&running);
        let restart_asr = Arc::clone(&restart);
        let epoch_asr = Arc::clone(&seek_epoch);
        let models_asr = Arc::clone(&models);
        let paused_asr = Arc::clone(&paused);
        let online_seekable = Arc::clone(&self.online_seekable);
        let stream_duration = Arc::clone(&self.stream_duration);
        let playhead_asr = Arc::clone(&playhead);
        self.asr_thread = Some(std::thread::spawn(move || {
            if let Err(e) = run_asr(
                &video,
                &lang,
                &store_asr,
                &status_asr,
                &restart_asr,
                &epoch_asr,
                &playhead_asr,
                &paused_asr,
                &running_asr,
                &models_asr,
                &uid_counter,
                &online_seekable,
                &stream_duration,
            ) {
                if let Ok(mut st) = status_asr.lock() {
                    st.current_message = format!("识别错误: {}", e);
                }
            }
        }));

        // ========== 线程 2: LLM 翻译 (播放位置优先, 可被 seek 抢占) ==========
        let store_tr = Arc::clone(&store);
        let status_tr = Arc::clone(&status);
        let running_tr = Arc::clone(&running);
        let epoch_tr = Arc::clone(&seek_epoch);
        let models_tr = Arc::clone(&models);
        let paused_tr = Arc::clone(&paused);
        self.tr_thread = Some(std::thread::spawn(move || {
            if let Err(e) = run_translation(
                &store_tr,
                &status_tr,
                &playhead,
                &paused_tr,
                &running_tr,
                &epoch_tr,
                &models_tr,
                &tgt,
            ) {
                if let Ok(mut st) = status_tr.lock() {
                    st.current_message = format!("翻译错误: {}", e);
                }
            }
        }));

        Ok(())
    }

    pub fn stop(&mut self) {
        self.running.store(false, Ordering::SeqCst);
        self.seek_epoch.fetch_add(1, Ordering::SeqCst);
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
        if self.paused.swap(p, Ordering::SeqCst) != p && p {
            // 暂停也中止当前块/批次，恢复后重试未完成数据。
            self.seek_epoch.fetch_add(1, Ordering::SeqCst);
        }
    }

    /// 播放器每帧上报当前位置
    pub fn set_playhead(&self, t: f64) {
        if !t.is_finite() || t < 0.0 {
            return;
        }
        if let Ok(mut p) = self.playhead.lock() {
            *p = t;
        }
    }

    /// 播放器拖动后调用: 目标区域没识别过就从目标点前 3s 优先补识别;
    /// 世代号 +1 让正在跑的识别块/翻译批次立即中止切换过来。
    /// 在线点播按清单能力允许回拉；直播保持顺序识别。
    pub fn seek_notify(&self, t: f64) {
        if !t.is_finite() || t < 0.0 {
            return;
        }
        self.set_playhead(t);
        let is_url = self
            .current_video
            .lock()
            .ok()
            .and_then(|v| {
                v.as_ref()
                    .map(|v| v.starts_with("http://") || v.starts_with("https://"))
            })
            .unwrap_or(false);
        let covered = self.store.lock().map(|s| s.covers(t)).unwrap_or(true);
        // 直播不能重新定位独立抽取器；点播按清单能力允许回拉。
        if is_url && !self.online_seekable.load(Ordering::SeqCst) {
            return;
        }
        self.seek_epoch.fetch_add(1, Ordering::SeqCst);
        if covered {
            // 后一次跳转覆盖前一次尚未消费的目标，即使新目标已经识别。
            if let Ok(mut r) = self.restart_from.lock() {
                *r = None;
            }
            return;
        }
        if let Ok(mut r) = self.restart_from.lock() {
            *r = Some((t - 3.0).max(0.0));
        }
    }

    pub fn set_stream_info(&self, seekable: bool, duration: f64) {
        if !duration.is_finite() || duration < 0.0 {
            return;
        }
        let previous = self.online_seekable.swap(seekable, Ordering::SeqCst);
        // 时长是就绪标记，必须在能力写入后发布，抽取线程才可创建窗口。
        if let Ok(mut d) = self.stream_duration.lock() {
            *d = duration;
        }
        if seekable && !previous {
            let ph = self.playhead.lock().map(|p| *p).unwrap_or(0.0);
            if ph > 3.0 {
                self.seek_notify(ph);
            }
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

    /// 当前字幕的完整 SRT 文本 (含 BOM; 供前端另存为对话框)
    pub fn srt_text(&self) -> Result<String, String> {
        Ok(self.store.lock().map_err(|e| e.to_string())?.srt_text())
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
    seek_epoch: &Arc<AtomicU64>,
    playhead: &Arc<Mutex<f64>>,
    paused: &AtomicBool,
    running: &AtomicBool,
    models: &Arc<ModelCache>,
    uid_counter: &Arc<AtomicU64>,
    online_seekable: &Arc<AtomicBool>,
    stream_duration: &Arc<Mutex<f64>>,
) -> Result<(), String> {
    // 在线视频 (直链/m3u8, 含直播): 整轨抽取要等全部下载完才出第一句字幕,
    // 直播流更是永远抽不完; 走分段抽取, 识别线程吃完成的小块, 边收边译
    if video.starts_with("http://") || video.starts_with("https://") {
        return run_asr_segmented(
            video,
            lang,
            store,
            status,
            playhead,
            paused,
            running,
            models,
            uid_counter,
            restart,
            seek_epoch,
            online_seekable,
            stream_duration,
        );
    }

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
    let whisper = models.get_whisper()?;
    let params = WhisperParams {
        language: lang.clone(),
    };

    set_msg(status, "开始识别(追赶播放进度)...");
    let mut start_from = 0.0f64;
    // seek 后先小块快点出字幕, 稳定后恢复大块保吞吐 (0=刚重启, 1=第二块)
    let mut since_restart: u32 = 0;
    loop {
        if !running.load(Ordering::SeqCst) {
            return Ok(());
        }
        // 拖动进度条期间暂停识别, 让核给视频解码
        while paused.load(Ordering::SeqCst) && running.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(100));
        }

        // seek 请求: 优先识别跳转目标处 (世代号已由 seek_notify 递增,
        // 正在跑的块会经 abort 回调自行中止)
        let req = restart.lock().ok().and_then(|mut r| r.take());
        if let Some(r) = req {
            start_from = r;
            since_restart = 0;
            if let Ok(mut s) = store.lock() {
                s.asr_done = false;
            }
            set_msg(
                status,
                &format!(
                    "↻ 跳转, 优先识别 {:02}:{:02} 处",
                    (r / 60.0) as u64,
                    (r % 60.0) as u64
                ),
            );
        }

        if start_from >= total_sec - 0.5 {
            // 线性推进到头: 回填最早的识别空洞 (被抢占/跳过的区段), 全无缝才算完成
            let gap = store.lock().ok().and_then(|s| s.first_gap(total_sec));
            match gap {
                Some((a, _)) => {
                    set_msg(
                        status,
                        &format!(
                            "补齐识别 {:02}:{:02} 处...",
                            (a / 60.0) as u64,
                            (a % 60.0) as u64
                        ),
                    );
                    start_from = a;
                }
                None => {
                    if let Ok(mut s) = store.lock() {
                        s.asr_done = true;
                    }
                    set_msg(status, "识别完成, 等翻译收尾...");
                    std::thread::sleep(Duration::from_secs(2));
                    continue;
                }
            }
        }

        // 节流巡航: 满速 CUDA 会挤占 WSLg 视频合成导致播放卡顿。
        // 领先播放位置越多歇越久; 超过 3 分钟直接停车, 播放推进后自动恢复。
        // 回填模式(补看过的空洞)不急, 固定慢速走。
        let ph = playhead.lock().map(|p| *p).unwrap_or(0.0);
        // 刚 seek 重启不算回填 (seek 响应优先); 只有补"已看过区域"的空洞才走慢速
        let is_backfill = since_restart > 0 && start_from < ph - 5.0;
        let ahead = store.lock().map(|s| s.asr_watermark).unwrap_or(0.0) - ph;
        if is_backfill {
            std::thread::sleep(Duration::from_millis(3000));
        } else if ahead > 180.0 {
            set_msg(
                status,
                &format!("识别已领先 {:.0} 分钟, 待命...", ahead / 60.0),
            );
            std::thread::sleep(Duration::from_secs(2));
            continue;
        } else if ahead > 60.0 {
            std::thread::sleep(Duration::from_millis(800));
        } else {
            std::thread::sleep(Duration::from_millis(120));
        }

        // 动态块大小: 刚 seek 用小块(快出字幕) → 领先不足2分钟用中块(跟得上播放)
        // → 领先充裕用大块(识别质量/吞吐优先)
        let chunk_len = match since_restart {
            0 => 12.0,
            1 => 30.0,
            _ if ahead < 120.0 => 30.0,
            _ => ASR_CHUNK_SEC,
        };
        let chunk_end = (start_from + chunk_len).min(total_sec);
        if !running.load(Ordering::SeqCst) {
            return Ok(());
        }
        if paused.load(Ordering::SeqCst) || restart.lock().map(|r| r.is_some()).unwrap_or(false) {
            continue;
        }
        let snap = seek_epoch.load(Ordering::SeqCst);
        let segs = whisper.transcribe_clip(
            &samples,
            start_from,
            chunk_end,
            &params,
            Some((Arc::clone(seek_epoch), snap)),
        );

        match segs {
            Err(crate::whisper_engine::TranscribeError::Aborted) => {
                // 用户拖动了: 半成品块丢弃(不登记覆盖), 下一轮循环取新重启点
                set_msg(status, "↻ 已切换识别位置...");
                continue;
            }
            Err(e) => return Err(e.to_string()),
            Ok(segs) => {
                let mut s = store.lock().map_err(|e| e.to_string())?;
                let mut uid = uid_counter.load(Ordering::SeqCst);
                for seg in segs {
                    if !running.load(Ordering::SeqCst) {
                        return Ok(());
                    }
                    add_cleaned_segment(&mut s, &mut uid, seg.start, seg.end, &seg.text);
                }
                s.add_covered(start_from, chunk_end);
                uid_counter.store(uid, Ordering::SeqCst);
            }
        }

        since_restart = since_restart.saturating_add(1);
        start_from = chunk_end;
    }
}

// ============================================================
// 在线流识别线程: ffmpeg 分段抽取 → 逐块 whisper → 清洗入库
// ============================================================

#[allow(clippy::too_many_arguments)]
fn run_asr_segmented(
    video: &str,
    lang: &Option<String>,
    store: &Arc<Mutex<SubtitleStore>>,
    status: &Arc<Mutex<EngineStatus>>,
    playhead: &Arc<Mutex<f64>>,
    paused: &AtomicBool,
    running: &AtomicBool,
    models: &Arc<ModelCache>,
    uid_counter: &Arc<AtomicU64>,
    restart: &Arc<Mutex<Option<f64>>>,
    seek_epoch: &Arc<AtomicU64>,
    online_seekable: &AtomicBool,
    stream_duration: &Mutex<f64>,
) -> Result<(), String> {
    let cache_dir = std::env::temp_dir();
    // 等前端解析清单/元数据，未知模式不能当成直播或盲目下载全片。
    let deadline = std::time::Instant::now() + Duration::from_secs(15);
    while stream_duration.lock().map(|d| *d < 0.0).unwrap_or(true) {
        if !running.load(Ordering::SeqCst) {
            return Ok(());
        }
        if std::time::Instant::now() > deadline {
            return Err("未取得在线媒体清单或时长，无法启动字幕识别".into());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let vod = online_seekable.load(Ordering::SeqCst);
    let mut extractor = crate::audio::spawn_segmented_extraction_at(
        video,
        &cache_dir,
        0.0,
        if vod { Some(180.0) } else { None },
    )?;
    let whisper = models.get_whisper()?;
    let params = WhisperParams {
        language: lang.clone(),
    };
    let mut k = 0;
    let mut base = 0.0;
    loop {
        if !running.load(Ordering::SeqCst) {
            return Ok(());
        }
        extractor.check_backlog()?;
        if paused.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(100));
            continue;
        }
        if online_seekable.load(Ordering::SeqCst) {
            let request = restart.lock().ok().and_then(|mut r| r.take());
            if let Some(t) = request {
                // 丢弃旧抽取器并从目标前方重拉；每个抽取器有独立目录。
                let total = stream_duration.lock().map(|d| *d).unwrap_or(0.0);
                let gap = store.lock().ok().and_then(|s| s.gap_from(t, total));
                if let Some((a, b)) = gap {
                    extractor = crate::audio::spawn_segmented_extraction_at(
                        video,
                        &cache_dir,
                        a,
                        Some((b - a).min(180.0)),
                    )?;
                    k = 0;
                    base = a;
                }
                if let Ok(mut s) = store.lock() {
                    s.asr_done = false;
                }
            }
        }
        let cur = extractor.chunk_path(k);
        let ended = extractor.has_ended();
        if ended {
            extractor.check_exit()?;
        }
        let sealed = extractor.chunk_path(k + 1).is_file() || ended;
        if cur.is_file() && sealed {
            let ph = playhead.lock().map(|p| *p).unwrap_or(0.0);
            if base - ph > 180.0 {
                std::thread::sleep(Duration::from_millis(200));
                continue;
            }
            let samples = crate::audio::read_wav_16k(&cur)?;
            let dur = samples.len() as f64 / 16000.0;
            let snap = seek_epoch.load(Ordering::SeqCst);
            if paused.load(Ordering::SeqCst)
                || !running.load(Ordering::SeqCst)
                || restart.lock().map(|r| r.is_some()).unwrap_or(false)
            {
                continue;
            }
            if let Ok(mut st) = status.lock() {
                st.current_message = format!("识别在线流 {:.0} 秒处...", base);
            }
            let segs = match whisper.transcribe_clip(
                &samples,
                0.0,
                dur,
                &params,
                Some((Arc::clone(seek_epoch), snap)),
            ) {
                Err(crate::whisper_engine::TranscribeError::Aborted) => continue,
                Err(e) => return Err(e.to_string()),
                Ok(segs) => segs,
            };
            if !running.load(Ordering::SeqCst) || seek_epoch.load(Ordering::SeqCst) != snap {
                continue;
            }
            {
                let mut s = store.lock().map_err(|e| e.to_string())?;
                let mut uid = uid_counter.load(Ordering::SeqCst);
                for seg in segs {
                    add_cleaned_segment(
                        &mut s,
                        &mut uid,
                        base + seg.start,
                        base + seg.end,
                        &seg.text,
                    );
                }
                s.add_covered(base, base + dur);
                uid_counter.store(uid, Ordering::SeqCst);
            }
            // 用实际采样长度累积时间，避免每块强行按30秒产生漂移；消费后回收磁盘。
            base += dur;
            std::fs::remove_file(&cur).map_err(|e| format!("清理音轨分段失败: {}", e))?;
            k += 1;
        } else if ended {
            if k == 0 {
                return Err("在线流抽取失败: 地址无法访问或不含音轨".into());
            }
            let total = stream_duration.lock().map(|d| *d).unwrap_or(base);
            let gap = if online_seekable.load(Ordering::SeqCst) {
                store.lock().ok().and_then(|s| s.first_gap(total))
            } else {
                None
            };
            if let Some((t, end)) = gap {
                extractor = crate::audio::spawn_segmented_extraction_at(
                    video,
                    &cache_dir,
                    t,
                    Some((end - t).min(180.0)),
                )?;
                k = 0;
                base = t;
            } else {
                if let Ok(mut s) = store.lock() {
                    s.asr_done = true;
                }
                // 点播识别结束后仍接收后来的seek，不退出调度线程。
                std::thread::sleep(Duration::from_millis(200));
            }
        } else {
            std::thread::sleep(Duration::from_millis(100));
        }
    }
}

// ============================================================
// 翻译线程: 按播放位置优先 → 批量带上下文翻译 → 失败重试兜底
// ============================================================

#[allow(clippy::too_many_arguments)]
fn run_translation(
    store: &Arc<Mutex<SubtitleStore>>,
    status: &Arc<Mutex<EngineStatus>>,
    playhead: &Arc<Mutex<f64>>,
    paused: &AtomicBool,
    running: &AtomicBool,
    seek_epoch: &Arc<AtomicU64>,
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
    // seek 抢占: 世代号变化 → 当前批中止, 新位置首批减量(2条)快点出首译文
    let mut snap = seek_epoch.load(Ordering::SeqCst);
    let mut hot = false;

    loop {
        if !running.load(Ordering::SeqCst) {
            return Ok(());
        }
        // 拖动进度条期间暂停翻译推理
        while paused.load(Ordering::SeqCst) && running.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(100));
        }

        let cur_epoch = seek_epoch.load(Ordering::SeqCst);
        if cur_epoch != snap {
            snap = cur_epoch;
            hot = true;
        }

        // 固定小批次: 跳转后最多等一批就能轮到新位置 (刚跳转首批更小)
        let batch_n = if hot { 2 } else { 4 };
        let near_t = playhead.lock().ok().map(|p| *p);
        let batch = store
            .lock()
            .map(|mut s| s.pending(batch_n, near_t))
            .unwrap_or_default();

        if batch.is_empty() {
            let (total, done) = store.lock().map(|s| s.stats()).unwrap_or((0, 0));
            let asr_done = store.lock().map(|s| s.asr_done).unwrap_or(false);
            if asr_done && total > 0 && done >= total && !announced_done {
                announced_done = true;
                set_msg(status, "✓ 字幕全部就绪");
            }
            std::thread::sleep(Duration::from_millis(if announced_done {
                2000
            } else {
                400
            }));
            continue;
        }
        announced_done = false;

        // 懒加载翻译模型 (无预载时兜底)
        if llm.is_none() {
            set_msg(status, "翻译模型加载中...");
            llm = Some(models.get_translate()?);
        }
        let llm = llm.as_ref().unwrap();

        // 取前文已译文做上下文, 保证术语/人名一致
        let ctx = store
            .lock()
            .map(|s| s.context_before(batch[0].0, 2))
            .unwrap_or_default();

        set_msg(status, &format!("翻译 {} 条...", batch.len()));
        let result = llm.lock().map_err(|e| e.to_string())?.translate_batch(
            &batch,
            &ctx,
            target,
            Some((seek_epoch, snap)),
        );

        match result {
            Ok(translations) => {
                hot = false; // 首批(减量)完成, 恢复正常批量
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
            Err(e) if e == crate::translate::ABORTED => {
                // seek 抢占: 条目放回字幕池, 立即为新位置起批 (不算失败, 不睡)
                let uids: Vec<u64> = batch.iter().map(|(uid, _)| *uid).collect();
                if let Ok(mut s) = store.lock() {
                    s.reset_translating(&uids);
                }
                set_msg(status, "↻ 已切换翻译位置...");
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
