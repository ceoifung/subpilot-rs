// Whisper 语音识别引擎 (whisper-rs 封装)
// 分块识别: 每块独立调用 whisper, 时间轴加上块偏移; 块间响应 seek 重启

use crate::paths;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use whisper_rs::{
    DtwMode, DtwModelPreset, DtwParameters, FullParams, SamplingStrategy, WhisperContext,
    WhisperContextParameters,
};

pub struct WhisperEngine {
    context: WhisperContext,
    on_gpu: bool,
    inference_lock: Mutex<()>,
}

/// 单条识别结果 (带时间轴)
#[derive(Debug, Clone)]
pub struct WhisperSegment {
    pub start: f64,
    pub end: f64,
    pub text: String,
}

/// 识别单块的中止条件: (seek 世代号, 本块开始时的快照) — 世代号变化 = 用户拖动了进度条
pub type AbortCheck = Option<(Arc<AtomicU64>, u64)>;

/// 单块识别错误: Aborted = 被 seek 抢占 (结果丢弃, 跳去新位置); Fatal = 真错误
#[derive(Debug)]
pub enum TranscribeError {
    Aborted,
    Fatal(String),
}

impl std::fmt::Display for TranscribeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TranscribeError::Aborted => write!(f, "识别被抢占中止"),
            TranscribeError::Fatal(e) => write!(f, "{}", e),
        }
    }
}

/// 识别参数
#[derive(Debug, Clone)]
pub struct WhisperParams {
    pub language: Option<String>, // None = 自动检测
}

impl WhisperEngine {
    /// 加载 GGML 格式的 whisper 模型
    pub fn new(model_path: &std::path::Path) -> Result<Self, String> {
        Self::with_device(
            model_path,
            cfg!(any(feature = "cuda", feature = "cuda-whisper")),
        )
    }

    pub fn on_gpu(&self) -> bool {
        self.on_gpu
    }

    pub fn with_device(model_path: &std::path::Path, use_gpu: bool) -> Result<Self, String> {
        let on_gpu = use_gpu && cfg!(any(feature = "cuda", feature = "cuda-whisper"));
        match Self::load(model_path, on_gpu) {
            Ok(engine) => Ok(engine),
            Err(e) if on_gpu => {
                eprintln!("[SubPilot] Whisper GPU加载失败({e})，回退CPU");
                Self::load(model_path, false)
            }
            Err(e) => Err(e),
        }
    }

    fn load(model_path: &std::path::Path, on_gpu: bool) -> Result<Self, String> {
        if !model_path.exists() {
            return Err(format!("模型不存在: {}", model_path.display()));
        }
        let mut ctx_params = WhisperContextParameters::default();
        ctx_params.use_gpu(on_gpu).gpu_device(0);
        // DTW token 级时间戳: 音乐/静音开场时 whisper 段级时间戳会整体前移+拉伸
        // (实测语音 1.75s 才开始, 段起点却报 0.00), 造成"字幕比说话早"。
        // DTW 按声学对齐纠正; 注意与 flash_attn 互斥(默认关, 勿开)。
        // 预设匹配 large-v3-turbo; 若换用其他模型需同步改这里。
        ctx_params.dtw_parameters(DtwParameters {
            mode: DtwMode::ModelPreset {
                model_preset: DtwModelPreset::LargeV3Turbo,
            },
            dtw_mem_size: 1024 * 1024 * 128,
        });
        let context = WhisperContext::new_with_params(model_path.to_str().unwrap(), ctx_params)
            .map_err(|e| format!("Whisper 模型加载失败: {:?}", e))?;
        // whisper无GPU时可能静默使用CPU；context初始化后注册表已经就绪。
        let on_gpu = on_gpu
            && unsafe {
                use whisper_rs::whisper_rs_sys as sys;
                // 只查询库持有的设备句柄，不解引用；句柄随后端注册表存活。
                !sys::wsp_ggml_backend_dev_by_type(
                    sys::wsp_ggml_backend_dev_type_GGML_BACKEND_DEVICE_TYPE_GPU,
                )
                .is_null()
                    || !sys::wsp_ggml_backend_dev_by_type(
                        sys::wsp_ggml_backend_dev_type_GGML_BACKEND_DEVICE_TYPE_IGPU,
                    )
                    .is_null()
            };
        if on_gpu {
            // 包括首次识别所需的状态/计算缓冲；可恢复的分配错误同样触发CPU重试。
            let _probe = context
                .create_state()
                .map_err(|e| format!("Whisper GPU状态初始化失败: {:?}", e))?;
        }
        Ok(Self {
            context,
            on_gpu,
            inference_lock: Mutex::new(()),
        })
    }

    /// 找模型文件
    pub fn find_model() -> Option<PathBuf> {
        paths::find_model(&[
            "whisper-turbo/ggml-model.bin",
            "whisper-large-v3-turbo.bin",
            "ggml-large-v3-turbo.bin",
        ])
    }

