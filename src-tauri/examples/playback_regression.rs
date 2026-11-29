//! Real model regression: full Chinese video + English translation + repeated seek cancellation.
#![allow(dead_code)]
#[path = "../src/audio.rs"]
mod audio;
#[path = "../src/paths.rs"]
mod paths;
#[path = "../src/translate.rs"]
mod translate;
#[path = "../src/whisper_engine.rs"]
mod whisper_engine;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc,
};
use whisper_engine::{TranscribeError, WhisperEngine, WhisperParams};
fn main() {
    let video = std::env::args().nth(1).expect("video path required");
    let cache = std::env::temp_dir().join("subpilot-playback-regression");
    std::fs::create_dir_all(&cache).unwrap();
    let samples = audio::extract_audio_16k(&video, &cache).unwrap();
    let engine = WhisperEngine::with_device(&WhisperEngine::find_model().unwrap(), cfg!(any(feature = "cuda", feature = "cuda-whisper"))).unwrap();
    let params = WhisperParams {
        language: Some(std::env::var("SUBPILOT_CHECK_LANG").unwrap_or("zh".into())),
    };
    let epoch = Arc::new(AtomicU64::new(0));
    // Simulate rapid forward/backward seeks while native inference is running.
    for i in 0..6 {
        let snap = epoch.load(Ordering::SeqCst);
        std::thread::scope(|s| {
            s.spawn(|| {
                std::thread::sleep(std::time::Duration::from_millis(100));
                epoch.fetch_add(1, Ordering::SeqCst);
            });
            let start = if i % 2 == 0 { 0.0 } else { 90.0 };
            assert!(matches!(
                engine.transcribe_clip(
                    &samples,
                    start,
                    start + 30.0,
                    &params,
                    Some((epoch.clone(), snap))
                ),
                Err(TranscribeError::Aborted)
            ));
        });
        println!("CANCEL {i}: OK");
    }
    let llm = if std::env::args().any(|a| a == "--asr-only") { None } else {
        Some(translate::TranslateEngine::with_device(&translate::TranslateEngine::find_model().unwrap(), false).unwrap())
    };
    let duration = samples.len() as f64 / 16000.0;
    let mut count = 0;
    let chunk: usize = std::env::var("SUBPILOT_CHECK_CHUNK").unwrap_or("30".into()).parse().unwrap();
    let player_chunks = std::env::args().any(|a| a == "--player-chunks");
    let mut windows = Vec::new();
    let mut position = 0;
    while position < duration.ceil() as usize {
        let length = if player_chunks && position == 0 { 12 } else { chunk };
        windows.push((position, length));
        position += length;
    }
    for (start, chunk) in windows {
        let segs = engine
            .transcribe_clip(
                &samples,
                start as f64,
                (start as f64 + chunk as f64).min(duration),
                &params,
                None,
            )
            .unwrap();
        let entries: Vec<_> = segs
            .iter()
            .take(3)
            .enumerate()
            .map(|(i, s)| (i as u64, s.text.clone()))
            .collect();
        if let Some(llm) = llm.as_ref().filter(|_| !entries.is_empty()) {
            let translated = llm.translate_batch(&entries, &[], "英文", None).unwrap();
            assert!(!translated.is_empty());
            println!("TRANSLATED {start}: {translated:?}");
        }
        count += segs.len();
        println!("CHUNK {start}: {} segments", segs.len());
    }
    assert!(count > 0);
    println!("PASS: {duration:.1}s, {count} segments, six cancellations and recovery");
}
