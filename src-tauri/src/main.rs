// SubPilot — Tauri 后端入口
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod subtitle;

use std::sync::Mutex;
use tauri::{State};

/// 全局字幕引擎状态 (Tauri 自动管理生命周期)
pub struct AppState {
    pub engine: Mutex<subtitle::SubtitleEngine>,
}

fn main() {
    tauri::Builder::default()
        .manage(AppState {
            engine: Mutex::new(subtitle::SubtitleEngine::new()),
        })
        .invoke_handler(tauri::generate_handler![
            start_subtitle_engine,
            get_subtitle_at,
            get_engine_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running SubPilot");
}

/// 启动字幕引擎 (前端 loadVideo 时调用)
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
fn get_subtitle_at(
    time_sec: f64,
    state: State<AppState>,
) -> Option<subtitle::SubtitleEntry> {
    let engine = state.engine.lock().ok()?;
    engine.get_at(time_sec)
}

/// 获取引擎状态 (识别进度、翻译进度)
#[tauri::command]
fn get_engine_status(state: State<AppState>) -> subtitle::EngineStatus {
    state
        .engine
        .lock()
        .map(|e| e.status())
        .unwrap_or_default()
}
