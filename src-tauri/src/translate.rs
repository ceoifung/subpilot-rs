// LLM 翻译引擎 (llama-cpp-2 封装)
// 带前文上下文批量翻译, 保证人名/术语前后一致; 健壮解析模型输出

use crate::paths;
use llama_cpp_2::context::params::LlamaContextParams;
use llama_cpp_2::llama_backend::LlamaBackend;
use llama_cpp_2::llama_batch::LlamaBatch;
use llama_cpp_2::model::params::LlamaModelParams;
use llama_cpp_2::model::LlamaModel;
use llama_cpp_2::token::LlamaToken;
use serde_json::Value;
use std::collections::HashMap;
use std::num::NonZeroU32;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

/// 翻译批次被 seek 抢占的约定错误串 (run_translation 按此识别, 不算失败)
pub const ABORTED: &str = "__subpilot_aborted__";

/// 批次/生成的中止条件: (seek 世代号, 批次开始时的快照)
pub type AbortCheck<'a> = Option<(&'a Arc<AtomicU64>, u64)>;

pub struct TranslateEngine {
    backend: LlamaBackend, // llama.cpp 需要全局初始化
    model: LlamaModel,
    n_ctx: u32,
    /// 模型是否在 GPU: CPU 模式给足线程追赶播放(Python 版 cpu-2), GPU 模式限 8 留核给识别/解码
    on_gpu: bool,
}

/// 单条翻译结果 (id 为批次内 1-based 序号)
#[derive(Debug, Clone)]
pub struct TranslationResult {
    pub id: usize,
    pub zh: String,
}

/// 探测 NVIDIA 显卡剩余显存 (GB); 无显卡/查询失败返回 0
#[cfg(feature = "cuda")]
fn free_vram_gb() -> f64 {
    let out = std::process::Command::new("nvidia-smi")
        .args(["--query-gpu=memory.free", "--format=csv,noheader,nounits"])
        .output();
    match out {
        Ok(o) if o.status.success() => {
            let s = String::from_utf8_lossy(&o.stdout);
            s.lines()
                .next()
                .and_then(|l| l.trim().parse::<f64>().ok())
                .unwrap_or(0.0)
                / 1024.0
        }
        _ => 0.0,
    }
}

impl TranslateEngine {
    /// 加载 GGUF 格式模型
    pub fn new(model_path: &std::path::Path) -> Result<Self, String> {
        if !model_path.exists() {
            return Err(format!("翻译模型不存在: {}", model_path.display()));
        }

        let backend = LlamaBackend::init().map_err(|e| format!("llama 初始化失败: {:?}", e))?;
        let mut model_params = LlamaModelParams::default();
        // Python 版同款策略: 8GB 级显卡显存留给识别(GPU) + 视频解码/合成(WSLg 也吃 GPU),
        // 翻译默认走 CPU — 预跑机制下 CPU 翻译追得上播放, 且不再与播放抢 GPU(拖拽卡顿主因)。
        // 大显存用户可 SUBPILOT_LLAMA_GPU=1 强制翻译上 GPU。
        #[cfg(feature = "cuda")]
        {
            let force_gpu = std::env::var("SUBPILOT_LLAMA_GPU").as_deref() == Ok("1");
            if force_gpu {
                let free = free_vram_gb();
                let file_gb = std::fs::metadata(model_path)
                    .map(|m| m.len() as f64 / 1024.0 / 1024.0 / 1024.0)
                    .unwrap_or(0.0);
                // 权重之外还有 KV cache / 计算缓冲, 经验余量 ~1.5GB
                if free >= file_gb + 1.5 {
                    eprintln!(
                        "[SubPilot] SUBPILOT_LLAMA_GPU=1 且剩余显存 {:.1}GB ≥ 模型 {:.1}GB+余量, 翻译卸载到 GPU",
                        free, file_gb
                    );
                    model_params = model_params.with_n_gpu_layers(u32::MAX);
                } else {
                    eprintln!(
                        "[SubPilot] 剩余显存 {:.1}GB 装不下 {:.1}GB 翻译模型, 留在 CPU",
                        free, file_gb
                    );
                }
            } else {
                eprintln!("[SubPilot] 翻译走 CPU (显存留给识别+视频; SUBPILOT_LLAMA_GPU=1 可强制 GPU)");
            }
        }
        // 实际是否卸载 GPU (回退 CPU 后为 false), 决定推理线程数
        let mut on_gpu = false;
        #[cfg(feature = "cuda")]
        {
            let force_gpu = std::env::var("SUBPILOT_LLAMA_GPU").as_deref() == Ok("1");
            if force_gpu {
                let free = free_vram_gb();
                let file_gb = std::fs::metadata(model_path)
                    .map(|m| m.len() as f64 / 1024.0 / 1024.0 / 1024.0)
                    .unwrap_or(0.0);
                // 权重之外还有 KV cache / 计算缓冲, 经验余量 ~1.5GB
                if free >= file_gb + 1.5 {
                    eprintln!(
                        "[SubPilot] SUBPILOT_LLAMA_GPU=1 且剩余显存 {:.1}GB ≥ 模型 {:.1}GB+余量, 翻译卸载到 GPU",
                        free, file_gb
                    );
                    model_params = model_params.with_n_gpu_layers(u32::MAX);
                    on_gpu = true;
                } else {
                    eprintln!(
                        "[SubPilot] 剩余显存 {:.1}GB 装不下 {:.1}GB 翻译模型, 留在 CPU",
                        free, file_gb
                    );
                }
            } else {
                eprintln!("[SubPilot] 翻译走 CPU (显存留给识别+视频; SUBPILOT_LLAMA_GPU=1 可强制 GPU)");
            }
        }
        let model = match LlamaModel::load_from_file(&backend, model_path, &model_params) {
            Ok(m) => m,
            #[cfg(feature = "cuda")]
            Err(e) => {
                eprintln!("[SubPilot] 翻译模型 GPU 加载失败({:?}), 回退 CPU 重载", e);
                on_gpu = false;
                LlamaModel::load_from_file(&backend, model_path, &LlamaModelParams::default())
                    .map_err(|e| format!("模型加载失败: {:?}", e))?
            }
            #[cfg(not(feature = "cuda"))]
            Err(e) => return Err(format!("模型加载失败: {:?}", e)),
        };

        Ok(Self {
            backend,
            model,
            n_ctx: 4096,
            on_gpu,
        })
    }

