// SubPilot — Tauri 后端入口
// Both dev and release builds are desktop apps; a debug build must not flash a console.
#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

mod audio;
mod inference;
mod media_server;
mod models;
mod paths;
mod subtitle;
mod translate;
mod whisper_engine;

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Manager, State};

/// 全局状态: 字幕引擎 + 共享模型缓存 + 批量任务 + 媒体服务器 + 模型下载 + 应用配置
pub struct AppState {
    pub engine: Mutex<subtitle::SubtitleEngine>,
    pub player_session: AtomicU64,
    pub models: Arc<subtitle::ModelCache>,
    pub batch: Arc<BatchState>,
    pub media: media_server::MediaServer,
    pub download: Arc<models::DownloadState>,
    pub settings: Mutex<AppSettings>,
}

/// 应用配置 (data_dir/settings.json, 前端语言偏好等落这里而不是 localStorage:
/// WebView 的 localStorage 在 WSL/打包环境可能不可用, 且换设备无法带走)
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct AppSettings {
    /// 打开视频时是否弹窗询问语言 (false=直接用下面两个默认值)
    pub ask_language: bool,
    /// 默认源语言 (""=自动检测)
    pub source_lang: String,
    /// 默认目标语言
    pub target_lang: String,
    /// 字幕字号（像素）
    #[serde(default = "default_subtitle_font_size")]
    pub subtitle_font_size: u8,
    /// 原文字幕颜色
    #[serde(default = "default_subtitle_orig_color")]
    pub subtitle_orig_color: String,
    /// 译文字幕颜色
    #[serde(default = "default_subtitle_zh_color")]
    pub subtitle_zh_color: String,
    /// 字幕背景透明度（0.0-0.9）
    #[serde(default = "default_subtitle_bg_opacity")]
    pub subtitle_bg_opacity: f32,
    /// 两个模型的设备策略；旧配置缺字段时使用GPU识别/CPU翻译。
    #[serde(default)]
    pub inference_mode: inference::InferenceMode,
    /// 界面皮肤主题 ID（默认 "dark"，支持 dark/midnight/forest/amber/violet/light/paper/sakura）。
    #[serde(default = "default_theme")]
    pub theme: String,
    /// 界面语言: "system" / "zh-CN" / "en-US"。与字幕识别/翻译语言无关。
    #[serde(default = "default_ui_locale")]
    pub ui_locale: String,
}

fn default_theme() -> String {
    "dark".to_string()
}

fn default_ui_locale() -> String {
    "system".to_string()
}

fn default_subtitle_font_size() -> u8 {
    24
}

fn default_subtitle_orig_color() -> String {
    "#ffffff".to_string()
}

fn default_subtitle_zh_color() -> String {
    "#ffe4a0".to_string()
}

fn default_subtitle_bg_opacity() -> f32 {
    0.68
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            ask_language: false,
            source_lang: String::new(),
            target_lang: "简体中文".to_string(),
            subtitle_font_size: default_subtitle_font_size(),
            subtitle_orig_color: default_subtitle_orig_color(),
            subtitle_zh_color: default_subtitle_zh_color(),
            subtitle_bg_opacity: default_subtitle_bg_opacity(),
            inference_mode: inference::InferenceMode::Hybrid,
            theme: default_theme(),
            ui_locale: default_ui_locale(),
        }
    }
}

#[tauri::command]
fn toggle_fullscreen(window: tauri::WebviewWindow) -> Result<bool, String> {
    let next = !window.is_fullscreen().map_err(|e| e.to_string())?;
    window.set_fullscreen(next).map_err(|e| e.to_string())?;
    Ok(next)
}

fn settings_path() -> std::path::PathBuf {
    paths::data_dir().join("settings.json")
}

