// 路径发现: models 目录 / 字幕缓存 / ffmpeg
// 查找顺序: 环境变量 SUBPILOT_MODELS_DIR → cwd 及其上级 → exe 及其上级
// (dev 模式 cwd=src-tauri, 上级即项目根; release 模式 exe 在 target/release 或安装目录)

use std::path::{Path, PathBuf};

fn candidate_bases() -> Vec<PathBuf> {
    let mut bases = Vec::new();

    if let Ok(dir) = std::env::var("SUBPILOT_MODELS_DIR") {
        bases.push(PathBuf::from(dir));
    }

    // cwd 链 (dev: src-tauri → 项目根 → …)
    if let Ok(cwd) = std::env::current_dir() {
        let mut d = Some(cwd.as_path());
        while let Some(p) = d {
            bases.push(p.to_path_buf());
            d = p.parent();
        }
    }

    // exe 链 (release: .../target/release/subpilot → target → 项目根 → …)
    if let Ok(exe) = std::env::current_exe() {
        let mut d = exe.parent();
        while let Some(p) = d {
            bases.push(p.to_path_buf());
            d = p.parent();
        }
    }

    bases
}

/// models 目录: 第一个含有效文件的候选
pub fn models_dir() -> PathBuf {
    for base in candidate_bases() {
        let m = base.join("models");
        if m.is_dir() {
            if let Ok(mut it) = std::fs::read_dir(&m) {
                if it.next().is_some() {
                    return m;
                }
            }
        }
    }
    PathBuf::from("models")
}

/// 在 models 目录下找模型文件, 依次尝试多个相对路径
pub fn find_model(rels: &[&str]) -> Option<PathBuf> {
    let dir = models_dir();
    for rel in rels {
        let p = dir.join(rel);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

/// 视频旁的字幕缓存路径 (与 Python 版一致: <video>.xs.srt)
pub fn srt_cache_path(video: &str) -> PathBuf {
    let p = Path::new(video);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("video");
    p.with_file_name(format!("{}.xs.srt", stem))
}

/// 找可用的 ffmpeg: 项目 ffmpeg/bin → 系统 PATH
pub fn find_ffmpeg() -> String {
    let names = ["ffmpeg", "ffmpeg.exe"];
    for base in candidate_bases() {
        for n in names {
            let p = base.join("ffmpeg/bin").join(n);
            if p.is_file() {
                return p.to_string_lossy().to_string();
            }
        }
    }
    "ffmpeg".to_string()
}
