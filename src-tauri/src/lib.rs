// SubPilot — Tauri 后端入口
#[cfg(all(feature = "cuda", feature = "vulkan"))]
compile_error!("Choose either cuda or vulkan, not both");

mod audio;
mod media_server;
mod models;
mod paths;
mod subtitle;
mod translate;
mod whisper_engine;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::State;

/// 全局状态: 字幕引擎 + 共享模型缓存 + 批量任务 + 媒体服务器 + 模型下载
pub struct AppState {
    pub engine: Mutex<subtitle::SubtitleEngine>,
    pub models: Arc<subtitle::ModelCache>,
    pub batch: Arc<BatchState>,
    pub media: media_server::MediaServer,
    pub download: Arc<models::DownloadState>,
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let models = Arc::new(subtitle::ModelCache::new());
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
        .setup(|app| {
            // Android: 模型放在应用私有目录 (分区存储), 复用权威环境变量机制
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                if let Ok(dir) = app.path().app_data_dir() {
                    std::env::set_var("SUBPILOT_MODELS_DIR", dir.join("models"));
                    // 应用自建媒体目录(内部): 属主为应用, adb 可推文件进来且应用可读
                    let _ = std::fs::create_dir_all(dir.join("Movies"));
                }
                // 外部媒体目录: 必须由应用创建(adb/shell 建的目录属主是 shell, 应用会被拒)
                let _ = std::fs::create_dir_all(
                    "/storage/emulated/0/Android/data/com.subpilot.app/files/Movies",
                );
            }
            // panic 消息落地到应用文件 (Android stderr 不进 logcat, 一直拿不到第一现场)
            std::panic::set_hook(Box::new(|info| {
                let ts = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs())
                    .unwrap_or(0);
                let msg = format!(
                    "[unix:{}] thread {:?}\n{}\n---backtrace---\n{}",
                    ts,
                    std::thread::current().name(),
                    info,
                    std::backtrace::Backtrace::force_capture()
                );
                let path = std::env::var("SUBPILOT_MODELS_DIR")
                    .ok()
                    .map(|d| std::path::PathBuf::from(d).parent().map(|p| p.join("panic.log")))
                    .flatten()
                    .unwrap_or_else(|| std::path::PathBuf::from("/data/data/com.subpilot.app/files/panic.log"));
                let _ = std::fs::write(&path, msg);
            }));
            let _ = app;
            Ok(())
        })
        .manage(AppState {
            engine: Mutex::new(subtitle::SubtitleEngine::new(Arc::clone(&models))),
            models,
            batch: Arc::new(BatchState::default()),
            media,
            download,
        })
        .invoke_handler(tauri::generate_handler![
            start_subtitle_engine,
            get_subtitle_at,
            get_engine_status,
            set_playhead,
            seek_notify,
            set_processing_paused,
            preload_models,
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
            list_device_videos,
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

/// 拖动进度条期间暂停识别/翻译 (让核给视频解码), 松手恢复
#[tauri::command]
fn set_processing_paused(p: bool, state: State<AppState>) {
    if let Ok(e) = state.engine.lock() {
        e.set_paused(p);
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

/// Android: 扫描应用媒体目录的视频 (分区存储下应用目录可直接读; 用户用文件管理器把视频拷入
/// /storage/emulated/0/Android/data/com.subpilot.app/files/Movies/)
#[tauri::command]
fn list_device_videos() -> Vec<String> {
    // 应用目录(自建, 一定可读) + 共享目录(媒体权限授予后 FUSE 允许直接读)
    let mut dirs: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(d) = std::env::var("SUBPILOT_MEDIA_DIR") {
        dirs.push(d.into());
    }
    dirs.push(std::path::PathBuf::from(
        "/data/data/com.subpilot.app/files/Movies",
    ));
    dirs.push(std::path::PathBuf::from(
        "/storage/emulated/0/Android/data/com.subpilot.app/files/Movies",
    ));
    // 全机共享视频目录 (零拷贝: READ_MEDIA_VIDEO 权限下可直接打开, 不需导入)
    for d in ["Download", "Movies", "DCIM", "Pictures", "Music"] {
        dirs.push(std::path::PathBuf::from("/storage/emulated/0").join(d));
    }

    const EXTS: [&str; 10] = [
        "mp4", "mkv", "webm", "mov", "avi", "ts", "m4v", "flv", "mp3", "m4a",
    ];
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for dir in dirs {
        if let Ok(rd) = std::fs::read_dir(&dir) {
            for e in rd.flatten() {
                let p = e.path();
                if p.is_file()
                    && p.extension()
                        .and_then(|x| x.to_str())
                        .map(|x| EXTS.contains(&x.to_ascii_lowercase().as_str()))
                        .unwrap_or(false)
                {
                    let s = p.to_string_lossy().to_string();
                    if seen.insert(s.clone()) {
                        out.push(s);
                    }
                }
            }
        }
    }
    out.sort();
    out
}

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