fn load_settings() -> AppSettings {
    std::fs::read_to_string(settings_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

#[cfg(test)]
mod settings_tests {
    use super::*;
    #[test]
    fn old_settings_keep_language_and_default_to_hybrid() {
        let old: AppSettings = serde_json::from_str(r#"{"ask_language":false,"source_lang":"ja","target_lang":"English"}"#).unwrap();
        assert!(!old.ask_language);
        assert_eq!(old.source_lang, "ja");
        assert_eq!(old.target_lang, "English");
        assert_eq!(old.inference_mode, inference::InferenceMode::Hybrid);
        assert_eq!(old.theme, "dark");
        assert_eq!(old.ui_locale, "system");
        assert_eq!(old.subtitle_font_size, 24);
        assert_eq!(old.subtitle_orig_color, "#ffffff");
        assert_eq!(old.subtitle_zh_color, "#ffe4a0");
        assert_eq!(old.subtitle_bg_opacity, 0.68);
    }
    #[test]
    fn modes_round_trip_and_unknown_values_are_rejected() {
        for mode in [inference::InferenceMode::Hybrid, inference::InferenceMode::Auto, inference::InferenceMode::Cpu, inference::InferenceMode::Gpu] {
            let settings = AppSettings { inference_mode: mode, ..Default::default() };
            let decoded: AppSettings = serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
            assert_eq!(decoded.inference_mode, mode);
        }
        assert!(serde_json::from_str::<inference::InferenceMode>("\"bogus\"").is_err());
    }
}

fn save_settings(s: &AppSettings) -> Result<(), String> {
    let p = settings_path();
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("创建配置目录失败: {}", e))?;
    }
    std::fs::write(&p, serde_json::to_string_pretty(s).unwrap())
        .map_err(|e| format!("写入配置失败: {}", e))
}

#[tauri::command]
fn get_settings(state: State<AppState>) -> AppSettings {
    state.settings.lock().map(|s| s.clone()).unwrap_or_default()
}

#[tauri::command]
fn set_settings(state: State<AppState>, settings: AppSettings) -> Result<(), String> {
    let mut guard = state.settings.lock().map_err(|e| e.to_string())?;
    // 设备策略在进程启动时冻结；保存不会替换正在运行/预载的模型。
    save_settings(&settings)?;
    *guard = settings;
    Ok(())
}

#[tauri::command]
fn get_inference_status(state: State<AppState>) -> inference::InferenceStatus {
    state.models.inference_status()
}

/// 当前字幕完整 SRT 文本 (前端配合"另存为"对话框使用)
#[tauri::command]
fn get_srt_content(session_id: u64, state: State<AppState>) -> Result<String, String> {
    let engine = state.engine.lock().map_err(|e| e.to_string())?;
    if state.player_session.load(Ordering::SeqCst) != session_id { return Err("播放会话已切换".into()); }
    engine.srt_text()
}

/// 写文本文件 (另存为对话框选定的路径)
#[tauri::command]
fn write_text_file(path: String, content: String) -> Result<(), String> {
    if let Some(dir) = std::path::Path::new(&path).parent() {
        if !dir.as_os_str().is_empty() {
            std::fs::create_dir_all(dir).map_err(|e| format!("创建目录失败: {}", e))?;
        }
    }
    std::fs::write(&path, content).map_err(|e| format!("写入失败: {}", e))
}

/// 批量导出任务状态 (前端轮询)
#[derive(Debug, Clone, serde::Serialize, Default)]
pub struct BatchFile {
    pub name: String,
    pub state: String, // 待处理 / 处理中 / ✓ 完成 / ✗ 失败 / 已取消
}

#[derive(Debug, Clone, serde::Serialize, Default)]
pub struct BatchInfo {
    pub running: bool,
    pub done: usize,
    pub total: usize,
    pub failed: usize,
    pub message: String,
    pub files: Vec<BatchFile>,
}

#[derive(Default)]
pub struct BatchState {
    pub running: AtomicBool,
    pub cancel: AtomicBool,
    pub info: Mutex<BatchInfo>,
}

fn main() {
    let settings = load_settings();
    let models = Arc::new(subtitle::ModelCache::with_mode(settings.inference_mode));
    let media = media_server::MediaServer::start()
        .expect("媒体服务器启动失败 (127.0.0.1 端口占用?)");
    eprintln!("[SubPilot] 媒体服务器: 127.0.0.1:{}", media.port());
    let download = Arc::new(models::DownloadState::new());
    // 下载完成 → 自动预载模型
    {
        let cache = Arc::clone(&models);
        let _ = download.on_done.lock().map(|mut f| {
            *f = Some(Arc::new(move || {
                let c = Arc::clone(&cache);
                std::thread::spawn(move || c.preload());
            }))
        });
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(AppState {
            engine: Mutex::new(subtitle::SubtitleEngine::new(Arc::clone(&models))),
            player_session: AtomicU64::new(0),
            models,
            batch: Arc::new(BatchState::default()),
            media,
            download,
            settings: Mutex::new(settings),
        })
        .setup(|app| {
            // 主窗口以 visible:false 创建；前端首屏初始化完成后调用 app_ready 显示。
            // 这里只做兜底：脚本异常时 5 秒后强制显示，避免进程在跑却看不到窗口。
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(5));
                if let Some(main) = handle.get_webview_window("main") {
                    if !main.is_visible().unwrap_or(true) {
                        let _ = main.show();
                        let _ = main.set_focus();
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            start_subtitle_engine,
            stop_subtitle_engine,
            set_stream_info,
            get_subtitle_at,
            get_engine_status,
            set_playhead,
            seek_notify,
            get_settings,
            set_settings,
            toggle_fullscreen,
            get_inference_status,
            get_srt_content,
            write_text_file,
            set_processing_paused,
            preload_models,
            app_ready,
            set_window_bg,
            export_srt,
            batch_export,
            get_batch_status,
            cancel_batch,
            diag_log,
            get_media_url,
            get_playlist,
            playlist_add,
            playlist_remove,
            playlist_clear,
            get_model_status,
            download_models,
            cancel_download,
            get_models_dir,
            open_models_dir,
            restart_app,
            get_build_variant,
        ])
        .run(tauri::generate_context!())
        .expect("error while running SubPilot");
}

/// 重启应用（Tauri updater 安装完成后调用）
#[tauri::command]
fn restart_app(app: tauri::AppHandle) {
    // 重启应用：退出当前进程，Windows 安装程序会重新启动新版本
    let _ = app.exit(0);
}

/// 当前构建变体：编译了 cuda-whisper feature 的是 GPU 版，否则为 CPU 版。
/// 前端据此展示对应文案；实际的更新源由构建时注入的 endpoint 决定（CPU/GPU 各自清单）。
#[tauri::command]
fn get_build_variant() -> &'static str {
    #[cfg(feature = "cuda-whisper")]
    { "gpu" }
    #[cfg(not(feature = "cuda-whisper"))]
    { "cpu" }
}

/// 启动字幕引擎 (前端 loadVideo 时调用); 已有 SRT 缓存则直接使用
#[tauri::command]
fn start_subtitle_engine(
    video_path: String,
    language: Option<String>,
    target: String,
    session_id: u64,
    state: State<AppState>,
) -> Result<String, String> {
    let mut engine = state.engine.lock().map_err(|e| e.to_string())?;
    if state.player_session.load(Ordering::SeqCst) != session_id { return Err("播放会话已切换".into()); }
    engine
        .start(&video_path, language.as_deref(), &target)
        .map(|_| format!("引擎已启动: {}", video_path))
        .map_err(|e| format!("引擎启动失败: {}", e))
}

/// 先登记新会话并停止旧引擎；迟到的旧请求不能停止新视频。
#[tauri::command]
fn stop_subtitle_engine(session_id: u64, state: State<AppState>) -> Result<(), String> {
    let mut engine = state.engine.lock().map_err(|e| e.to_string())?;
    if session_id >= state.player_session.load(Ordering::SeqCst) {
        state.player_session.store(session_id, Ordering::SeqCst);
        engine.stop();
    }
    Ok(())
}

#[tauri::command]
fn set_stream_info(seekable: bool, duration: f64, session_id: u64, state: State<AppState>) {
    if let Ok(engine) = state.engine.lock() {
        if session_id == state.player_session.load(Ordering::SeqCst) {
            engine.set_stream_info(seekable, duration);
        }
    }
}

#[tauri::command]
fn get_subtitle_at(time_sec: f64, session_id: u64, state: State<AppState>) -> Option<subtitle::SubtitleEntry> {
    let engine = state.engine.lock().ok()?;
    if session_id != state.player_session.load(Ordering::SeqCst) { return None; }
    engine.get_at(time_sec)
}

#[tauri::command]
fn get_engine_status(session_id: u64, state: State<AppState>) -> subtitle::EngineStatus {
    let Ok(engine) = state.engine.lock() else { return subtitle::EngineStatus::default(); };
    if session_id != state.player_session.load(Ordering::SeqCst) { return subtitle::EngineStatus::default(); }
    engine.status()
}

#[tauri::command]
fn set_playhead(t: f64, session_id: u64, state: State<AppState>) {
    if let Ok(engine) = state.engine.lock() {
        if session_id == state.player_session.load(Ordering::SeqCst) { engine.set_playhead(t); }
    }
}

#[tauri::command]
fn seek_notify(t: f64, session_id: u64, state: State<AppState>) {
    if let Ok(engine) = state.engine.lock() {
        if session_id == state.player_session.load(Ordering::SeqCst) { engine.seek_notify(t); }
    }
}

#[tauri::command]
fn set_processing_paused(p: bool, session_id: u64, state: State<AppState>) {
    if let Ok(engine) = state.engine.lock() {
        if session_id == state.player_session.load(Ordering::SeqCst) { engine.set_paused(p); }
    }
}

/// 同步窗口背景色到当前主题，避免 show 时先露出一帧默认深色再被页面覆盖。
#[tauri::command]
fn set_window_bg(color: String, app: tauri::AppHandle) -> Result<(), String> {
    fn parse(s: &str) -> Option<(u8, u8, u8)> {
        let inner = s.trim().strip_prefix("rgb")?;
        let inner = inner.trim_start_matches('a');
        let inner = inner.trim_start_matches('(').trim_end_matches(')');
        let mut parts = inner.split(',').map(|p| p.trim().parse::<u8>().ok());
        Some((parts.next()??, parts.next()??, parts.next()??))
    }
    let (r, g, b) = parse(&color).ok_or_else(|| format!("无法解析颜色: {color}"))?;
    if let Some(window) = app.get_webview_window("main") {
        window
            .set_background_color(Some(tauri::webview::Color(r, g, b, 255)))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 首屏初始化完成: 显示主窗口。
/// 严格按官方推荐：visible:false 创建 → 置顶 → show → 取消置顶，保证窗口首次出现即在前台。
#[tauri::command]
fn app_ready(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        window.set_always_on_top(true).map_err(|e| e.to_string())?;
        window.show().map_err(|e| e.to_string())?;
        window.set_always_on_top(false).map_err(|e| e.to_string())?;
    }
    Ok(())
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

/// 批量导出的单个文件规格 (每个文件可单独设置识别语言/翻译目标)
#[derive(Debug, Clone, serde::Deserialize)]
pub struct BatchFileSpec {
    pub path: String,
    pub language: Option<String>,
    pub target: Option<String>,
}

/// 批量导出: 多个视频依次 识别+翻译+存SRT (后台线程, 与播放器共享模型)
#[tauri::command]
fn batch_export(
    files: Vec<BatchFileSpec>,
    state: State<AppState>,
) -> Result<String, String> {
    if files.is_empty() {
        return Err("未选择文件".into());
    }
    if state.batch.running.load(Ordering::SeqCst) {
        return Err("批量任务进行中, 点「批量」可取消".into());
    }
    let models = Arc::clone(&state.models);
    let batch = Arc::clone(&state.batch);
    let n = files.len();
    std::thread::spawn(move || run_batch(files, models, batch));
    Ok(format!("批量任务已启动: {} 个文件", n))
}

/// 批量任务进度
#[tauri::command]
fn get_batch_status(state: State<AppState>) -> BatchInfo {
    state.batch.info.lock().map(|i| i.clone()).unwrap_or_default()
}

/// 取消批量任务
#[tauri::command]
fn cancel_batch(state: State<AppState>) {
    state.batch.cancel.store(true, Ordering::SeqCst);
}

/// 前端诊断日志 (排障用: 把 webview 内的测试结果打到后端 stdout)
#[tauri::command]
fn diag_log(msg: String) {
    eprintln!("[DIAG] {}", msg);
}

/// 获取视频的本地 HTTP 播放地址 (webkit 无法跨源加载 file://, 走内置媒体服务器)
#[tauri::command]
fn get_media_url(path: String, state: State<AppState>) -> Result<String, String> {
    if !std::path::Path::new(&path).is_file() {
        return Err(format!("文件不存在: {}", path));
    }
    Ok(state.media.url_for(&path))
}

// ============================================================
// 播放列表 (JSON 文件持久化: ~/.local/share/subpilot/playlist.json)
// ============================================================

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct PlaylistEntry {
    path: String,
    name: String,
    ts: u64,
}

/// 系统标准数据目录: Windows %APPDATA%\subpilot, Linux ~/.local/share/subpilot
fn data_dir() -> std::path::PathBuf {
    paths::data_dir()
}

fn playlist_path() -> std::path::PathBuf {
    data_dir().join("playlist.json")
}

static PLAYLIST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn read_playlist() -> Vec<PlaylistEntry> {
    let _g = PLAYLIST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    std::fs::read_to_string(playlist_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn write_playlist(l: &[PlaylistEntry]) -> Result<(), String> {
    let _g = PLAYLIST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let p = playlist_path();
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("创建目录失败: {}", e))?;
    }
    let json = serde_json::to_string_pretty(l).map_err(|e| e.to_string())?;
    std::fs::write(&p, json).map_err(|e| format!("写入播放列表失败: {}", e))
}

#[tauri::command]
fn get_playlist() -> Vec<PlaylistEntry> {
    read_playlist()
}

#[tauri::command]
fn playlist_add(path: String) -> Result<Vec<PlaylistEntry>, String> {
    let mut l = read_playlist();
    l.retain(|e| e.path != path);
    let name = std::path::Path::new(&path)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| path.clone());
    l.insert(
        0,
        PlaylistEntry {
            path,
            name,
            ts: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0),
        },
    );
    l.truncate(50);
    write_playlist(&l)?;
    Ok(l)
}

#[tauri::command]
fn playlist_remove(path: String) -> Result<Vec<PlaylistEntry>, String> {
    let mut l = read_playlist();
    l.retain(|e| e.path != path);
    write_playlist(&l)?;
    Ok(l)
}

#[tauri::command]
fn playlist_clear() -> Result<Vec<PlaylistEntry>, String> {
    write_playlist(&[])?;
    Ok(Vec::new())
}

// ============================================================
// 模型下载引导
// ============================================================

/// 各模型状态 (缺失/下载中/进度)
#[tauri::command]
fn get_model_status(state: State<AppState>) -> Vec<models::ModelStatus> {
    models::all_status(&state.download)
}

/// 下载所有缺失模型 (断点续传, 进度走 get_model_status 轮询)
#[tauri::command]
fn download_models(state: State<AppState>) -> Result<String, String> {
    if state.download.running.load(Ordering::SeqCst) {
        return Ok("下载进行中".into());
    }
    models::start_download(&state.download);
    Ok("下载已开始".into())
}

/// 取消模型下载 (已下载部分保留, 下次续传)
#[tauri::command]
fn cancel_download(state: State<AppState>) {
    models::cancel_download(&state.download);
}

/// 模型目录绝对路径 (模型管理面板展示, 便于用户自行替换模型文件)
#[tauri::command]
fn get_models_dir() -> String {
    paths::models_dir().to_string_lossy().to_string()
}

/// 在系统文件管理器中打开模型目录
#[tauri::command]
fn open_models_dir() -> Result<(), String> {
    let dir = paths::models_dir();
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建模型目录: {e}"))?;
    #[cfg(target_os = "windows")]
    let program = ("explorer", vec![dir.to_string_lossy().to_string()]);
    #[cfg(target_os = "macos")]
    let program = ("open", vec![dir.to_string_lossy().to_string()]);
    #[cfg(all(unix, not(target_os = "macos")))]
    let program = ("xdg-open", vec![dir.to_string_lossy().to_string()]);

    std::process::Command::new(program.0)
        .args(program.1)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("无法打开模型目录: {e}"))
}

fn run_batch(
    files: Vec<BatchFileSpec>,
    models: Arc<subtitle::ModelCache>,
    batch: Arc<BatchState>,
) {
    let total = files.len();
    let (mut done, mut failed) = (0usize, 0usize);
    batch.running.store(true, Ordering::SeqCst);
    batch.cancel.store(false, Ordering::SeqCst);

    fn report(batch: &Arc<BatchState>, running: bool, done: usize, failed: usize, total: usize, msg: &str, rows: &[BatchFile]) {
        if let Ok(mut m) = batch.info.lock() {
            *m = BatchInfo { running, done, total, failed, message: msg.to_string(), files: rows.to_vec() };
        }
    }
    fn set_file(files: &mut [BatchFile], i: usize, state: &str) {
        if let Some(f) = files.get_mut(i) {
            f.state = state.to_string();
        }
    }

    let mut rows: Vec<BatchFile> = files
        .iter()
        .map(|spec| {
            let name = std::path::Path::new(&spec.path)
                .file_name()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_else(|| spec.path.clone());
            BatchFile { name, state: "待处理".into() }
        })
        .collect();
    report(&batch, true, done, failed, total, "批量任务开始", &rows);

    for (i, spec) in files.iter().enumerate() {
        if batch.cancel.load(Ordering::SeqCst) {
            break;
        }
        let name = rows[i].name.clone();
        set_file(&mut rows, i, "处理中");
        report(&batch, true, done, failed, total, &format!("[{}/{}] {}", i + 1, total, name), &rows);
        let t0 = std::time::Instant::now();

        let mut engine = subtitle::SubtitleEngine::new(Arc::clone(&models));
        if let Err(e) = engine.start(&spec.path, spec.language.as_deref(), spec.target.as_deref().unwrap_or("简体中文")) {
            failed += 1;
            set_file(&mut rows, i, &format!("✗ {}", truncate(&e, 60)));
            report(&batch, true, done, failed, total, &rows[i].state, &rows);
            continue;
        }

        // 等待该文件识别+翻译完成 (缓存命中会立即完成); 行内实时显示引擎状态
        let mut ok = false;
        loop {
            if batch.cancel.load(Ordering::SeqCst) {
                break;
            }
            let st = engine.status();
            if st.current_message.contains("错误") {
                set_file(&mut rows, i, &format!("✗ {}", truncate(&st.current_message, 60)));
                break;
            }
            if st.asr_done && (st.total_entries == 0 || st.translated >= st.total_entries) {
                ok = true;
                break;
            }
            set_file(&mut rows, i, &truncate(&st.current_message, 40));
            report(&batch, true, done, failed, total, &format!("[{}/{}] {}", i + 1, total, name), &rows);
            std::thread::sleep(Duration::from_secs(1));
        }

        if ok {
            // 批量导出: 与源文件同目录同名 (movie.mp4 → movie.srt)
            let out = std::path::Path::new(&spec.path).with_extension("srt");
            match engine.export_srt_as(&out.to_string_lossy()) {
                Ok(p) => {
                    done += 1;
                    let n = engine.status().total_entries;
                    set_file(&mut rows, i, &format!("✓ {}秒, {}条 → {}", t0.elapsed().as_secs(), n, p));
                }
                Err(e) => {
                    failed += 1;
                    set_file(&mut rows, i, &format!("✗ 导出失败 ({})", truncate(&e, 50)));
                }
            }
        } else if batch.cancel.load(Ordering::SeqCst) {
            engine.stop();
            set_file(&mut rows, i, "已取消");
            break;
        }
        engine.stop();
        report(&batch, true, done, failed, total, &format!("[{}/{}] {}", i + 1, total, rows[i].state), &rows);
    }

    let cancelled = batch.cancel.load(Ordering::SeqCst);
    if cancelled {
        for f in rows.iter_mut() {
            if f.state == "待处理" {
                f.state = "已取消".into();
            }
        }
    }
    let msg = if cancelled {
        format!("⏹ 批量已取消: 成功 {}, 失败 {}", done, failed)
    } else {
        format!("✓ 批量完成: 成功 {}, 失败 {}", done, failed)
    };
    report(&batch, false, done, failed, total, &msg, &rows);
    batch.running.store(false, Ordering::SeqCst);
}

fn truncate(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}
