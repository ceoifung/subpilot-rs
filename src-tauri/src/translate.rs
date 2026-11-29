// LLM 翻译引擎 (llama-cpp-2 封装)
// 带前文上下文批量翻译, 保证人名/术语前后一致; 健壮解析模型输出

use crate::paths;
use llama_cpp_2::context::params::LlamaContextParams;
use llama_cpp_2::llama_backend::LlamaBackend;
use llama_cpp_2::llama_batch::LlamaBatch;
use llama_cpp_2::model::params::{LlamaModelParams, LlamaSplitMode};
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

fn cpu_model_params() -> Result<LlamaModelParams, String> {
    // 0层仅限制权重；空设备列表还要排除GPU算子/计算缓冲。
    LlamaModelParams::default()
        .with_n_gpu_layers(0)
        .with_devices(&[])
        .map_err(|e| format!("配置CPU翻译设备失败: {:?}", e))
}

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

impl TranslateEngine {
    /// 独立诊断例兼容旧环境变量；应用由ModelCache的设备计划显式调用with_device。
    pub fn new(model_path: &std::path::Path) -> Result<Self, String> {
        Self::with_device(
            model_path,
            std::env::var("SUBPILOT_LLAMA_GPU").as_deref() == Ok("1"),
        )
    }

    pub fn on_gpu(&self) -> bool {
        self.on_gpu
    }

    pub fn with_device(model_path: &std::path::Path, use_gpu: bool) -> Result<Self, String> {
        if !model_path.exists() {
            return Err(format!("翻译模型不存在: {}", model_path.display()));
        }

        let backend = LlamaBackend::init().map_err(|e| format!("llama 初始化失败: {:?}", e))?;
        let mut on_gpu = use_gpu
            && cfg!(any(feature = "cuda", feature = "cuda-llama"))
            && backend.supports_gpu_offload();
        let model_params = if on_gpu {
            LlamaModelParams::default()
                .with_n_gpu_layers(u32::MAX)
                .with_split_mode(LlamaSplitMode::None)
                .with_main_gpu(0)
        } else {
            cpu_model_params()?
        };
        let loaded = LlamaModel::load_from_file(&backend, model_path, &model_params)
            .map_err(|e| format!("{:?}", e))
            .and_then(|model| {
                if on_gpu {
                    // 提前验证KV/计算缓冲也能分配，避免仅权重成功就认为GPU可用。
                    let _probe = model
                        .new_context(&backend, Self::context_params(true, 4096))
                        .map_err(|e| format!("GPU上下文初始化失败: {:?}", e))?;
                }
                Ok(model)
            });
        let model = match loaded {
            Ok(m) => m,
            Err(e) if on_gpu => {
                eprintln!("[SubPilot] 翻译模型 GPU 加载失败({:?}), 回退 CPU 重载", e);
                on_gpu = false;
                LlamaModel::load_from_file(&backend, model_path, &cpu_model_params()?)
                    .map_err(|e| format!("模型加载失败: {:?}", e))?
            }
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

    fn context_params(on_gpu: bool, n_ctx: u32) -> LlamaContextParams {
        // 线程策略: CPU 模式给足线程追赶播放(Python 版 cpu-2, 预跑追得上);
        // GPU 模式限 8 线程留核给识别/视频解码/UI
        let threads = if on_gpu {
            8
        } else {
            std::thread::available_parallelism()
                .map(|n| n.get().saturating_sub(2).clamp(4, 32))
                .unwrap_or(8)
        };
        LlamaContextParams::default()
            .with_n_ctx(NonZeroU32::new(n_ctx))
            // generate 一次提交完整 prompt；必须覆盖允许的上下文长度。
            // 默认 n_batch=2048，长字幕/前文超过它会触发 native GGML_ASSERT。
            .with_n_batch(n_ctx)
            .with_offload_kqv(on_gpu)
            .with_op_offload(on_gpu)
            .with_n_threads(threads as i32)
    }

    /// LLM 推理 (贪心解码; 每批新建 context, 无状态); 逐 token 检查中止
    fn generate(
        &self,
        prompt: &str,
        max_tokens: u32,
        cancel: AbortCheck,
    ) -> Result<String, String> {
        let mut ctx = self
            .model
            .new_context(&self.backend, Self::context_params(self.on_gpu, self.n_ctx))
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

#[cfg(test)]
mod crash_regressions {
    use super::*;
    #[test]
    #[ignore = "requires the installed translation model; native regression"]
    fn long_prompt_does_not_abort_native_decoder() {
        let engine =
            TranslateEngine::with_device(&TranslateEngine::find_model().unwrap(), false).unwrap();
        let prompt = "hello ".repeat(2500);
        let n = engine
            .model
            .vocab()
            .tokenize(prompt.as_bytes(), true, true)
            .len();
        assert!(n > 2048 && n + 4 < engine.n_ctx as usize);
        println!("Native long-prompt regression: {n} tokens");
        assert!(!engine.generate(&prompt, 1, None).unwrap().is_empty());
    }

    #[test]
    fn complete_prompt_fits_native_batch_limit() {
        for on_gpu in [false, true] {
            let params = TranslateEngine::context_params(on_gpu, 4096);
            assert!(params.n_batch() >= 4096);
        }
    }
}
