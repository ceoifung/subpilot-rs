// 双 ggml 联合冒烟测试: 同一进程内先跑 whisper(CUDA) 识别, 再跑 llama(CUDA) 翻译,
// 验证 whisper-rs-sys 本地 fork 的 wsp_ 符号隔离 (隔离失效时 llama 图构建会触发
// GGML_ASSERT(a->op == GGML_OP_FLASH_ATTN_EXT) 卡死, 见 GPU 审计 journal)。
//
// 用法: cargo run --example joint_gpu_smoke --features cuda -- [wav] [whisper模型] [llama模型]
// wav 需为 16kHz mono pcm_s16le, 例:
//   ffmpeg -y -i video.mp4 -ar 16000 -ac 1 /tmp/smoke.16k.wav

use llama_cpp_2::context::params::LlamaContextParams;
use llama_cpp_2::llama_backend::LlamaBackend;
use llama_cpp_2::llama_batch::LlamaBatch;
use llama_cpp_2::model::params::LlamaModelParams;
use llama_cpp_2::model::LlamaModel;
use llama_cpp_2::token::LlamaToken;
use std::num::NonZeroU32;
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

fn repo_root() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_path_buf()
}

fn vram_used_mb() -> f64 {
    std::process::Command::new("nvidia-smi")
        .args(["--query-gpu=memory.used", "--format=csv,noheader,nounits"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .next()
                .and_then(|l| l.trim().parse::<f64>().ok())
        })
        .unwrap_or(f64::NAN)
}

/// 读 16kHz mono pcm_s16le WAV (RIFF 遍历 chunk 找 data)
fn read_wav_16k_mono(path: &std::path::Path) -> Result<Vec<f32>, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("读 wav 失败: {e}"))?;
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("不是 WAV 文件".into());
    }
    let mut pos = 12usize;
    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let len = u32::from_le_bytes(
            bytes[pos + 4..pos + 8]
                .try_into()
                .map_err(|_| "坏 chunk 头")?,
        ) as usize;
        let body = pos + 8;
        if id == b"data" {
            let end = (body + len).min(bytes.len());
            let samples = bytes[body..end]
                .chunks_exact(2)
                .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
                .collect();
            return Ok(samples);
        }
        pos = body + len + (len & 1);
    }
    Err("找不到 data chunk".into())
}

fn main() {
    let wav = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "/tmp/smoke.16k.wav".into());
    let whisper_model = std::env::args()
        .nth(2)
        .unwrap_or_else(|| repo_root().join("models/whisper-turbo/ggml-model.bin").display().to_string());
    let llama_model = std::env::args()
        .nth(3)
        .unwrap_or_else(|| repo_root().join("models/qwen3-4b-q4km.gguf").display().to_string());

    println!("== 联合冒烟: whisper CUDA + llama CUDA 同进程 ==");
    println!("wav={wav}\nwhisper={whisper_model}\nllama={llama_model}");
    println!("[显存] 起点 {:.0}MB", vram_used_mb());

    // ---- 1. whisper (CUDA) ----
    let t0 = std::time::Instant::now();
    let ctx = WhisperContext::new_with_params(&whisper_model, WhisperContextParameters::default())
        .expect("whisper 加载失败");
    println!("[显存] whisper 加载后 {:.0}MB ({}s)", vram_used_mb(), t0.elapsed().as_secs());

    let samples = read_wav_16k_mono(std::path::Path::new(&wav)).expect("读 wav 失败");
    let clip: Vec<f32> = samples.iter().take(16000 * 30).copied().collect();
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    params.set_n_threads(8);
    params.set_language(Some("en"));
    params.set_print_progress(false);
    params.set_print_special(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    let mut state = ctx.create_state().expect("创建 whisper state 失败");
    let t1 = std::time::Instant::now();
    state.full(params, &clip).expect("whisper 推理失败");
    println!("[显存] whisper 推理后 {:.0}MB ({}s)", vram_used_mb(), t1.elapsed().as_secs());

    let mut first_text = String::new();
    for i in 0..state.full_n_segments() {
        let seg = state.get_segment(i).expect("取分段失败");
        let text = seg.to_str_lossy().expect("取文本失败").trim().to_string();
        if !text.is_empty() {
            println!("[whisper] {text}");
            if first_text.is_empty() {
                first_text = text;
            }
        }
    }
    assert!(!first_text.is_empty(), "whisper 没有识别出任何内容");

    // ---- 2. llama (CUDA): 若符号隔离失效, 下面的图构建/解码即旧崩溃点 ----
    let backend = LlamaBackend::init().expect("llama 初始化失败");
    let mut model_params = LlamaModelParams::default();
    #[cfg(feature = "cuda")]
    {
        model_params = model_params.with_n_gpu_layers(u32::MAX);
    }
    let t2 = std::time::Instant::now();
    let model =
        LlamaModel::load_from_file(&backend, std::path::Path::new(&llama_model), &model_params)
            .expect("llama 加载失败");
    println!("[显存] llama 加载后 {:.0}MB ({}s)", vram_used_mb(), t2.elapsed().as_secs());

    let prompt = format!(
        "<|im_start|>system\n你是字幕翻译引擎, 只输出 JSON 数组 [{{\"id\":1,\"zh\":\"译文\"}}]<|im_end|>\n\
         <|im_start|>user\n1. {first_text}<|im_end|>\n<|im_start|>assistant\n"
    );
    let ctx_params = LlamaContextParams::default()
        .with_n_ctx(NonZeroU32::new(2048))
        .with_n_threads(8);
    let mut lctx = model
        .new_context(&backend, ctx_params)
        .expect("llama 创建上下文失败 (旧崩溃点)");

    let vocab = model.vocab();
    let mut tokens: Vec<LlamaToken> = vocab.tokenize(prompt.as_bytes(), true, true);
    let eos = vocab.eot();
    let mut pos: i32 = 0;
    let mut out: Vec<LlamaToken> = Vec::new();
    let t3 = std::time::Instant::now();
    for _ in 0..256 {
        let n = tokens.len();
        let mut batch = LlamaBatch::new(n, 1);
        for (i, tok) in tokens.iter().enumerate() {
            batch.add(*tok, pos + i as i32, &[0], i + 1 == n).expect("batch 失败");
        }
        lctx.decode(&mut batch).expect("llama 解码失败 (旧崩溃点)");
        pos += n as i32;
        tokens.clear();
        let best = lctx
            .get_logits_ith(-1)
            .iter()
            .enumerate()
            .max_by(|(_, a), (_, b)| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal))
            .map(|(i, _)| LlamaToken::new(i as i32))
            .expect("采样失败");
        if best == eos {
            break;
        }
        out.push(best);
        tokens = vec![best];
    }
    let text = String::from_utf8_lossy(&vocab.detokenize(&out, false, false)).to_string();
    let dt = t3.elapsed().as_secs_f64();
    println!(
        "[llama] {} tokens / {:.1}s = {:.1} tok/s (显存 {:.0}MB)",
        out.len(),
        dt,
        out.len() as f64 / dt,
        vram_used_mb()
    );
    println!("[llama] 输出: {}", text.trim());
    assert!(!out.is_empty(), "llama 无输出");

    println!("== 联合冒烟通过: 双 ggml 符号隔离有效 ==");
}
