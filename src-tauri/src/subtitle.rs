// SubPilot — 字幕引擎核心 (追赶式预跑)
//
// 架构与 Python 版 engine.py 对齐:
//   识别读文件(不等播放) → 流式出带时间轴的原文 → LLM 批量带上下文翻译 → 字幕缓冲池
//   播放器按播放位置取字幕; 拖动进度条时识别从目标点重启优先补字幕

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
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
    /// start_microsec → entry (u64 key 满足 Ord, BTreeMap 天然有序)
    entries: BTreeMap<u64, SubtitleEntry>,
    asr_done: bool,
    asr_watermark: f64,
}

/// f64 秒 → u64 微秒 (BTreeMap key)
fn to_us(sec: f64) -> u64 {
    (sec * 1_000_000.0) as u64
}

/// u64 微秒 → f64 秒
fn from_us(us: u64) -> f64 {
    us as f64 / 1_000_000.0
}

impl SubtitleStore {
    fn add(&mut self, entry: SubtitleEntry) {
        let end = entry.end;
        self.entries.insert(to_us(entry.start), entry);
        self.asr_watermark = self.asr_watermark.max(end);
    }

    fn get_at(&self, t: f64) -> Option<&SubtitleEntry> {
        // BTreeMap range: 找 start <= t 的最后一条, 检查 end >= t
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
// 字幕引擎
// ============================================================

pub struct SubtitleEngine {
    store: Arc<Mutex<SubtitleStore>>,
    status: Arc<Mutex<EngineStatus>>,
    running: Arc<AtomicBool>,
    asr_thread: Option<std::thread::JoinHandle<()>>,
    tr_thread: Option<std::thread::JoinHandle<()>>,
}

impl SubtitleEngine {
    pub fn new() -> Self {
        Self {
            store: Arc::new(Mutex::new(SubtitleStore::default())),
            status: Arc::new(Mutex::new(EngineStatus::default())),
            running: Arc::new(AtomicBool::new(false)),
            asr_thread: None,
            tr_thread: None,
        }
    }

    /// 启动引擎处理指定视频
    pub fn start(&mut self, video_path: &str, language: Option<&str>, target: &str) -> Result<(), String> {
        // 停止之前的线程
        self.stop();

        let store = Arc::clone(&self.store);
        let status = Arc::clone(&self.status);
        let running = Arc::clone(&self.running);
        running.store(true, Ordering::SeqCst);

        // TODO: 抽取音频 (ffmpeg 或 symphonia)
        // TODO: 启动 whisper-rs 识别线程
        // TODO: 启动 llama-cpp-2 翻译线程

        // === 骨架: 先用模拟数据演示 UI 效果 ===
        let video = video_path.to_string();
        let lang = language.map(|s| s.to_string());
        let tgt = target.to_string();

        self.asr_thread = Some(std::thread::spawn(move || {
            let _ = (&video, &lang, &tgt); // 后续接入时使用

            // 模拟: 生成几条测试字幕
            let demo = vec![
                ("こんにちは。今日は良い天気ですね。", "你好，今天天气真好。"),
                ("私は昔から海を見に行きたいと思っていました。", "我从小就想去海边。"),
                ("小さなロボットは山を越えて川を渡って、やっと海岸に着きました。", "小机器人翻山越岭，终于到了海边。"),
                ("夕日が水面に映って、とても綺麗でした。", "夕阳映在水面，非常美。"),
                ("これは人生で一番幸せな瞬間でした。", "这是人生中最幸福的时刻。"),
            ];

            let mut t = 0.0;
            for (orig, zh) in demo {
                if !running.load(Ordering::SeqCst) { break; }
                let entry = SubtitleEntry {
                    start: t,
                    end: t + 4.0,
                    orig: orig.to_string(),
                    zh: zh.to_string(),
                    done: true,
                };
                if let Ok(mut s) = store.lock() {
                    s.add(entry);
                }
                t += 4.5;
                std::thread::sleep(std::time::Duration::from_millis(500));
            }

            if let Ok(mut s) = store.lock() { s.asr_done = true; }
            if let Ok(mut st) = status.lock() {
                st.asr_done = true;
                st.current_message = "识别完成".to_string();
            }
        }));

        Ok(())
    }

    /// 停止所有线程
    pub fn stop(&mut self) {
        self.running.store(false, Ordering::SeqCst);
        if let Some(t) = self.asr_thread.take() { let _ = t.join(); }
        if let Some(t) = self.tr_thread.take() { let _ = t.join(); }
        // 清空缓冲
        if let Ok(mut s) = self.store.lock() { *s = SubtitleStore::default(); }
    }

    /// 获取指定时间的字幕
    pub fn get_at(&self, t: f64) -> Option<SubtitleEntry> {
        self.store.lock().ok()?.get_at(t).cloned()
    }

    /// 获取引擎状态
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
