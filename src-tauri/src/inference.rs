//! 推理设备策略。自动模式按一次完整模型组合预算，不能只看后加载模型的权重。
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum InferenceMode {
    #[default]
    Hybrid,
    Auto,
    Cpu,
    Gpu,
}

#[derive(Debug, Clone, Copy)]
pub struct Capabilities {
    pub whisper: bool,
    pub translate: bool,
}

impl Capabilities {
    pub fn compiled() -> Self {
        Self {
            whisper: cfg!(any(feature = "cuda", feature = "cuda-whisper")),
            translate: cfg!(any(feature = "cuda", feature = "cuda-llama")),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct DevicePlan {
    pub whisper_gpu: bool,
    pub translate_gpu: bool,
    pub free_gib: Option<f64>,
    pub whisper_gib: f64,
    pub translate_gib: f64,
    pub playback_gib: f64,
    pub reason: String,
}

// 当前large-v3-turbo、4B Q4、4096上下文的保守估算；不是显存分配保证。
pub fn choose_plan(
    mode: InferenceMode,
    caps: Capabilities,
    free_gib: Option<f64>,
    whisper_bytes: u64,
    translate_bytes: u64,
) -> DevicePlan {
    let gib = 1024.0 * 1024.0 * 1024.0;
    let mut plan = DevicePlan {
        whisper_gpu: false,
        translate_gpu: false,
        free_gib,
        whisper_gib: whisper_bytes as f64 / gib * 1.5 + 1.0,
        translate_gib: translate_bytes as f64 / gib + 1.5,
        playback_gib: 2.0,
        reason: String::new(),
    };
    match mode {
        InferenceMode::Hybrid => {
            plan.whisper_gpu = caps.whisper;
            plan.reason = "GPU识别 / CPU翻译：识别尝试GPU，无法使用时回退CPU；翻译固定CPU".into();
        }
        InferenceMode::Cpu => plan.reason = "CPU模式：识别和翻译均使用CPU".into(),
        InferenceMode::Gpu => {
            plan.whisper_gpu = caps.whisper;
            plan.translate_gpu = caps.translate;
            plan.reason = "GPU模式：尝试GPU，未编译CUDA或模型加载失败时使用CPU".into();
        }
        InferenceMode::Auto => {
            if let Some(free) = free_gib.filter(|f| f.is_finite() && *f >= 0.0) {
                let mut remaining = free - plan.playback_gib;
                if caps.whisper && remaining >= plan.whisper_gib {
                    plan.whisper_gpu = true;
                    remaining -= plan.whisper_gib;
                }
                // 能用GPU识别但装不下时，不抢先把显存分给翻译。
                if caps.translate
                    && (!caps.whisper || plan.whisper_gpu)
                    && remaining >= plan.translate_gib
                {
                    plan.translate_gpu = true;
                }
                plan.reason = format!(
                    "自动：可用显存{free:.1}GiB；识别预算{:.1}、翻译预算{:.1}、播放预留{:.1}GiB",
                    plan.whisper_gib, plan.translate_gib, plan.playback_gib
                );
            } else {
                plan.reason = "自动：无法可靠查询显存，使用CPU；可手动选择GPU模式".into();
            }
        }
    }
    plan
}

pub fn parse_free_gib(output: &str) -> Option<f64> {
    // 采用所有卡中最小的可用量，避免多卡顺序差异造成过于乐观的预算。
    let values: Option<Vec<f64>> = output
        .lines()
        .map(|line| {
            line.trim()
                .parse::<f64>()
                .ok()
                .filter(|n| n.is_finite() && *n >= 0.0)
        })
        .collect();
    values?.into_iter().reduce(f64::min).map(|mib| mib / 1024.0)
}

pub fn query_free_gib() -> Option<f64> {
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};
    let mut command = Command::new("nvidia-smi");
    command
        .args(["--query-gpu=memory.free", "--format=csv,noheader,nounits"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn().ok()?;
    let deadline = Instant::now() + Duration::from_secs(2);
    loop {
        match child.try_wait() {
            Ok(Some(_)) => {
                let output = child.wait_with_output().ok()?;
                return output
                    .status
                    .success()
                    .then(|| parse_free_gib(&String::from_utf8_lossy(&output.stdout)))
                    .flatten();
            }
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DeviceState {
    Pending,
    Loading,
    Cpu,
    Gpu,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelLoadStage { Pending, Preparing, Whisper, Translate, Ready, WaitingModels, Error }

#[derive(Debug, Clone, Serialize)]
pub struct ModelLoadProgress {
    pub stage: ModelLoadStage,
    pub message: String,
    pub completed: u8,
    pub total: u8,
}

#[derive(Debug, Clone, Serialize)]
pub struct InferenceStatus {
    pub active_mode: InferenceMode,
    pub whisper: DeviceState,
    pub translate: DeviceState,
    pub plan: Option<DevicePlan>,
    pub notes: Vec<String>,
    pub loading: ModelLoadProgress,
}

impl InferenceStatus {
    pub fn new(mode: InferenceMode) -> Self {
        Self {
            active_mode: mode,
            whisper: DeviceState::Pending,
            translate: DeviceState::Pending,
            plan: None,
            notes: vec![],
            loading: ModelLoadProgress { stage: ModelLoadStage::Pending,
                message: "准备加载AI模型（0/2）".into(), completed: 0, total: 2 },
        }
    }

    pub fn set_loading(&mut self, stage: ModelLoadStage, message: impl Into<String>) {
        let ready = |state| matches!(state, DeviceState::Cpu | DeviceState::Gpu);
        self.loading = ModelLoadProgress { stage, message: message.into(),
            completed: u8::from(ready(self.whisper)) + u8::from(ready(self.translate)), total: 2 };
    }

    pub fn model_loaded(&mut self) {
        if matches!(self.whisper, DeviceState::Cpu | DeviceState::Gpu)
            && matches!(self.translate, DeviceState::Cpu | DeviceState::Gpu) {
            self.set_loading(ModelLoadStage::Ready, "AI模型已加载（2/2）");
        } else {
            self.set_loading(ModelLoadStage::Preparing, "识别模型已加载，准备加载翻译模型（1/2）");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn default_hybrid_keeps_translation_on_cpu_and_falls_back_without_cuda() {
        assert_eq!(InferenceMode::default(), InferenceMode::Hybrid);
        for free in [None, Some(3.0), Some(30.0)] {
            let p = choose_plan(InferenceMode::Hybrid, Capabilities { whisper: true, translate: true }, free, 0, 0);
            assert!(p.whisper_gpu);
            assert!(!p.translate_gpu);
        }
        let p = choose_plan(InferenceMode::Hybrid, Capabilities { whisper: false, translate: true }, None, 0, 0);
        assert!(!p.whisper_gpu && !p.translate_gpu);
    }

    #[test]
    fn loading_only_finishes_after_both_models_and_keeps_failure_count() {
        let mut status = InferenceStatus::new(InferenceMode::Auto);
        assert_eq!(status.loading.stage, ModelLoadStage::Pending);
        status.whisper = DeviceState::Loading;
        status.set_loading(ModelLoadStage::Whisper, "加载识别");
        assert_eq!(status.loading.completed, 0);
        status.whisper = DeviceState::Gpu;
        status.model_loaded();
        assert_ne!(status.loading.stage, ModelLoadStage::Ready);
        assert_eq!(status.loading.completed, 1);
        status.translate = DeviceState::Loading;
        status.set_loading(ModelLoadStage::Translate, "加载翻译");
        assert_eq!(status.loading.completed, 1);
        status.translate = DeviceState::Error;
        status.set_loading(ModelLoadStage::Error, "翻译失败");
        assert_eq!(status.loading.completed, 1);
        status.translate = DeviceState::Cpu;
        status.model_loaded();
        assert_eq!(status.loading.stage, ModelLoadStage::Ready);
        assert_eq!(status.loading.completed, status.loading.total);
    }

    const GIB: u64 = 1024 * 1024 * 1024;
    fn plan(mode: InferenceMode, free: Option<f64>) -> DevicePlan {
        choose_plan(
            mode,
            Capabilities {
                whisper: true,
                translate: true,
            },
            free,
            GIB * 3 / 2,
            GIB * 5 / 2,
        )
    }
    #[test]
    fn auto_small_card_prioritizes_asr_and_large_card_uses_both() {
        let small = plan(InferenceMode::Auto, Some(8.0));
        assert!(small.whisper_gpu);
        assert!(!small.translate_gpu);
        let large = plan(InferenceMode::Auto, Some(30.0));
        assert!(large.whisper_gpu && large.translate_gpu);
        let busy = plan(InferenceMode::Auto, Some(3.0));
        assert!(!busy.whisper_gpu && !busy.translate_gpu);
    }
    #[test]
    fn explicit_modes_and_unavailable_backends() {
        let cpu = plan(InferenceMode::Cpu, Some(32.0));
        assert!(!cpu.whisper_gpu && !cpu.translate_gpu);
        let forced = plan(InferenceMode::Gpu, None);
        assert!(forced.whisper_gpu && forced.translate_gpu);
        for mode in [InferenceMode::Auto, InferenceMode::Cpu, InferenceMode::Gpu] {
            let p = choose_plan(
                mode,
                Capabilities {
                    whisper: false,
                    translate: false,
                },
                Some(32.0),
                GIB,
                GIB,
            );
            assert!(!p.whisper_gpu && !p.translate_gpu);
        }
        let llama_only = choose_plan(
            InferenceMode::Auto,
            Capabilities {
                whisper: false,
                translate: true,
            },
            Some(8.0),
            GIB,
            GIB,
        );
        assert!(!llama_only.whisper_gpu && llama_only.translate_gpu);
    }
    #[test]
    fn unknown_memory_is_conservative_and_threshold_includes_playback() {
        assert!(!plan(InferenceMode::Auto, None).whisper_gpu);
        assert!(!plan(InferenceMode::Auto, Some(f64::NAN)).translate_gpu);
        let p = plan(InferenceMode::Auto, Some(9.25));
        assert!(p.whisper_gpu && p.translate_gpu);
        assert!(!plan(InferenceMode::Auto, Some(9.24)).translate_gpu);
    }
    #[test]
    fn parse_gpu_probe_rejects_invalid_and_uses_smallest_card() {
        assert_eq!(parse_free_gib("32768\n8192\n"), Some(8.0));
        for invalid in ["", "N/A", "-1", "NaN", "8192\nN/A"] {
            assert_eq!(parse_free_gib(invalid), None);
        }
    }
}