    /// 找模型文件
    pub fn find_model() -> Option<PathBuf> {
        paths::find_model(&["qwen3-4b-q4km.gguf", "qwen3.5-4b-abliterated.q4km.gguf"])
    }

    /// 批量翻译字幕 (带前文上下文); cancel: seek 世代号变化时中止本批
    #[allow(clippy::too_many_arguments)]
    pub fn translate_batch(
        &self,
        entries: &[(u64, String)], // (uid, 原文)
        context_prev: &[String],   // 前几条译文
        target: &str,
        cancel: AbortCheck,
    ) -> Result<Vec<TranslationResult>, String> {
        let ctx_text = if context_prev.is_empty() {
            "(无)".to_string()
        } else {
            context_prev
                .iter()
                .map(|s| format!("- {}", s))
                .collect::<Vec<_>>()
                .join("\n")
        };

        let lines = entries
            .iter()
            .enumerate()
            .map(|(i, (_, t))| format!("{}. {}", i + 1, t))
            .collect::<Vec<_>>()
            .join("\n");

        let system = format!(
            "你是专业的影视字幕翻译引擎。把用户给出的字幕行忠实翻译成{}: \
             保留原文的语气/粗口/俚语, 不回避不净化不添加说教, 专有名词与前文保持一致。\
             只输出 JSON 数组, 每项 {{\"id\": 序号, \"zh\": \"译文\"}}, 不要输出其他内容。\n\
             前文参考译文:\n{}",
            target, ctx_text
        );

        // ChatML (Qwen 系列)
        let prompt = format!(
            "<|im_start|>system\n{}<|im_end|>\n<|im_start|>user\n{}<|im_end|>\n<|im_start|>assistant\n",
            system, lines
        );

        let output = self.generate(&prompt, 1200, cancel)?;
        self.parse_json(&output, entries.len())
    }

