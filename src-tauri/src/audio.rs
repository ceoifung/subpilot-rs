// 音频处理: 从视频提取 16kHz 单声道 WAV
// 优先用内置解码(symphonia), 兜底用系统 ffmpeg

use std::io::Write;
use std::path::Path;
use std::process::Command;

/// 提取音频为 16kHz mono f32 采样 (whisper 输入格式)
pub fn extract_audio_16k(video_path: &str, cache_dir: &Path) -> Result<Vec<f32>, String> {
    let wav_path = cache_dir.join(format!(
        "{}.16k.wav",
        Path::new(video_path)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("audio")
    ));

    // 已有缓存则直接读取
    if wav_path.exists() {
        return read_wav_16k(&wav_path);
    }

    // 用 ffmpeg 转码 (最可靠, 支持所有格式)
    let ffmpeg = find_ffmpeg();
    let output = Command::new(&ffmpeg)
        .args([
            "-y", "-loglevel", "error",
            "-i", video_path,
            "-vn", "-ac", "1", "-ar", "16000",
            "-f", "wav",
            wav_path.to_str().unwrap(),
        ])
        .output()
        .map_err(|e| format!("ffmpeg 启动失败: {}", e))?;

    if !output.status.success() {
        return Err(format!(
            "音轨抽取失败: {}",
            String::from_utf8_lossy(&output.stderr)
        ));
    }

    read_wav_16k(&wav_path)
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
    let mut sample_rate = 16000;

    while pos + 8 <= data.len() {
        let chunk_id = &data[pos..pos + 4];
        let chunk_size = u32::from_le_bytes([
            data[pos + 4], data[pos + 5], data[pos + 6], data[pos + 7],
        ]) as usize;

        match chunk_id {
            b"fmt " => {
                if pos + 24 <= data.len() {
                    sample_rate = u32::from_le_bytes([
                        data[pos + 12], data[pos + 13], data[pos + 14], data[pos + 15],
                    ]);
                    let _ = sample_rate; // 假定 16k (我们用 ffmpeg 转的)
                }
            }
            b"data" => {
                data_start = pos + 8;
                data_len = chunk_size.min(data.len() - data_start);
                break;
            }
            _ => {}
        }
        pos += 8 + chunk_size + (chunk_size & 1); // padding
    }

    if data_start == 0 || data_len == 0 {
        return Err("WAV 中未找到 PCM data".into());
    }

    // PCM16LE → f32
    let samples: Vec<f32> = data[data_start..data_start + data_len]
        .chunks_exact(2)
        .map(|b| {
            let v = i16::from_le_bytes([b[0], b[1]]);
            v as f32 / 32768.0
        })
        .collect();

    Ok(samples)
}

/// 找可用的 ffmpeg (本地 → 系统 PATH)
fn find_ffmpeg() -> String {
    // 项目目录的 ffmpeg
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let local = dir.join("ffmpeg/bin/ffmpeg.exe");
            if local.exists() {
                return local.to_string_lossy().to_string();
            }
            // 上级目录 (dev 模式)
            if let Some(parent) = dir.parent() {
                let dev = parent.join("ffmpeg/bin/ffmpeg.exe");
                if dev.exists() {
                    return dev.to_string_lossy().to_string();
                }
            }
        }
    }
    "ffmpeg".to_string() // 系统 PATH
}
