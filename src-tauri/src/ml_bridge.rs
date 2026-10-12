// ML 桥接层: 通过子进程调用 Python 引擎做 whisper 识别 + LLM 翻译
// 架构: Rust (UI+调度+保护) ↔ JSON stdio ↔ Python (whisper+llama)
// 后续可替换为原生 whisper-rs / llama-cpp-2, 接口不变

use serde::{Deserialize, Serialize};
use std::io::{BufRead, Write};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

// ============================================================
// 数据结构 (与 Python engine.py 的 SubtitleEntry 对齐)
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
    pub total: u64,
    pub translated: u64,
    pub asr_done: bool,
    pub watermark: f64,
    pub message: String,
}

// ============================================================
// ML 引擎 (子进程桥接)
// ============================================================

pub struct MlBridge {
    child: Option<Child>,
    pub store: Arc<Mutex<Vec<SubtitleEntry>>>,
    pub status: Arc<Mutex<EngineStatus>>,
    running: Arc<AtomicBool>,
    worker: Option<std::thread::JoinHandle<()>>,
    entry_counter: Arc<AtomicU64>,
}

impl MlBridge {
    pub fn new() -> Self {
        Self {
            child: None,
            store: Arc::new(Mutex::new(Vec::new())),
            status: Arc::new(Mutex::new(EngineStatus::default())),
            running: Arc::new(AtomicBool::new(false)),
            worker: None,
            entry_counter: Arc::new(AtomicU64::new(0)),
        }
    }

    /// 找 Python 解释器
    fn find_python() -> String {
        for base in [".", "..", "../.."] {
            let p = format!("{}/venv/Scripts/python.exe", base);
            if std::path::Path::new(&p).exists() {
                return p;
            }
        }
        // 从 exe 目录向上找
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                for base in [dir, dir.parent().unwrap_or(dir), dir.parent().and_then(|p| p.parent()).unwrap_or(dir)] {
                    let p = base.join("venv/Scripts/python.exe");
                    if p.exists() {
                        return p.to_string_lossy().to_string();
                    }
                }
            }
        }
        "python".to_string()
    }

    /// 找 Python 引擎脚本
    fn find_engine_script() -> String {
        for base in [".", "..", "../.."] {
            let p = format!("{}/ml_server.py", base);
            if std::path::Path::new(&p).exists() {
                return p;
            }
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                for base in [dir, dir.parent().unwrap_or(dir)] {
                    let p = base.join("ml_server.py");
                    if p.exists() {
                        return p.to_string_lossy().to_string();
                    }
                }
            }
        }
        "ml_server.py".to_string()
    }

    /// 启动引擎处理视频
    pub fn start(&mut self, video_path: &str, language: Option<&str>, target: &str) -> Result<(), String> {
        self.stop();

        let store = Arc::clone(&self.store);
        let status = Arc::clone(&self.status);
        let running = Arc::clone(&self.running);
        let counter = Arc::clone(&self.entry_counter);
        running.store(true, Ordering::SeqCst);
        counter.store(0, Ordering::SeqCst);

        let video = video_path.to_string();
        let lang = language.map(|s| s.to_string());
        let tgt = target.to_string();

        // 启动 Python 引擎子进程
        let python = Self::find_python();
        let script = Self::find_engine_script();

        let mut child = Command::new(&python)
            .arg(&script)
            .arg(&video)
            .arg("--language").arg(lang.as_deref().unwrap_or("auto"))
            .arg("--target").arg(&tgt)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .spawn()
            .map_err(|e| format!("启动 Python 引擎失败: {} (python={}, script={})", e, python, script))?;

        self.child = Some(child);

        // 读取子进程 stdout (每行一个 JSON 字幕)
        if let Some(stdout) = self.child.as_mut().unwrap().stdout.take() {
            let reader = std::io::BufReader::new(stdout);
            self.worker = Some(std::thread::spawn(move || {
                use std::io::BufRead;
                for line in reader.lines() {
                    if !running.load(Ordering::SeqCst) {
                        break;
                    }
                    let line = match line {
                        Ok(l) => l,
                        Err(_) => break,
                    };

                    // 跳过非 JSON 行
                    if !line.starts_with('{') {
                        continue;
                    }

                    // 解析两种消息: 字幕条目 或 状态更新
                    if let Ok(entry) = serde_json::from_str::<SubtitleEntry>(&line) {
                        let idx = counter.fetch_add(1, Ordering::SeqCst);
                        let mut s = store.lock().unwrap();
                        // 有序插入 (按 start 时间)
                        let pos = s.binary_search_by(|e| e.start.partial_cmp(&entry.start).unwrap()).unwrap_or_else(|p| p);
                        s.insert(pos, entry.clone());

                        let done_count = s.iter().filter(|e| e.done).count() as u64;
                        let wm = s.last().map(|e| e.end).unwrap_or(0.0);
                        let _ = idx;
                        drop(s);

                        if let Ok(mut st) = status.lock() {
                            st.total = counter.load(Ordering::SeqCst);
                            st.translated = done_count;
                            st.watermark = wm;
                        }
                    } else if let Ok(st) = serde_json::from_str::<EngineStatusMsg>(&line) {
                        if let Ok(mut s) = status.lock() {
                            if let Some(msg) = &st.message { s.message = msg.clone(); }
                            if st.asr_done { s.asr_done = true; }
                        }
                    }
                }
            }));
        }

        Ok(())
    }

    /// 停止引擎
    pub fn stop(&mut self) {
        self.running.store(false, Ordering::SeqCst);
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Some(t) = self.worker.take() {
            let _ = t.join();
        }
        if let Ok(mut s) = self.store.lock() { s.clear(); }
        if let Ok(mut st) = self.status.lock() { *st = EngineStatus::default(); }
    }

    /// 获取指定时间的字幕
    pub fn get_at(&self, t: f64) -> Option<SubtitleEntry> {
        let store = self.store.lock().ok()?;
        // 二分查找: 找 start <= t 的最后一条, 检查 end >= t
        let pos = store.binary_search_by(|e| e.start.partial_cmp(&t).unwrap());
        let idx = match pos {
            Ok(i) => i,
            Err(i) => i.saturating_sub(1),
        };
        store.get(idx).filter(|e| e.end + 0.3 >= t && e.start <= t + 0.2).cloned()
    }

    /// 获取状态
    pub fn status(&self) -> EngineStatus {
        self.status.lock().map(|s| s.clone()).unwrap_or_default()
    }
}

/// Python 引擎发来的状态消息
#[derive(Debug, Deserialize)]
struct EngineStatusMsg {
    #[serde(rename = "type")]
    msg_type: String,  // "status"
    message: Option<String>,
    asr_done: bool,
}
