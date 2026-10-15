// whisper 单侧冒烟: 只加载并推理 whisper (CUDA), 定位双 ggml 隔离问题时二分用
// 用法: cargo run --example whisper_only --features cuda -- [wav]
use whisper_rs::{
    DtwMode, DtwModelPreset, DtwParameters, FullParams, SamplingStrategy, WhisperContext,
    WhisperContextParameters,
};

fn main() {
    let wav = std::env::args().nth(1).unwrap_or_else(|| "/tmp/smoke.16k.wav".into());
    let model = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("models/whisper-turbo/ggml-model.bin");
    println!("== whisper 单侧: {} ==", model.display());
    let mut ctx_params = WhisperContextParameters::default();
    ctx_params.dtw_parameters(DtwParameters {
        mode: DtwMode::ModelPreset {
            model_preset: DtwModelPreset::LargeV3Turbo,
        },
        dtw_mem_size: 1024 * 1024 * 128,
    });
    let ctx = WhisperContext::new_with_params(model.to_str().unwrap(), ctx_params)
        .expect("whisper 加载失败");
    println!("加载 OK");
    let bytes = std::fs::read(&wav).expect("读 wav 失败");
    let samples: Vec<f32> = bytes[44..]
        .chunks_exact(2)
        .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
        .take(16000 * 30)
        .collect();
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    params.set_n_threads(8);
    params.set_language(Some("en"));
    params.set_print_progress(false);
    params.set_print_special(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    let mut state = ctx.create_state().expect("state 失败");
    state.full(params, &samples).expect("推理失败");
    println!("推理 OK, {} 段", state.full_n_segments());
    for i in 0..state.full_n_segments() {
        let seg = state.get_segment(i).expect("seg 失败");
        // DTW 聚合边界 (与 whisper_engine.rs dtw_segment_bounds 相同逻辑)
        let (mut mn, mut mx) = (i64::MAX, i64::MIN);
        for j in 0..seg.n_tokens() {
            if let Some(t) = seg.get_token(j) {
                let td = t.token_data();
                if td.t_dtw > 0 {
                    mn = mn.min(td.t_dtw);
                    mx = mx.max(td.t_dtw);
                }
            }
        }
        let dtw = if mn == i64::MAX { String::new() } else { format!(" | DTW {:.2}-{:.2}", mn as f64 / 100.0, (mx + 50) as f64 / 100.0) };
        println!(
            "[ts] {:.2} - {:.2}{} | {}",
            seg.start_timestamp() as f64 / 100.0,
            seg.end_timestamp() as f64 / 100.0,
            dtw,
            seg.to_str_lossy().expect("t").trim()
        );
    }
    assert!(state.full_n_segments() > 0);
    println!("== whisper 单侧通过 ==");
}