    /// 识别音频的一个片段 [start_sec, end_sec), 返回全局时间轴上的分段。
    /// abort: 世代号变化时中止识别 (seek 抢占, 返回 TranscribeError::Aborted)。
    pub fn transcribe_clip(
        &self,
        samples: &[f32], // 完整音频 (16kHz mono)
        start_sec: f64,
        end_sec: f64,
        params: &WhisperParams,
        abort: AbortCheck,
    ) -> Result<Vec<WhisperSegment>, TranscribeError> {
        // stop/start 不等待旧会话退出；共享 context 的 native 后端仍可能被旧块使用。
        // 将 state 的创建、推理与销毁一起串行化，等待期间已取消的请求不再启动。
        let _guard = self
            .inference_lock
            .lock()
            .map_err(|e| TranscribeError::Fatal(format!("识别锁失败: {e}")))?;
        if let Some((epoch, snap)) = &abort {
            if epoch.load(Ordering::Relaxed) != *snap {
                return Err(TranscribeError::Aborted);
            }
        }
        let total = samples.len();
        let from = ((start_sec * 16000.0) as usize).min(total);
        let to = ((end_sec * 16000.0) as usize).min(total).max(from);
        if to == from {
            return Ok(Vec::new());
        }
        let clip = &samples[from..to];

        let mut full_params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
        // 给 UI/视频解码/翻译线程留出余量, 避免识别把整机打满导致界面卡顿
        let threads = std::thread::available_parallelism()
            .map(|n| n.get().saturating_sub(10).clamp(4, 16) as i32)
            .unwrap_or(4);
        full_params.set_n_threads(threads);
        if let Some(lang) = &params.language {
            full_params.set_language(Some(lang.as_str()));
        }
        full_params.set_print_progress(false);
        full_params.set_print_special(false);
        full_params.set_print_realtime(false);
        full_params.set_print_timestamps(false);
        // 静音/幻觉抑制
        full_params.set_suppress_blank(true);
        full_params.set_no_speech_thold(0.6);
        // 每块独立上下文 (等价 Python 版 condition_on_previous_text=False)
        full_params.set_no_context(true);
        // seek 抢占: 世代号一变立即中止本块 (whisper 解码循环内检查, GPU 路径同样生效)
        if let Some((epoch, snap)) = &abort {
            let epoch = Arc::clone(epoch);
            let snap = *snap;
            full_params.set_abort_callback_safe(move || epoch.load(Ordering::Relaxed) != snap);
        }

        let mut state = self
            .context
            .create_state()
            .map_err(|e| TranscribeError::Fatal(format!("创建 whisper state 失败: {:?}", e)))?;

        match state.full(full_params, clip) {
            Ok(()) => {}
            Err(e) => {
                // 中止可能表现为错误返回; 以世代号为准区分抢占与真故障
                if let Some((epoch, snap)) = &abort {
                    if epoch.load(Ordering::Relaxed) != *snap {
                        return Err(TranscribeError::Aborted);
                    }
                }
                return Err(TranscribeError::Fatal(format!("Whisper 推理失败: {:?}", e)));
            }
        }
        // 部分版本中止时仍返回 0: 世代号已变则统一按抢占处理, 丢弃半成品
        if let Some((epoch, snap)) = &abort {
            if epoch.load(Ordering::Relaxed) != *snap {
                return Err(TranscribeError::Aborted);
            }
        }

        let segment_count = state.full_n_segments();

        let mut segments = Vec::new();
        for i in 0..segment_count {
            let Some(seg) = state.get_segment(i) else {
                continue;
            };
            // 静音/音乐过滤 (音乐/静音产生的幻觉)
            if seg.no_speech_probability() > 0.75 {
                continue;
            }
            let text = seg
                .to_str_lossy()
                .map_err(|e| TranscribeError::Fatal(format!("获取文本失败: {:?}", e)))?
                .trim()
                .to_string();

            // 段级 t0/t1 在音乐/静音开场时会整体前移+拉伸("字幕比说话早");
            // DTW 已把声学对齐时间写进每个 token 的 t_dtw, 这里聚合出修正后的段边界
            let (t0, t1) = dtw_segment_bounds(&seg);

            if !text.is_empty() {
                segments.push(WhisperSegment {
                    start: start_sec + t0 as f64 / 100.0, // whisper 时间单位: 百分之一秒
                    end: (start_sec + t1 as f64 / 100.0).min(end_sec),
                    text,
                });
            }
        }

        Ok(segments)
    }
}

/// 从段内 token 的 DTW 对齐时间 (t_dtw, 百分之一秒) 聚合段边界;
/// DTW 未生效/未对齐 (t_dtw 全 0) 时回退段级原始时间戳
fn dtw_segment_bounds(seg: &whisper_rs::WhisperSegment) -> (i64, i64) {
    let mut min = i64::MAX;
    let mut max = i64::MIN;
    for j in 0..seg.n_tokens() {
        if let Some(tok) = seg.get_token(j) {
            let td = tok.token_data();
            if td.t_dtw > 0 {
                min = min.min(td.t_dtw);
                max = max.max(td.t_dtw);
            }
        }
    }
    if min == i64::MAX {
        return (seg.start_timestamp(), seg.end_timestamp());
    }
    // DTW 时间点是 token 起点, 末尾补 0.5s 近似最后一个词的时长
    (min, max + 50)
}
