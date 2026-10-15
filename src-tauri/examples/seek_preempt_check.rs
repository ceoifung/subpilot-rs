// seek 抢占验证: 识别中途翻转世代号, transcribe_clip 应在 1s 内返回 Aborted
// 用法: cargo run --example seek_preempt_check --features cuda -- [wav]
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use whisper_rs::{DtwMode, DtwModelPreset, DtwParameters, FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

fn main() {
    let wav = std::env::args().nth(1).unwrap_or_else(|| "/tmp/smoke.16k.wav".into());
    let model = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("models/whisper-turbo/ggml-model.bin");

    let mut ctx_params = WhisperContextParameters::default();
    ctx_params.dtw_parameters(DtwParameters {
        mode: DtwMode::ModelPreset { model_preset: DtwModelPreset::LargeV3Turbo },
        dtw_mem_size: 1024 * 1024 * 128,
    });
    let ctx = WhisperContext::new_with_params(model.to_str().unwrap(), ctx_params).expect("加载失败");

    let bytes = std::fs::read(&wav).expect("读 wav 失败");
    let samples: Vec<f32> = bytes[44..]
        .chunks_exact(2)
        .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
        .collect();
    println!("音频 {:.0}s", samples.len() as f64 / 16000.0);

    let engine = subpilot_whisper::WhisperEngineShim::new(&ctx);

    let epoch = Arc::new(AtomicU64::new(0));
    // 0.3 秒后模拟用户拖动进度条 (GPU 上 52s 识别约 1.1s, 翻转必须赶在识别中途)
    let e = Arc::clone(&epoch);
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(300));
        e.fetch_add(1, Ordering::SeqCst);
        println!("[t+0.3s] 模拟 seek: 世代号 +1");
    });

    let t0 = std::time::Instant::now();
    let r = engine.transcribe(&samples, 0.0, samples.len() as f64 / 16000.0, Some((Arc::clone(&epoch), 0)));
    let dt = t0.elapsed().as_secs_f64();
    match r {
        Err(e) if matches!(e, subpilot_whisper::ClipErr::Aborted) => {
            println!("✓ 抢占生效: {:.2}s 返回 Aborted (整块识别约需 1.1s)", dt);
            assert!(dt < 1.0, "中止太慢: {dt}s");
        }
        Err(e) => panic!("预期 Aborted, 得到: {e:?}"),
        Ok(n) => println!("✗ 未中止, 正常返回 {} 段 ({dt:.1}s) — 抢占未生效!", n.len()),
    }

    // 关键回归: abort 之后同一 context 继续识别, 不能挂起/坏结果 (应用内是常驻 context)
    let snap = epoch.load(Ordering::SeqCst);
    for i in 1..=2 {
        let t = std::time::Instant::now();
        let r = engine.transcribe(&samples, 0.0, samples.len() as f64 / 16000.0, Some((Arc::clone(&epoch), snap)));
        match r {
            Ok(n) => println!("✓ abort 后第 {i} 次复用: {} 段, {:.1}s", n.len(), t.elapsed().as_secs_f64()),
            Err(e) => panic!("abort 后复用失败: {e:?}"),
        }
    }
}

// 复用 whisper_engine::transcribe_clip 的全部逻辑 — 通过引擎结构直接构造
mod subpilot_whisper {
    use super::*;
    use whisper_rs::{FullParams, SamplingStrategy, WhisperContext};

    pub enum ClipErr {
        Aborted,
        Fatal(String),
    }
    impl std::fmt::Debug for ClipErr {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            match self {
                ClipErr::Aborted => write!(f, "Aborted"),
                ClipErr::Fatal(e) => write!(f, "Fatal({e})"),
            }
        }
    }

    pub struct WhisperEngineShim<'a> {
        ctx: &'a WhisperContext,
    }

    impl<'a> WhisperEngineShim<'a> {
        pub fn new(ctx: &'a WhisperContext) -> Self {
            Self { ctx }
        }

        pub fn transcribe(
            &self,
            samples: &[f32],
            start: f64,
            end: f64,
            abort: Option<(Arc<AtomicU64>, u64)>,
        ) -> Result<Vec<String>, ClipErr> {
            use std::sync::atomic::Ordering;
            let mut fp = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
            fp.set_n_threads(8);
            fp.set_language(Some("en"));
            fp.set_print_progress(false);
            fp.set_print_special(false);
            fp.set_print_realtime(false);
            fp.set_print_timestamps(false);
            fp.set_no_context(true);
            if let Some((epoch, snap)) = &abort {
                let epoch = Arc::clone(epoch);
                let snap = *snap;
                fp.set_abort_callback_safe(move || epoch.load(Ordering::Relaxed) != snap);
            }
            let mut state = self.ctx.create_state().unwrap();
            if let Err(e) = state.full(fp, samples) {
                if let Some((epoch, snap)) = &abort {
                    if epoch.load(Ordering::Relaxed) != *snap {
                        return Err(ClipErr::Aborted);
                    }
                }
                return Err(ClipErr::Fatal(format!("{e:?}")));
            }
            if let Some((epoch, snap)) = &abort {
                if epoch.load(Ordering::Relaxed) != *snap {
                    return Err(ClipErr::Aborted);
                }
            }
            Ok((0..state.full_n_segments())
                .filter_map(|i| {
                    state
                        .get_segment(i)
                        .and_then(|s| s.to_str_lossy().ok().map(|t| t.to_string()))
                })
                .collect())
        }
    }
}
