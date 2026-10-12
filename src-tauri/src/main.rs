// SubPilot — Tauri 后端入口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod audio;
mod paths;
mod subtitle;
mod translate;
mod whisper_engine;

use std::sync::{Arc, Mutex};
use tauri::State;

/// 全局状态: 字幕引擎 + 共享模型缓存
pub struct AppState {
    pub engine: Mutex<subtitle::SubtitleEngine>,
    pub models: Arc<subtitle::ModelCache>,
}

fn main() {
    let models = Arc::new(subtitle::ModelCache::new());
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            engine: Mutex::new(subtitle::SubtitleEngine::new(Arc::clone(&models))),
            models,
        })
        .invoke_handler(tauri::generate_handler![
            start_subtitle_engine,
            get_subtitle_at,
            get_engine_status,
            set_playhead,
            seek_notify,
            preload_models,
            export_srt,
        ])
        .run(tauri::generate_context!())
        .expect("error while running SubPilot");
}

/// 启动字幕引擎 (前端 loadVideo 时调用); 已有 SRT 缓存则直接使用
#[tauri::command]
fn start_subtitle_engine(
    video_path: String,
    language: Option<String>,
    target: String,
    state: State<AppState>,
) -> Result<String, String> {
    let mut engine = state.engine.lock().map_err(|e| e.to_string())?;
    engine
        .start(&video_path, language.as_deref(), &target)
        .map(|_| format!("引擎已启动: {}", video_path))
        .map_err(|e| format!("引擎启动失败: {}", e))
}

/// 获取指定时间点的字幕 (前端每帧调用)
#[tauri::command]
fn get_subtitle_at(time_sec: f64, state: State<AppState>) -> Option<subtitle::SubtitleEntry> {
    state.engine.lock().ok()?.get_at(time_sec)
}

/// 获取引擎状态
#[tauri::command]
fn get_engine_status(state: State<AppState>) -> subtitle::EngineStatus {
    state
        .engine
        .lock()
        .map(|e| e.status())
        .unwrap_or_default()
}

/// 播放器上报当前位置 (翻译优先级参考)
#[tauri::command]
fn set_playhead(t: f64, state: State<AppState>) {
    if let Ok(e) = state.engine.lock() {
        e.set_playhead(t);
    }
}

/// 播放器拖动进度条后调用: 目标区域没识别就优先补那里
#[tauri::command]
fn seek_notify(t: f64, state: State<AppState>) {
    if let Ok(e) = state.engine.lock() {
        e.seek_notify(t);
    }
}

/// 后台预载两个模型 (软件启动时调用, 打开视频时零等待)
#[tauri::command]
fn preload_models(state: State<AppState>) {
    let models = Arc::clone(&state.models);
    std::thread::spawn(move || models.preload());
}

/// 导出 SRT 到视频旁 (同时充当缓存, 二次打开秒出)
#[tauri::command]
fn export_srt(state: State<AppState>) -> Result<String, String> {
    state
        .engine
        .lock()
        .map_err(|e| e.to_string())?
        .export_srt()
}
