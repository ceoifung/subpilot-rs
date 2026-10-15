// llama 单侧冒烟: 只加载并推理 llama (CUDA), 定位双 ggml 隔离问题时二分用
use llama_cpp_2::context::params::LlamaContextParams;
use llama_cpp_2::llama_backend::LlamaBackend;
use llama_cpp_2::llama_batch::LlamaBatch;
use llama_cpp_2::model::params::LlamaModelParams;
use llama_cpp_2::model::LlamaModel;
use llama_cpp_2::token::LlamaToken;
use std::num::NonZeroU32;

fn main() {
    let model_path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("models/qwen3-4b-q4km.gguf");
    println!("== llama 单侧: {} ==", model_path.display());
    let backend = LlamaBackend::init().expect("llama 初始化失败");
    let mut mp = LlamaModelParams::default().with_n_gpu_layers(0)
        .with_devices(&[]).expect("配置CPU设备失败");
    // 与应用同策略: 默认 CPU (SUBPILOT_LLAMA_GPU=1 才上 GPU)
    #[cfg(feature = "cuda")]
    {
        use std::num::NonZeroU32;
        let _ = NonZeroU32::new(1);
        if std::env::var("SUBPILOT_LLAMA_GPU").as_deref() == Ok("1") {
            mp = LlamaModelParams::default().with_n_gpu_layers(u32::MAX);
        }
    }
    let threads = std::thread::available_parallelism()
        .map(|n| n.get().saturating_sub(2).clamp(4, 32))
        .unwrap_or(8);
    println!("threads={threads}");
    let model = LlamaModel::load_from_file(&backend, &model_path, &mp).expect("llama 加载失败");
    println!("加载 OK");
    let cp = LlamaContextParams::default()
        .with_n_ctx(NonZeroU32::new(2048))
        .with_offload_kqv(mp.n_gpu_layers() > 0)
        .with_op_offload(mp.n_gpu_layers() > 0)
        .with_n_threads(threads as i32);
    let mut ctx = model.new_context(&backend, cp).expect("上下文失败");
    let vocab = model.vocab();
    let mut tokens: Vec<LlamaToken> =
        vocab.tokenize("<|im_start|>user\n1+1=?<|im_end|>\n<|im_start|>assistant\n".as_bytes(), true, true);
    let eos = vocab.eot();
    let mut pos = 0i32;
    let mut out: Vec<LlamaToken> = Vec::new();
    for _ in 0..64 {
        let n = tokens.len();
        let mut batch = LlamaBatch::new(n, 1);
        for (i, t) in tokens.iter().enumerate() {
            batch.add(*t, pos + i as i32, &[0], i + 1 == n).expect("batch 失败");
        }
        ctx.decode(&mut batch).expect("解码失败");
        pos += n as i32;
        tokens.clear();
        let best = ctx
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
    let bytes = vocab.detokenize(&out, false, false);
    let text = String::from_utf8_lossy(&bytes);
    println!("推理 OK: {}", text.trim());
    assert!(!out.is_empty());
    println!("== llama 单侧通过 ==");
}
