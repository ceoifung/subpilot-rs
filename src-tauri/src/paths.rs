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

/// 系统标准数据目录: Windows %APPDATA%\subpilot, Linux ~/.local/share/subpilot
pub fn data_dir() -> PathBuf {
    if let Ok(d) = std::env::var("APPDATA") {
        return PathBuf::from(d).join("subpilot");
    }
    if let Ok(x) = std::env::var("XDG_DATA_HOME") {
        return PathBuf::from(x).join("subpilot");
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join(".local/share/subpilot")
}

/// models 目录: 第一个含有效文件的候选
/// 候选: SUBPILOT_MODELS_DIR(设置即为权威目录) → cwd/exe 链的 models/ → deb 安装布局 (exe/../lib/subpilot/models) → 数据目录
pub fn models_dir() -> PathBuf {
    // 环境变量: 直接指向 models 目录本身, 设置后不再搜索其他位置
    if let Ok(dir) = std::env::var("SUBPILOT_MODELS_DIR") {
        return PathBuf::from(dir);
    }
    let mut cands: Vec<PathBuf> = Vec::new();
    for base in candidate_bases() {
        cands.push(base.join("models"));
        cands.push(base.join("lib/subpilot/models"));
    }
    cands.push(data_dir().join("models"));
    for m in &cands {
        if m.is_dir() {
            if let Ok(mut it) = std::fs::read_dir(m) {
                if it.next().is_some() {
                    return m.clone();
                }
            }
        }
    }
    // 默认下载位置: 数据目录 (总能创建)
    data_dir().join("models")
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

/// 视频旁的字幕缓存路径 (与 Python 版一致: <video>.xs.srt);
/// 在线视频 (http/https) 无法写在"视频旁", 落数据目录 srt/ 下, 用 URL 哈希区分
pub fn srt_cache_path(video: &str) -> PathBuf {
    if video.starts_with("http://") || video.starts_with("https://") {
        let mut h = std::collections::hash_map::DefaultHasher::new();
        std::hash::Hash::hash(&video, &mut h);
        let stem = video
            .split(&['/', '?', '#'][..])
            .filter(|s| !s.is_empty())
            .next_back()
            .unwrap_or("stream");
        let stem: String = stem
            .chars()
            .map(|c| {
                if c.is_alphanumeric() || c == '.' || c == '-' || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        let dir = data_dir().join("srt");
        let _ = std::fs::create_dir_all(&dir);
        return dir.join(format!(
            "{}.{:016x}.xs.srt",
            stem,
            std::hash::Hasher::finish(&h)
        ));
    }
    let p = Path::new(video);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("video");
    p.with_file_name(format!("{}.xs.srt", stem))
}

/// 找可用的 ffmpeg: 项目 ffmpeg/bin → deb 资源布局 → 系统 PATH
pub fn find_ffmpeg() -> String {
    let names = ["ffmpeg", "ffmpeg.exe"];
    for base in candidate_bases() {
        for n in names {
            let p = base.join("ffmpeg/bin").join(n);
            if p.is_file() {
                return p.to_string_lossy().to_string();
            }
            let p = base.join("lib/subpilot/ffmpeg/bin").join(n);
            if p.is_file() {
                return p.to_string_lossy().to_string();
            }
        }
    }
    "ffmpeg".to_string()
}
