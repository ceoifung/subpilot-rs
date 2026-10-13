// 内置媒体服务器: webkit2gtk 禁止 http 页面跨源加载 file:/// 与 asset:// 本地视频,
// 改由 127.0.0.1 HTTP 伺服 (随机令牌防本机其他进程读取), 支持 Range 断点/拖动 seek

use std::io::{Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;

pub struct MediaServer {
    port: u16,
    token: String,
}

impl MediaServer {
    pub fn start() -> std::io::Result<Self> {
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let port = listener.local_addr()?.port();
        let token = format!(
            "sp{:x}{:x}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0),
            std::process::id()
        );
        let tok = token.clone();
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let tok = tok.clone();
                thread::spawn(move || handle_conn(stream, &tok));
            }
        });
        Ok(Self { port, token })
    }

    pub fn url_for(&self, path: &str) -> String {
        format!(
            "http://127.0.0.1:{}/{}/{}",
            self.port,
            self.token,
            urlencode(path)
        )
    }

    pub fn port(&self) -> u16 {
        self.port
    }
}

fn handle_conn(mut stream: TcpStream, token: &str) {
    // 读取请求头
    let mut buf: Vec<u8> = Vec::new();
    let mut tmp = [0u8; 4096];
    loop {
        match stream.read(&mut tmp) {
            Ok(0) => return,
            Ok(n) => {
                buf.extend_from_slice(&tmp[..n]);
                if buf.windows(4).any(|w| w == b"\r\n\r\n") {
                    break;
                }
                if buf.len() > 64 * 1024 {
                    return;
                }
            }
            Err(_) => return,
        }
    }
    let req = String::from_utf8_lossy(&buf);
    let mut lines = req.split("\r\n");
    let first = lines.next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");

    if method != "GET" && method != "HEAD" {
        let _ = write_simple(&mut stream, 405, "Method Not Allowed", 0, "", None);
        return;
    }

    // 解析 Range
    let mut range: Option<(u64, Option<u64>)> = None;
    for l in lines {
        if let Some(v) = l.split(':').next().map(|s| s.eq_ignore_ascii_case("range")) {
            if v {
                let spec = l.splitn(2, ':').nth(1).unwrap_or("").trim();
                if let Some(spec) = spec.strip_prefix("bytes=") {
                    let mut it = spec.splitn(2, '-');
                    let a = it.next().unwrap_or("");
                    let b = it.next().unwrap_or("");
                    if a.is_empty() && !b.is_empty() {
                        range = None; // bytes=-N 后缀式, 视频元素少用, 忽略
                    } else if let Ok(start) = a.parse::<u64>() {
                        range = Some((start, b.parse::<u64>().ok()));
                    }
                }
            }
        }
    }

    // 校验令牌
    let rest = target.trim_start_matches('/');
    let enc = match rest.strip_prefix(&format!("{}/", token)) {
        Some(e) => e,
        None => {
            let _ = write_simple(&mut stream, 403, "Forbidden", 0, "", None);
            return;
        }
    };
    let path = percent_decode(enc);
    if path.contains("..") {
        let _ = write_simple(&mut stream, 403, "Forbidden", 0, "", None);
        return;
    }

    let meta = match std::fs::metadata(&path) {
        Ok(m) if m.is_file() => m,
        _ => {
            let _ = write_simple(&mut stream, 404, "Not Found", 0, "", None);
            return;
        }
    };
    let total = meta.len();
    if total == 0 {
        let _ = write_simple(&mut stream, 200, "OK", 0, "application/octet-stream", None);
        return;
    }

    let ct = content_type(&path);
    let (status, start, end) = match range {
        Some((s, _)) if s >= total => {
            let _ = write_simple(&mut stream, 416, "Range Not Satisfiable", 0, &ct, None);
            return;
        }
        Some((s, e)) => ("206 Partial Content", s, e.unwrap_or(total - 1).min(total - 1)),
        None => ("200 OK", 0u64, total - 1),
    };
    let count = end - start + 1;

    let mut file = match std::fs::File::open(&path) {
        Ok(f) => f,
        Err(_) => {
            let _ = write_simple(&mut stream, 404, "Not Found", 0, "", None);
            return;
        }
    };
    if file.seek(SeekFrom::Start(start)).is_err() {
        return;
    }

    let mut head = format!(
        "HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nConnection: close\r\n",
        status, ct, count
    );
    if status.starts_with("206") {
        head.push_str(&format!(
            "Content-Range: bytes {}-{}/{}\r\n",
            start, end, total
        ));
    }
    head.push_str("\r\n");
    if stream.write_all(head.as_bytes()).is_err() {
        return;
    }
    if method == "GET" {
        let _ = std::io::copy(&mut file.take(count), &mut stream);
    }
}

fn write_simple(
    stream: &mut TcpStream,
    code: u16,
    reason: &str,
    len: u64,
    ct: &str,
    _range: Option<u64>,
) -> std::io::Result<()> {
    let head = format!(
        "HTTP/1.1 {} {}\r\nContent-Length: {}\r\nContent-Type: {}\r\nConnection: close\r\n\r\n",
        code, reason, len, ct
    );
    stream.write_all(head.as_bytes())
}

fn content_type(path: &str) -> String {
    let ext = path.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    let ct = match ext.as_str() {
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "avi" => "video/x-msvideo",
        "mov" => "video/quicktime",
        "ts" => "video/mp2t",
        "wmv" => "video/x-ms-wmv",
        "flv" => "video/x-flv",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "flac" => "audio/flac",
        "ogg" | "opus" => "audio/ogg",
        _ => "application/octet-stream",
    };
    ct.to_string()
}

fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() + 1 && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}
