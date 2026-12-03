// 模型清单 + 下载引导 (对齐 Python 版 model_dialog/engine.MODEL_MANIFEST)
// ureq 纯 Rust HTTP 下载 (rustls, 零系统依赖, Windows/Linux 通吃);
// Range 断点续传 + 读循环实时进度 + 原子标志取消

use crate::paths;
use serde::Serialize;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

pub struct ModelSpec {
    pub rel: &'static str, // 相对 models/ 的路径
    pub display: &'static str,
    pub url: &'static str,
    pub size: u64,
    /// 用途: "asr" 识别 / "translate" 翻译。前端据此分组展示与将来按角色换模型。
    pub role: &'static str,
}

pub const MANIFEST: &[ModelSpec] = &[
    ModelSpec {
        rel: "whisper-turbo/ggml-model.bin",
        display: "识别模型 Whisper large-v3-turbo (1.5G)",
        url: "https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin",
        size: 1_624_555_275,
        role: "asr",
    },
    ModelSpec {
        rel: "qwen3-4b-q4km.gguf",
        display: "翻译模型 Qwen3-4B (2.3G)",
        url: "https://hf-mirror.com/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
        size: 2_497_280_736,
        role: "translate",
    },
];

#[derive(Debug, Clone, Serialize)]
pub struct ModelStatus {
    pub rel: String,
    pub display: String,
    pub role: String,
    pub missing: bool,
    pub downloading: bool,
    pub done_bytes: u64,
    pub total_bytes: u64,
    pub error: String,
}

#[derive(Default)]
pub struct DownloadState {
    pub running: AtomicBool,
    pub cancel: AtomicBool,
    /// (rel, 已下载字节) — 下载线程实时更新
    progress: Mutex<Vec<(String, u64)>>,
    /// 下载完成后回调预载 (由 main.rs 注入)
    pub on_done: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
}

impl DownloadState {
    pub fn new() -> Self {
        Self::default()
    }

    fn set_progress(&self, rel: &str, bytes: u64) {
        if let Ok(mut p) = self.progress.lock() {
            match p.iter_mut().find(|(r, _)| r == rel) {
                Some(e) => e.1 = bytes,
                None => p.push((rel.to_string(), bytes)),
            }
        }
    }

    fn get_progress(&self, rel: &str) -> Option<u64> {
        self.progress.lock().ok().and_then(|p| {
            p.iter().find(|(r, _)| r == rel).map(|(_, b)| *b)
        })
    }

    fn clear_progress(&self, rel: &str) {
        if let Ok(mut p) = self.progress.lock() {
            p.retain(|(r, _)| r != rel);
        }
    }
}

/// 全部模型状态: 下载中的条目读实时进度, 其余读磁盘
pub fn all_status(state: &DownloadState) -> Vec<ModelStatus> {
    let running = state.running.load(Ordering::SeqCst);
    MANIFEST
        .iter()
        .map(|spec| {
            let dir = paths::models_dir();
            let final_path = dir.join(spec.rel);
            let part_path = dir.join(format!("{}.part", spec.rel));
            let missing = !final_path.is_file();
            let (downloading, done, err) = if running && state.get_progress(spec.rel).is_some() {
                (true, state.get_progress(spec.rel).unwrap_or(0), String::new())
            } else {
                let done = if !missing {
                    spec.size
                } else {
                    part_path.metadata().map(|m| m.len()).unwrap_or(0)
                };
                (false, done, String::new())
            };
            ModelStatus {
                rel: spec.rel.to_string(),
                display: spec.display.to_string(),
                role: spec.role.to_string(),
                missing,
                downloading,
                done_bytes: done,
                total_bytes: spec.size,
                error: err,
            }
        })
        .collect()
}

/// 下载单个模型: Range 断点续传, 读循环实时回报进度, 随时可取消
fn download_one(spec: &ModelSpec, state: &DownloadState, err_out: &mut String) -> bool {
    let dir = paths::models_dir();
    let _ = std::fs::create_dir_all(dir.join("whisper-turbo"));
    let final_path = dir.join(spec.rel);
    if final_path.is_file() {
        return true;
    }
    let part = dir.join(format!("{}.part", spec.rel));
    let resume_from = part.metadata().map(|m| m.len()).unwrap_or(0);

    let mut req = ureq::get(spec.url);
    if resume_from > 0 && resume_from < spec.size {
        req = req.set("Range", &format!("bytes={}-", resume_from));
    }
    let resp = match req.call() {
        Ok(r) => r,
        Err(ureq::Error::Status(code, _)) => {
            *err_out = format!("服务器返回 {} , 请稍后重试", code);
            return false;
        }
        Err(e) => {
            *err_out = format!("网络错误: {}", root_cause(&e));
            return false;
        }
    };

    // 206=断点续传追加; 200=服务器忽略 Range, 从头下载
    let appending = resp.status() == 206 && resume_from > 0 && resume_from < spec.size;
    let mut downloaded = if appending { resume_from } else { 0u64 };

    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .append(appending)
        .truncate(!appending)
        .open(&part);
    let file = match file {
        Ok(f) => f,
        Err(e) => {
            *err_out = format!("创建文件失败: {}", e);
            return false;
        }
    };
    let mut file = std::io::BufWriter::new(file);
    let mut reader = resp.into_reader();
    let mut buf = vec![0u8; 1024 * 1024];

    state.set_progress(spec.rel, downloaded);
    loop {
        if state.cancel.load(Ordering::SeqCst) {
            *err_out = "已取消 (已下载部分保留)".into();
            return false;
        }
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                if let Err(e) = file.write_all(&buf[..n]) {
                    *err_out = format!("写入失败: {}", e);
                    return false;
                }
                downloaded += n as u64;
                state.set_progress(spec.rel, downloaded);
            }
            Err(e) => {
                *err_out = format!("下载中断: {} (可续传)", e);
                return false;
            }
        }
    }
    if let Err(e) = file.flush() {
        *err_out = format!("写入失败: {}", e);
        return false;
    }

    if downloaded < spec.size {
        // 大小不符 (可能是续传点已超文件或源变更), 清空重下
        *err_out = format!("大小校验失败 ({}/{}), 已重置重新下载", downloaded, spec.size);
        let _ = std::fs::remove_file(&part);
        return false;
    }
    match std::fs::rename(&part, &final_path) {
        Ok(_) => true,
        Err(e) => {
            *err_out = format!("保存失败: {}", e);
            false
        }
    }
}

fn root_cause(e: &ureq::Error) -> String {
    e.to_string().chars().take(80).collect()
}

/// 下载所有缺失模型 (断点续传, 可取消)
pub fn start_download(state: &Arc<DownloadState>) {
    if state.running.load(Ordering::SeqCst) {
        return;
    }
    let st = Arc::clone(state);
    std::thread::spawn(move || {
        st.running.store(true, Ordering::SeqCst);
        st.cancel.store(false, Ordering::SeqCst);
        for spec in MANIFEST {
            let mut err = String::new();
            let ok = download_one(spec, &st, &mut err);
            st.clear_progress(spec.rel);
            if !ok && st.cancel.load(Ordering::SeqCst) {
                break;
            }
        }
        st.running.store(false, Ordering::SeqCst);
        let dir = paths::models_dir();
        if MANIFEST.iter().all(|s| dir.join(s.rel).is_file()) {
            if let Some(cb) = st.on_done.lock().ok().and_then(|f| f.clone()) {
                cb();
            }
        }
    });
}

/// 取消下载 (杀读循环, 已下载部分保留供续传)
pub fn cancel_download(state: &DownloadState) {
    state.cancel.store(true, Ordering::SeqCst);
}
