// 模型清单 + 下载引导 (对齐 Python 版 model_dialog/engine.MODEL_MANIFEST)
// hf-mirror 直连免登录; curl 断点续传; 进度通过轮询 .part 文件大小获得

use crate::paths;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

pub struct ModelSpec {
    pub rel: &'static str, // 相对 models/ 的路径
    pub display: &'static str,
    pub url: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

pub const MANIFEST: &[ModelSpec] = &[
    ModelSpec {
        rel: "whisper-turbo/ggml-model.bin",
        display: "识别模型 Whisper large-v3-turbo (1.5G)",
        url: "https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin",
        size: 1_624_555_275,
        sha256: "1fc70f774d38eb169993ac391eea357ef47c88757ef72ee594387b7e8e2bc69",
    },
    ModelSpec {
        rel: "qwen3-4b-q4km.gguf",
        display: "翻译模型 Qwen3-4B (2.3G)",
        url: "https://hf-mirror.com/bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
        size: 2_497_280_736,
        sha256: "2fde00ce69dd4899c70d020845e2638353015bba0fdf161b3eb965f2bca4464e",
    },
];

#[derive(Debug, Clone, Serialize)]
pub struct ModelStatus {
    pub rel: String,
    pub display: String,
    pub missing: bool,
    pub downloading: bool,
    pub done_bytes: u64,
    pub total_bytes: u64,
    pub error: String,
}

#[derive(Default)]
pub struct DownloadState {
    pub running: AtomicBool,
    pub statuses: Mutex<Vec<ModelStatus>>,
    /// 下载完成后回调预载 (由 main.rs 注入)
    pub on_done: Mutex<Option<Arc<dyn Fn() + Send + Sync>>>,
}

fn refresh_one(spec: &ModelSpec) -> ModelStatus {
    let dir = paths::models_dir();
    let final_path = dir.join(spec.rel);
    let part_path = dir.join(format!("{}.part", spec.rel));
    let missing = !final_path.is_file();
    let done = if !missing {
        spec.size
    } else {
        part_path.metadata().map(|m| m.len()).unwrap_or(0)
    };
    ModelStatus {
        rel: spec.rel.to_string(),
        display: spec.display.to_string(),
        missing,
        downloading: false,
        done_bytes: done,
        total_bytes: spec.size,
        error: String::new(),
    }
}

/// 全部模型的实时状态 (下载中返回线程内状态, 否则刷新磁盘)
pub fn all_status(state: &DownloadState) -> Vec<ModelStatus> {
    let st = state.statuses.lock().map(|s| s.clone()).unwrap_or_default();
    if state.running.load(Ordering::SeqCst) && !st.is_empty() {
        return st;
    }
    MANIFEST.iter().map(refresh_one).collect()
}

/// 启动下载所有缺失模型 (已存在 .part 的自动断点续传)
pub fn start_download(state: &Arc<DownloadState>) {
    if state.running.load(Ordering::SeqCst) {
        return;
    }
    let st = Arc::clone(state);
    std::thread::spawn(move || {
        st.running.store(true, Ordering::SeqCst);
        let dir = paths::models_dir();
        let _ = std::fs::create_dir_all(dir.join("whisper-turbo"));
        let mut final_err = String::new();

        for spec in MANIFEST {
            let final_path = dir.join(spec.rel);
            if final_path.is_file() {
                continue;
            }
            let part = dir.join(format!("{}.part", spec.rel));
            let _ = st.statuses.lock().map(|mut s| {
                *s = vec![refresh_one(spec)];
                if let Some(x) = s.first_mut() {
                    x.downloading = true;
                }
            });

            // curl 断点续传 (Windows 10+ 自带 curl.exe; 隐藏控制台窗口)
            let mut cmd = std::process::Command::new("curl");
            cmd.args([
                "-L", "--fail", "--retry", "5", "--retry-delay", "3",
                "-C", "-",
                "-o", part.to_str().unwrap_or("model.part"),
                spec.url,
            ]);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                const CREATE_NO_WINDOW: u32 = 0x0800_0000;
                cmd.creation_flags(CREATE_NO_WINDOW);
            }
            let ok = cmd.output();

            let ok = match ok {
                Err(e) => {
                    format!("curl 启动失败: {}", e)
                }
                Ok(o) if !o.status.success() => {
                    format!(
                        "下载中断 (curl {}), 已下载部分保留, 可重试续传",
                        o.status.code().unwrap_or(-1)
                    )
                }
                Ok(_) => String::new(),
            };

            if ok.is_empty() {
                // 大小校验 (sha256 跨平台工具不一, 以大小+curl --fail 为准)
                match part.metadata().map(|m| m.len()) {
                    Ok(n) if n >= spec.size => {
                        let _ = std::fs::rename(&part, &final_path);
                    }
                    other => {
                        final_err = format!(
                            "{} 大小校验失败 ({:?} / {}), 请重试",
                            spec.rel, other, spec.size
                        );
                    }
                }
            } else {
                final_err = ok;
            }

            let _ = st.statuses.lock().map(|mut s| {
                *s = vec![refresh_one(spec)];
                if let Some(x) = s.first_mut() {
                    x.downloading = false;
                    if !final_err.is_empty() {
                        x.error = final_err.clone();
                    }
                }
            });
            if !final_err.is_empty() {
                break;
            }
        }

        st.running.store(false, Ordering::SeqCst);
        // 全部就绪 → 触发预载回调
        if MANIFEST.iter().all(|s| dir.join(s.rel).is_file()) {
            if let Some(cb) = st.on_done.lock().ok().and_then(|f| f.clone()) {
                cb();
            }
        }
    });
}

impl DownloadState {
    pub fn new() -> Self {
        Self::default()
    }
}
