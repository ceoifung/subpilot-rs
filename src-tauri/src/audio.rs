// 音频处理: 从视频提取 16kHz 单声道 WAV (ffmpeg), 解析为 f32 采样

use crate::paths;
use std::path::Path;
use std::process::Command;

/// 提取音频为 16kHz mono f32 采样 (whisper 输入格式)
pub fn extract_audio_16k(video_path: &str, cache_dir: &Path) -> Result<Vec<f32>, String> {
    let wav_path = cache_dir.join(format!(
        "{}.16k.wav",
        Path::new(video_path)
            .file_name()
            .and_then(|s| s.to_str())
            .map(sanitize)
            .unwrap_or_else(|| "audio".to_string())
    ));

    // 已有缓存则直接读取
    if wav_path.exists() {
        return read_wav_16k(&wav_path);
    }

    let ffmpeg = paths::find_ffmpeg();
    let mut cmd = Command::new(&ffmpeg);
    cmd.args([
        "-y",
        "-loglevel",
        "error",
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
        .map(|c| if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' { c } else { '_' })
        .collect()
}

/// 读取 16kHz mono WAV 为 f32 采样
fn read_wav_16k(path: &Path) -> Result<Vec<f32>, String> {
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
        let chunk_size = u32::from_le_bytes([
            data[pos + 4],
            data[pos + 5],
            data[pos + 6],
            data[pos + 7],
        ]) as usize;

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
