// 音频处理: 从视频提取 16kHz 单声道 WAV (ffmpeg), 解析为 f32 采样

use crate::paths;
use std::path::{Path, PathBuf};
use std::process::Command;

/// 提取音频为 16kHz mono f32 采样 (whisper 输入格式)
pub fn extract_audio_16k(video_path: &str, cache_dir: &Path) -> Result<Vec<f32>, String> {
    let wav_path = cache_dir.join(format!("{}.16k.wav", cache_stem(video_path)));

    // 已有缓存则直接读取
    if wav_path.exists() {
        return read_wav_16k(&wav_path);
    }

    let ffmpeg = paths::find_ffmpeg();
    let is_url = video_path.starts_with("http://") || video_path.starts_with("https://");
    let mut cmd = Command::new(&ffmpeg);
    cmd.args(["-y", "-loglevel", "error"]);
    // 在线视频: 断线自动重连 (仅对 http 协议生效, 本地文件不受影响)
    if is_url {
        cmd.args([
            "-reconnect",
            "1",
            "-reconnect_streamed",
            "1",
            "-reconnect_delay_max",
            "5",
        ]);
    }
    cmd.args([
        "-i",
        video_path,
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-f",
        "wav",
        wav_path.to_str().unwrap(),
    ]);
    // Windows: GUI 程序起控制台子进程会闪黑窗
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd
        .output()
        .map_err(|e| format!("ffmpeg 启动失败({}): {}", ffmpeg, e))?;

    if !output.status.success() {
        return Err(format!(
            "音轨抽取失败: {}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }

    read_wav_16k(&wav_path)
}

/// 文件名转储缓存安全字符
fn sanitize(name: &str) -> String {
    name.chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// 视频(含 URL)的缓存键: 文件名 + 路径/大小/mtime 哈希
fn cache_stem(video_path: &str) -> String {
    let stem = Path::new(video_path)
        .file_name()
        .and_then(|s| s.to_str())
        .map(sanitize)
        .unwrap_or_else(|| "audio".to_string());
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    std::hash::Hash::hash(&video_path, &mut hasher);
    if let Ok(meta) = std::fs::metadata(video_path) {
        std::hash::Hash::hash(&meta.len(), &mut hasher);
        if let Ok(t) = meta.modified() {
            if let Ok(d) = t.duration_since(std::time::UNIX_EPOCH) {
                std::hash::Hash::hash(&d.as_secs(), &mut hasher);
            }
        }
    }
    format!("{}.{:016x}", stem, std::hash::Hasher::finish(&hasher))
}

/// 每个分段的时长 (秒): 越小字幕延迟越低, 但块边界切词风险越高
pub const SEGMENT_SEC: f64 = 30.0;

/// 分段抽取器: ffmpeg 边下载边切成 30s 的 16k wav 块。
/// 用于在线视频/直播流 — 整轨抽取要等全部下载完才出第一句字幕, 直播流则永远等不完;
/// 分段后识别线程"吃完一块少一块", 天然支持边收边译。
pub struct SegmentedExtractor {
    child: std::process::Child,
    dir: PathBuf,
}

pub fn spawn_segmented_extraction_at(
    video_path: &str,
    cache_dir: &Path,
    start: f64,
    length: Option<f64>,
) -> Result<SegmentedExtractor, String> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    // 不删除同源旧目录：每次抽取有唯一目录，Drop只清理自身。
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let dir = cache_dir.join(format!(
        "{}.{}.{}.{}.segs",
        cache_stem(video_path),
        std::process::id(),
        nonce,
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    std::fs::create_dir(&dir).map_err(|e| format!("创建分段目录失败: {}", e))?;

    let ffmpeg = paths::find_ffmpeg();
    let mut cmd = Command::new(&ffmpeg);
    cmd.args(["-y", "-loglevel", "error"]);
    let is_url = video_path.starts_with("http://") || video_path.starts_with("https://");
    if is_url {
        cmd.args([
            "-reconnect",
            "1",
            "-reconnect_streamed",
            "1",
            "-reconnect_delay_max",
            "5",
        ]);
    }
    if start > 0.0 {
        cmd.args(["-ss", &format!("{:.6}", start)]);
    }
    cmd.args([
        "-i",
        video_path,
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-f",
        "segment",
        "-segment_time",
        &format!("{}", SEGMENT_SEC),
        "-segment_start_number",
        "0",
        "-segment_format",
        "wav",
    ]);
    if let Some(length) = length {
        cmd.args(["-t", &format!("{:.6}", length)]);
    }
    let pattern = dir.join("c%05d.wav");
    cmd.arg(pattern.to_str().unwrap());
    cmd.stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let child = cmd.spawn().map_err(|e| {
        let _ = std::fs::remove_dir_all(&dir);
        format!("ffmpeg 启动失败({}): {}", ffmpeg, e)
    })?;
    Ok(SegmentedExtractor { child, dir })
}

impl SegmentedExtractor {
    /// 第 k 块的路径
    pub fn chunk_path(&self, k: usize) -> PathBuf {
        self.dir.join(format!("c{:05}.wav", k))
    }

    /// ffmpeg 是否已退出 (流结束/出错)
    pub fn has_ended(&mut self) -> bool {
        self.child.try_wait().map(|s| s.is_some()).unwrap_or(true)
    }

    /// 失败退出不能冒充正常的点播结尾。
    pub fn check_exit(&mut self) -> Result<(), String> {
        if let Some(status) = self.child.try_wait().map_err(|e| e.to_string())? {
            if !status.success() {
                return Err(format!("在线流抽取失败: ffmpeg {}", status));
            }
        }
        Ok(())
    }

    /// 推理长期暂停或跟不上直播时设磁盘上限，避免无限堆积分段。
    pub fn check_backlog(&self) -> Result<(), String> {
        let bytes: u64 = std::fs::read_dir(&self.dir)
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .filter_map(|e| e.metadata().ok())
            .map(|m| m.len())
            .sum();
        if bytes > 128 * 1024 * 1024 {
            return Err("音轨积压超过128MB，请恢复处理或重新打开视频".into());
        }
        Ok(())
    }

    /// 停止抽取 (引擎停止/出错时)
    pub fn kill(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Drop for SegmentedExtractor {
    fn drop(&mut self) {
        self.kill();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

#[cfg(test)]
mod pipeline_tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    #[ignore = "需要SUBPILOT_TEST_HLS_URL或本地8765 Sintel测试服务"]
    fn same_source_has_isolated_directories_and_drop_reaps_children() {
        let url = std::env::var("SUBPILOT_TEST_HLS_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:8765/sintel/index.m3u8".into());
        let mut a =
            spawn_segmented_extraction_at(&url, &std::env::temp_dir(), 0.0, Some(45.0)).unwrap();
        let mut b =
            spawn_segmented_extraction_at(&url, &std::env::temp_dir(), 280.0, Some(32.1)).unwrap();
        let dir_a = a.dir.clone();
        let dir_b = b.dir.clone();
        assert_ne!(dir_a, dir_b);
        let limit = Instant::now() + Duration::from_secs(15);
        while !(a.has_ended() && b.has_ended()) {
            assert!(Instant::now() < limit, "本地HLS抽取超时");
            std::thread::sleep(Duration::from_millis(20));
        }
        a.check_exit().unwrap();
        b.check_exit().unwrap();
        let window_tail = read_wav_16k(&a.chunk_path(1)).unwrap();
        assert!((window_tail.len() as f64 / 16000.0 - 15.0).abs() < 0.1);
        assert!(!a.chunk_path(2).exists());
        let samples = read_wav_16k(&b.chunk_path(0)).unwrap();
        assert!((samples.len() as f64 / 16000.0 - 30.0).abs() < 0.1);
        let tail = read_wav_16k(&b.chunk_path(1)).unwrap();
        // 从280秒准确跳转后只剩约32秒，不能仍抽取原片开头。
        assert!(tail.len() > 16000 && tail.len() < 3 * 16000);
        drop(a);
        assert!(!dir_a.exists());
        assert!(dir_b.exists());
        let pid = b.child.id();
        drop(b);
        assert!(!dir_b.exists());
        #[cfg(target_os = "linux")]
        assert!(!PathBuf::from(format!("/proc/{}", pid)).exists());
    }

    #[test]
    #[ignore = "需要本地8765 Sintel测试服务"]
    fn dropping_a_running_extractor_reaps_it() {
        let input = "http://127.0.0.1:8765/sintel/index.m3u8";
        let a = spawn_segmented_extraction_at(input, &std::env::temp_dir(), 0.0, None).unwrap();
        let dir = a.dir.clone();
        let pid = a.child.id();
        drop(a);
        assert!(!dir.exists());
        #[cfg(target_os = "linux")]
        assert!(!PathBuf::from(format!("/proc/{}", pid)).exists());
    }
}

/// 读取 16kHz mono WAV 为 f32 采样
pub fn read_wav_16k(path: &Path) -> Result<Vec<f32>, String> {
    let data = std::fs::read(path).map_err(|e| format!("读取 WAV 失败: {}", e))?;
    parse_wav_f32(&data)
}

/// 解析 WAV 头 + PCM16 数据 → f32 [-1.0, 1.0]
fn parse_wav_f32(data: &[u8]) -> Result<Vec<f32>, String> {
    // 找 "data" chunk
    let mut pos = 12; // skip RIFF header
    let mut data_start = 0;
    let mut data_len = 0;

    while pos + 8 <= data.len() {
        let chunk_id = &data[pos..pos + 4];
        let chunk_size =
            u32::from_le_bytes([data[pos + 4], data[pos + 5], data[pos + 6], data[pos + 7]])
                as usize;

        match chunk_id {
            b"data" => {
                data_start = pos + 8;
                data_len = chunk_size.min(data.len().saturating_sub(data_start));
                break;
            }
            _ => {}
        }
        pos += 8 + chunk_size + (chunk_size & 1); // padding
    }

    if data_start == 0 || data_len == 0 {
        return Err("WAV 中未找到 PCM data".into());
    }

    // PCM16LE → f32 (16kHz mono, 由 ffmpeg 保证)
    let samples: Vec<f32> = data[data_start..data_start + data_len]
        .chunks_exact(2)
        .map(|b| i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0)
        .collect();

    Ok(samples)
}
