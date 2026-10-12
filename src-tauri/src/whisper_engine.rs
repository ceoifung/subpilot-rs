// Whisper 语音识别引擎 (whisper-rs 封装)

use std::path::{Path, PathBuf};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

pub struct WhisperEngine {
    context: WhisperContext,
    model_path: PathBuf,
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
    pub language: Option<String>,  // None = 自动检测
}

impl WhisperEngine {
    /// 加载 GGML 格式的 whisper 模型
    pub fn new(model_path: &Path) -> Result<Self, String> {
        if !model_path.exists() {
            return Err(format!("模型不存在: {}", model_path.display()));
        }
        let context = WhisperContext::new_with_params(
            model_path.to_str().unwrap(),
            WhisperContextParameters::default(),
        )
        .map_err(|e| format!("Whisper 模型加载失败: {:?}", e))?;

        Ok(Self {
            context,
            model_path: model_path.to_path_buf(),
        })
    }

    /// 找模型文件 (models/whisper-turbo/ggml-model.bin 或系统下载)
    pub fn find_model() -> PathBuf {
        // exe 目录 → 上级 → 上上级
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                for base in [dir.to_path_buf(), dir.parent().map(|p| p.to_path_buf()).unwrap_or_default(), dir.parent().and_then(|p| p.parent()).map(|p| p.to_path_buf()).unwrap_or_default()] {
                    let p = base.join("models/whisper-turbo/ggml-model.bin");
                    if p.exists() {
                        return p;
                    }
                }
            }
        }
        PathBuf::from("models/whisper-turbo/ggml-model.bin")
    }

    /// 识别整段音频 (16kHz mono f32)
    pub fn transcribe(
        &self,
        samples: &[f32],
        params: &WhisperParams,
    ) -> Result<Vec<WhisperSegment>, String> {
        let mut full_params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });

        if let Some(lang) = &params.language {
            full_params.set_language(Some(lang));
        }
        full_params.set_print_progress(false);
        full_params.set_print_special(false);
        full_params.set_print_realtime(false);
        full_params.set_print_timestamps(false);
        // VAD 过滤静音段
        full_params.set_no_speech_thold(0.6);
        full_params.set_suppress_blank(true);

        // 转换为 whisper 需要的 i16 → f32
        let mut state = self
            .context
            .create_state()
            .map_err(|e| format!("创建 whisper state 失败: {:?}", e))?;

        state
            .full(full_params, samples)
            .map_err(|e| format!("Whisper 推理失败: {:?}", e))?;

        let segment_count = state
            .full_n_segments()
            .map_err(|e| format!("获取段数失败: {:?}", e))?;

        let mut segments = Vec::new();
        for i in 0..segment_count {
            let text = state
                .full_get_segment_text(i)
                .map_err(|e| format!("获取文本失败: {:?}", e))?
                .trim()
                .to_string();

            let (t0, t1) = state
                .full_get_segment_t0_t1(i)
                .map_err(|e| format!("获取时间轴失败: {:?}", e))?;

            if !text.is_empty() {
                segments.push(WhisperSegment {
                    start: t0 as f64 / 100.0,  // whisper 时间单位: 百分之一秒
                    end: t1 as f64 / 100.0,
                    text,
                });
            }
        }

        Ok(segments)
    }
}
