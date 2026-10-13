// Whisper 语音识别引擎 (whisper-rs 封装)
// 分块识别: 每块独立调用 whisper, 时间轴加上块偏移; 块间响应 seek 重启

use crate::paths;
use std::path::PathBuf;
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};
use std::sync::Mutex;

pub struct WhisperEngine {
    // 模型常驻进程生命周期, 泄漏为 'static 以便 state(借用自 context) 能共存于本结构体
    context: &'static WhisperContext,
    // state 复用: 每块新建/销毁会走 whisper_free_state → ggml 释放路径,
    // 在 Android(bionic FORTIFY) 上该路径有互斥锁销毁竞态, 复用完全绕开且更快
    state: Mutex<Option<whisper_rs::WhisperState>>,
}

/// 单条识别结果 (带时间轴)
#[derive(Debug, Clone)]
pub struct WhisperSegment {
    pub start: f64,
    pub end: f64,
    pub text: String,
}

/// 识别参数
#[derive(Debug, Clone)]
pub struct WhisperParams {
    pub language: Option<String>, // None = 自动检测
}

impl WhisperEngine {
    /// 加载 GGML 格式的 whisper 模型
    pub fn new(model_path: &std::path::Path) -> Result<Self, String> {
        if !model_path.exists() {
            return Err(format!("模型不存在: {}", model_path.display()));
        }
        let mut context_params = WhisperContextParameters::default();
        if cfg!(feature = "vulkan") { context_params.use_gpu(true); }
        let result = WhisperContext::new_with_params(
            model_path.to_str().unwrap(),
            context_params,
        );
        #[cfg(feature = "vulkan")]
        let result = result.or_else(|e| {
            eprintln!("[SubPilot] Whisper Vulkan 加载失败: {e:?}; 尝试 CPU");
            let mut params = WhisperContextParameters::default();
            params.use_gpu(false);
            WhisperContext::new_with_params(model_path.to_str().unwrap(), params)
        });
        let context = result.map_err(|e| format!("Whisper 模型加载失败: {:?}", e))?;

        Ok(Self {
            context: Box::leak(Box::new(context)),
            state: Mutex::new(None),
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

    /// 识别音频的一个片段 [start_sec, end_sec), 返回全局时间轴上的分段
    pub fn transcribe_clip(
        &self,
        samples: &[f32], // 完整音频 (16kHz mono)
        start_sec: f64,
        end_sec: f64,
        params: &WhisperParams,
    ) -> Result<Vec<WhisperSegment>, String> {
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

        // 复用 state (首次创建后常驻; 识别可重入, 每次 full() 会重置内部状态)
        let mut state_guard = self
            .state
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if state_guard.is_none() {
            *state_guard = Some(
                self.context
                    .create_state()
                    .map_err(|e| format!("创建 whisper state 失败: {:?}", e))?,
            );
        }
        let state = state_guard.as_mut().unwrap();

        state
            .full(full_params, clip)
            .map_err(|e| format!("Whisper 推理失败: {:?}", e))?;

        let segment_count = state.full_n_segments();

        let mut segments = Vec::new();
        for i in 0..segment_count {
            let Some(seg) = state.get_segment(i) else {
                continue;
            };
            // 无语音段过滤 (音乐/静音产生的幻觉)
            if seg.no_speech_probability() > 0.75 {
                continue;
            }
            let text = seg
                .to_str_lossy()
                .map_err(|e| format!("获取文本失败: {:?}", e))?
                .trim()
                .to_string();

            let (t0, t1) = (seg.start_timestamp(), seg.end_timestamp());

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
