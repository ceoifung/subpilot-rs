//! 调用实际共享缓存与双引擎验证设备策略，不启动桌面。每种模式单独运行以释放模型。
#![allow(dead_code)]
#[path = "../src/audio.rs"]
mod audio;
#[path = "../src/inference.rs"]
mod inference;
#[path = "../src/paths.rs"]
mod paths;
#[path = "../src/subtitle.rs"]
mod subtitle;
#[path = "../src/translate.rs"]
mod translate;
#[path = "../src/whisper_engine.rs"]
mod whisper_engine;

fn main() {
    let mode = match std::env::args().nth(1).as_deref().unwrap_or("hybrid") {
        "hybrid" => inference::InferenceMode::Hybrid,
        "auto" => inference::InferenceMode::Auto,
        "cpu" => inference::InferenceMode::Cpu,
        "gpu" => inference::InferenceMode::Gpu,
        other => panic!("未知模式：{other}"),
    };
    let cache = subtitle::ModelCache::with_mode(mode);
    let finished = std::sync::atomic::AtomicBool::new(false);
    // 翻译先请求也必须先装识别；并发预载不能重复装载。
    let (whisper, llm) = std::thread::scope(|scope| {
        let observer = scope.spawn(|| {
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(120);
            let mut last = String::new();
            while !finished.load(std::sync::atomic::Ordering::SeqCst) && std::time::Instant::now() < deadline {
                let load = cache.inference_status().loading;
                let json = serde_json::to_string(&load).unwrap();
                if json != last { println!("MODEL_LOADING: {json}"); last = json; }
                if matches!(load.stage, inference::ModelLoadStage::Error | inference::ModelLoadStage::WaitingModels) { break; }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
        });
        let preloader = scope.spawn(|| cache.preload());
        let llm = cache.get_translate().expect("加载翻译");
        let whisper = cache.get_whisper().expect("加载识别");
        preloader.join().unwrap();
        finished.store(true, std::sync::atomic::Ordering::SeqCst);
        observer.join().unwrap();
        (whisper, llm)
    });
    assert!(std::sync::Arc::ptr_eq(
        &whisper,
        &cache.get_whisper().unwrap()
    ));
    assert!(std::sync::Arc::ptr_eq(
        &llm,
        &cache.get_translate().unwrap()
    ));
    let status = cache.inference_status();
    assert_eq!(status.loading.stage, inference::ModelLoadStage::Ready);
    assert_eq!(status.loading.completed, 2);
    println!("DEVICE_PLAN: {}", serde_json::to_string(&status).unwrap());
    if mode == inference::InferenceMode::Hybrid {
        assert!(!llm.lock().unwrap().on_gpu());
        if std::env::args().any(|a| a == "--require-hybrid-gpu") { assert!(whisper.on_gpu(), "本次验证要求实际GPU识别"); }
    }
    if mode == inference::InferenceMode::Cpu {
        assert!(!whisper.on_gpu());
        assert!(!llm.lock().unwrap().on_gpu());
    }
    if std::env::args().any(|a| a == "--infer") {
        let wav = std::env::var("SUBPILOT_CHECK_WAV").unwrap_or("/tmp/smoke.16k.wav".into());
        let samples = audio::read_wav_16k(std::path::Path::new(&wav)).unwrap();
        let segments = whisper
            .transcribe_clip(
                &samples,
                0.0,
                30.0,
                &whisper_engine::WhisperParams {
                    language: Some(std::env::var("SUBPILOT_CHECK_LANG").unwrap_or("en".into())),
                },
                None,
            )
            .expect("真实识别");
        assert!(
            segments.iter().any(|s| !s.text.trim().is_empty()),
            "识别结果为空"
        );
        println!("ASR_OK: {:?}", segments);
        let result = llm
            .lock()
            .unwrap()
            .translate_batch(&[(1, "The End.".into())], &[], "简体中文", None)
            .expect("真实翻译");
        assert!(result.iter().any(|r| !r.zh.trim().is_empty()), "翻译为空");
        println!("TRANSLATE_OK: {:?}", result);
    }
    println!("DEVICE_MODE_OK: {mode:?}");
}
