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

pub struct TranslateEngine {
    backend: LlamaBackend, // llama.cpp 需要全局初始化
    model: LlamaModel,
    n_ctx: u32,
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
        // GPU 版: 剩余显存 ≥10GB 时翻译模型也卸载到显卡, 不够则留 CPU (识别+视频解码优先)
        #[cfg(feature = "cuda")]
        {
            let free = free_vram_gb();
            if free >= 10.0 {
                eprintln!("[SubPilot] 剩余显存 {:.1}GB ≥ 10GB, 翻译模型卸载到 GPU", free);
                model_params = model_params.with_n_gpu_layers(u32::MAX);
            } else {
                eprintln!("[SubPilot] 剩余显存 {:.1}GB < 10GB, 翻译留在 CPU", free);
            }
        }
        #[cfg(feature = "vulkan")]
        {
            // 两个引擎共享手机内存，先部分卸载，为识别与视频解码留余量。
            let layers = if backend.supports_gpu_offload() { 16 } else { 0 };
            eprintln!("[SubPilot] Vulkan 翻译请求卸载 {layers} 层；实际后端见 ggml 日志");
            model_params = model_params.with_n_gpu_layers(layers);
        }
        let result = LlamaModel::load_from_file(&backend, model_path, &model_params);
        #[cfg(feature = "vulkan")]
        let result = result.or_else(|e| {
            eprintln!("[SubPilot] Vulkan 翻译加载失败: {e:?}; 尝试 CPU");
            LlamaModel::load_from_file(&backend, model_path, &LlamaModelParams::default().with_n_gpu_layers(0))
        });
        let model = result.map_err(|e| format!("模型加载失败: {:?}", e))?;

        Ok(Self {
            backend,
            model,
            n_ctx: 4096,
        })
    }

    /// 找模型文件
    pub fn find_model() -> Option<PathBuf> {
        paths::find_model(&["qwen3-4b-q4km.gguf", "qwen3.5-4b-abliterated.q4km.gguf"])
    }

    /// 批量翻译字幕 (带前文上下文)
    pub fn translate_batch(
        &self,
        entries: &[(u64, String)], // (uid, 原文)
        context_prev: &[String],   // 前几条译文
        target: &str,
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

        let output = self.generate(&prompt, 1200)?;
        self.parse_json(&output, entries.len())
    }

    /// LLM 推理 (贪心解码; 每批新建 context, 无状态)
    fn generate(&self, prompt: &str, max_tokens: u32) -> Result<String, String> {
        // 翻译限 8 线程: 留核给识别/视频解码/UI (默认会吃满全部核心, 拖动时界面卡死的元凶之一)
        let ctx_params = LlamaContextParams::default()
            .with_n_ctx(NonZeroU32::new(self.n_ctx))
            .with_n_threads(8);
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