    /// LLM 推理 (贪心解码; 每批新建 context, 无状态); 逐 token 检查中止
    fn generate(&self, prompt: &str, max_tokens: u32, cancel: AbortCheck) -> Result<String, String> {
        // 线程策略: CPU 模式给足线程追赶播放(Python 版 cpu-2, 预跑追得上);
        // GPU 模式限 8 线程留核给识别/视频解码/UI
        let threads = if self.on_gpu {
            8
        } else {
            std::thread::available_parallelism()
                .map(|n| n.get().saturating_sub(2).clamp(4, 32))
                .unwrap_or(8)
        };
        let ctx_params = LlamaContextParams::default()
            .with_n_ctx(NonZeroU32::new(self.n_ctx))
            .with_n_threads(threads as i32);
        let mut ctx = self
            .model
            .new_context(&self.backend, ctx_params)
            .map_err(|e| format!("创建上下文失败: {:?}", e))?;

        let vocab = self.model.vocab();
        // parse_special=true: 把 <|im_start|> 等标记按特殊 token 分词
        let tokens = vocab.tokenize(prompt.as_bytes(), true, true);
        if tokens.is_empty() {
            return Err("prompt 为空".into());
        }

        let eos = vocab.eot();
        let mut output_tokens: Vec<LlamaToken> = Vec::new();
        let mut pos: i32 = 0;
        let mut input: Vec<LlamaToken> = tokens;

        for _ in 0..max_tokens {
            // seek 抢占: 世代号一变立即放弃本批 (条目由调用方放回字幕池)
            if let Some((epoch, snap)) = cancel {
                if epoch.load(Ordering::Relaxed) != snap {
                    return Err(ABORTED.to_string());
                }
            }
            if pos as usize + input.len() + 4 >= self.n_ctx as usize {
                break;
            }

            let n = input.len();
            let mut batch = LlamaBatch::new(n, 1);
            for (i, tok) in input.iter().enumerate() {
                batch
                    .add(*tok, pos + i as i32, &[0], i + 1 == n)
                    .map_err(|e| format!("batch 添加失败: {:?}", e))?;
            }
            ctx.decode(&mut batch)
                .map_err(|e| format!("解码失败: {:?}", e))?;
            pos += n as i32;
            input.clear();

            // 采样 (贪心: 概率最大)
            let logits = ctx.get_logits_ith(-1);
            let best = logits
                .iter()
                .enumerate()
                .max_by(|(_, a), (_, b)| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal))
                .map(|(i, _)| LlamaToken::new(i as i32))
                .ok_or("采样失败")?;

            if best == eos {
                break;
            }
            output_tokens.push(best);
            input = vec![best];
        }

        if output_tokens.is_empty() {
            return Err("模型无输出".into());
        }
        let bytes = vocab.detokenize(&output_tokens, false, false);
        Ok(String::from_utf8_lossy(&bytes).to_string())
    }

    /// 解析模型返回: 兼容 [{"id":1,"zh":".."}] 与 ["译文1","译文2"],
    /// 可能输出多个数组/夹带说明文字/思考块, 逐个提取合法 JSON 数组
    fn parse_json(&self, raw: &str, expected: usize) -> Result<Vec<TranslationResult>, String> {
        // 剥离思考块 (思考版模型)
        let raw = match raw.rfind("</think>") {
            Some(i) => &raw[i + "</think>".len()..],
            None => raw,
        };

        let mut items: Vec<Value> = Vec::new();
        let mut idx = 0usize;
        while let Some(rel) = raw[idx..].find('[') {
            let start = idx + rel;
            // 从最近的 ']' 开始尝试闭合, 失败则向后扩
            let mut search_from = start;
            let mut parsed_ok = false;
            while let Some(rel2) = raw[search_from..].find(']') {
                let end = search_from + rel2;
                match serde_json::from_str::<Value>(&raw[start..=end]) {
                    Ok(Value::Array(arr)) => {
                        items.extend(arr);
                        idx = end + 1;
                        parsed_ok = true;
                        break;
                    }
                    _ => search_from = end + 1,
                }
            }
            if !parsed_ok {
                idx = start + 1;
            }
        }

        if items.is_empty() {
            return Err(format!("模型未返回JSON: {:.80}", raw.trim()));
        }

        // 两种条目混合: dict 带 zh → 按 id; 纯字符串 → 按序补缺
        let mut got: HashMap<usize, String> = HashMap::new();
        let mut strs: Vec<String> = Vec::new();
        for it in items {
            match it {
                Value::Object(m) => {
                    if let Some(zh) = m.get("zh").and_then(|v| v.as_str()) {
                        let id = m.get("id").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                        got.insert(id, zh.trim().to_string());
                    }
                }
                Value::String(s) => {
                    let s = s.trim();
                    if !s.is_empty() {
                        // 去掉模型可能带上的 "1." 序号前缀
                        let s = s.trim_start_matches(|c: char| c.is_ascii_digit());
                        let s = s.trim_start_matches(['.', '、']).trim();
                        strs.push(s.to_string());
                    }
                }
                _ => {}
            }
        }
        let mut si = 0usize;
        for i in 1..=expected {
            if !got.contains_key(&i) && si < strs.len() {
                got.insert(i, strs[si].clone());
                si += 1;
            }
        }

        let mut results = Vec::new();
        for i in 1..=expected {
            if let Some(zh) = got.remove(&i) {
                if !zh.is_empty() {
                    results.push(TranslationResult { id: i, zh });
                }
            }
        }
        if results.is_empty() {
            return Err("翻译结果为空".into());
        }
        Ok(results)
    }
}
