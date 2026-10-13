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

    // Android 无系统 ffmpeg: 用 symphonia 内置抽取 (mp4/mkv/webm 音轨)
    #[cfg(target_os = "android")]
    {
        if !wav_path.exists() {
            let samples = extract_symphonia(video_path)?;
            return Ok(samples);
        }
        return read_wav_16k(&wav_path);
    }

    // 桌面: 已有缓存则直接读取
    #[cfg(not(target_os = "android"))]
    {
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
}

/// Android: symphonia 解复用+解码音轨 → 混单声道 → 线性重采样 16k
#[cfg(target_os = "android")]
fn extract_symphonia(video_path: &str) -> Result<Vec<f32>, String> {
    use std::fs::File;
    use std::io::BufReader;
    use symphonia::core::audio::SampleBuffer;
    use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
    use symphonia::core::formats::FormatOptions;
    use symphonia::core::io::MediaSourceStream;
    use symphonia::core::meta::MetadataOptions;
    use symphonia::core::probe::Hint;

    let file = File::open(video_path).map_err(|e| format!("打开文件失败: {}", e))?;
    let mss = MediaSourceStream::new(Box::new(BufReader::new(file)), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = Path::new(video_path).extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let probed = symphonia::default::get_probe()
        .format(&hint, mss, &FormatOptions::default(), &MetadataOptions::default())
        .map_err(|e| format!("解复用失败: {:?} (不支持的容器/编码)", e))?;
    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or("没有音频轨道")?;
    let track_id = track.id;
    let sample_rate = track.codec_params.sample_rate.unwrap_or(48000) as f64;
    let channels = track
        .codec_params
        .channels
        .map(|c| c.count())
        .unwrap_or(2)
        .max(1);

    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("解码器创建失败: {:?}", e))?;

    let mut mono: Vec<f32> = Vec::new();
    let mut buf: Option<SampleBuffer<i16>> = None;
    loop {
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(_) => break, // EOF
        };
        if packet.track_id() != track_id {
            continue;
        }
        match decoder.decode(&packet) {
            Ok(decoded) => {
                let spec = *decoded.spec();
                let frames = decoded.capacity() as usize;
                let sb = buf.get_or_insert_with(|| SampleBuffer::<i16>::new(decoded.capacity() as u64, spec));
                sb.copy_interleaved_ref(decoded);
                let interleaved = sb.samples();
                for chunk in interleaved.chunks(spec.channels.count()) {
                    let sum: f32 = chunk
                        .iter()
                        .map(|&s| s as f32 / 32768.0)
                        .sum();
                    mono.push(sum / chunk.len() as f32);
                }
            }
            Err(symphonia::core::errors::Error::DecodeError(_)) => continue, // 跳过坏包
            Err(_) => break,
        }
        let _ = frames;
    }

    // 线性重采样到 16k (whisper 输入; 线性插值对 ASR 足够)
    if sample_rate == 16000.0 || mono.is_empty() {
        return Ok(mono);
    }
    let ratio = 16000.0 / sample_rate;
    let out_len = (mono.len() as f64 * ratio).floor() as usize;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let pos = i as f64 / ratio;
        let i0 = pos.floor() as usize;
        let i1 = (i0 + 1).min(mono.len() - 1);
        let frac = (pos - i0 as f64) as f32;
        out.push(mono[i0] * (1.0 - frac) + mono[i1] * frac);
    }
    let _ = channels;
    Ok(out)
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
