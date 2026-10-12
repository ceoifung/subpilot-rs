// LLM 翻译引擎 (llama-cpp-2 封装)
// 带前文上下文批量翻译, 保证人名/术语前后一致

use llama_cpp_2::context::params::LlamaContextParams;
use llama_cpp_2::llama_backend::LlamaBackend;
use llama_cpp_2::model::LlamaModel;

pub struct TranslateEngine {
    model: LlamaModel,
    _backend: LlamaBackend, // llama.cpp 需要全局初始化
}

/// 单条翻译结果
#[derive(Debug, Clone)]
pub struct TranslationResult {
    pub id: usize,
    pub zh: String,
}

impl TranslateEngine {
    /// 加载 GGUF 格式模型
    pub fn new(model_path: &std::path::Path) -> Result<Self, String> {
        if !model_path.exists() {
            return Err(format!("翻译模型不存在: {}", model_path.display()));
        }

        let backend = LlamaBackend::init().map_err(|e| format!("llama 初始化失败: {:?}", e))?;
        let model = LlamaModel::load_from_file(
            model_path,
            LlamaContextParams::default()
                .with_n_ctx(4096)
                .with_n_threads(std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4)),
        )
        .map_err(|e| format!("模型加载失败: {:?}", e))?;

        Ok(Self { model, _backend: backend })
    }

    /// 找模型文件
    pub fn find_model() -> std::path::PathBuf {
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                for base in [dir.to_path_buf(), dir.parent().map(|p| p.to_path_buf()).unwrap_or_default()] {
                    let p = base.join("models/qwen3-4b-q4km.gguf");
                    if p.exists() {
                        return p;
                    }
                }
            }
        }
        std::path::PathBuf::from("models/qwen3-4b-q4km.gguf")
    }

    /// 批量翻译字幕 (带前文上下文)
    pub fn translate_batch(
        &self,
        entries: &[(usize, String)],  // (序号, 原文)
        context_prev: &[String],       // 前几条译文
        target: &str,
    ) -> Result<Vec<TranslationResult>, String> {
        // 构造 prompt (与 Python 版一致)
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
            .map(|(i, t)| format!("{}. {}", i + 1, t))
            .collect::<Vec<_>>()
            .join("\n");

        let system = format!(
            "你是专业影视字幕翻译引擎。把用户给出的字幕行忠实翻译成{}。\
             保留原文语气/粗口/俚语, 不净化不说教。\
             只输出 JSON 数组, 每项 {{\"id\": 序号, \"zh\": \"译文\"}}。\n\
             前文参考:\n{}",
            target, ctx_text
        );

        // 构造 chat 消息
        let messages = vec![
            ("system".to_string(), system),
            ("user".to_string(), lines),
        ];

        // 应用 chat template
        let chat_str = self.apply_chat_template(&messages)?;

        // 推理
        let output = self.generate(&chat_str, 1200)?;

        // 解析 JSON
        self.parse_json(&output, entries.len())
    }

    /// 应用模型的 chat template
    fn apply_chat_template(&self, messages: &[(String, String)]) -> Result<String, String> {
        // Qwen 模型使用 ChatML 格式
        let mut prompt = String::new();
        for (role, content) in messages {
            prompt.push_str(&format!("<|im_start|>{}\n{}<|im_end|>\n", role, content));
        }
        prompt.push_str("<|im_start|>assistant\n");
        Ok(prompt)
    }

    /// LLM 推理 (简单贪心解码)
    fn generate(&self, prompt: &str, max_tokens: u32) -> Result<String, String> {
        use llama_cpp_2::context::LlamaContext;
        use llama_cpp_2::token::LlamaToken;

        let mut ctx = self
            .model
            .new_context(LlamaContextParams::default())
            .map_err(|e| format!("创建上下文失败: {:?}", e))?;

        // tokenize
        let tokens = self
            .model
            .str_to_token(prompt, false)
            .map_err(|e| format!("分词失败: {:?}", e))?;

        if tokens.is_empty() {
            return Err("prompt 为空".into());
        }

        // batch decode
        let mut output_tokens: Vec<LlamaToken> = Vec::new();
        let n_ctx = ctx.get_ctx_size() as usize;

        // 逐 token 生成
        let mut input_tokens: Vec<i32> = tokens.iter().map(|t| t.value as i32).collect();

        for _ in 0..max_tokens {
            if input_tokens.len() >= n_ctx - 4 {
                break;
            }

            // 评估当前 token
            let batch = llama_cpp_2::llama_batch::LlamaBatch::new(
                &input_tokens,
                input_tokens.len() as i32 - 1,
            );
            ctx.decode(batch)
                .map_err(|e| format!("解码失败: {:?}", e))?;

            // 采样 (贪心: 取概率最大的)
            let logits = ctx.get_logits_ith(-1)
                .map_err(|e| format!("获取 logits 失败: {:?}", e))?;

            let best_token = logits
                .iter()
                .enumerate()
                .max_by(|(_, a), (_, b)| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal))
                .map(|(i, _)| LlamaToken::new(i as i32))
                .ok_or("采样失败")?;

            // EOS 检测
            let eos = self.model.token_eot();
            if best_token == eos {
                break;
            }

            output_tokens.push(best_token);
            input_tokens = vec![best_token.value];
        }

        // detokenize
        let output = self
            .model
            .token_to_str(&output_tokens, false)
            .map_err(|e| format!("反分词失败: {:?}", e))?;

        Ok(output)
    }

    /// 解析模型返回的 JSON
    fn parse_json(&self, raw: &str, expected: usize) -> Result<Vec<TranslationResult>, String> {
        // 找到 JSON 数组
        let start = raw.find('[').ok_or("模型未返回 JSON")?;
        let end = raw.rfind(']').ok_or("JSON 未闭合")?;
        let json_str = &raw[start..=end];

        let parsed: Vec<serde_json::Value> =
            serde_json::from_str(json_str).map_err(|e| format!("JSON 解析失败: {}", e))?;

        let mut results = Vec::new();
        for item in parsed {
            if let Some(id) = item.get("id").and_then(|v| v.as_u64()) {
                if let Some(zh) = item.get("zh").and_then(|v| v.as_str()) {
                    results.push(TranslationResult {
                        id: id as usize,
                        zh: zh.trim().to_string(),
                    });
                }
            }
        }

        if results.is_empty() {
            return Err("翻译结果为空".into());
        }

        Ok(results)
    }
}
