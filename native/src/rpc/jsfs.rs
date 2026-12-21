//! Node's `path` (POSIX) and `fs` as the handlers were written against them: the same
//! paths out of `join` and `resolve`, the same `mtimeMs`, and errors
//! worded as Node and Bun word them ("ENOENT: no such file or directory, open
//! '/x'"), since the view shows those messages.

use std::path::Path;

/// `path.normalize`'s core: `.` and `..` resolved, repeated slashes folded.
fn normalize_string(path: &str, allow_above_root: bool) -> String {
    let mut out: Vec<&str> = Vec::new();
    for segment in path.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                if out.last().is_some_and(|last| *last != "..") {
                    out.pop();
                } else if allow_above_root {
                    out.push("..");
                }
            }
            other => out.push(other),
        }
    }
    out.join("/")
}

/// `path.normalize`.
pub fn normalize(path: &str) -> String {
    if path.is_empty() {
        return ".".into();
    }
    let absolute = path.starts_with('/');
    let trailing = path.ends_with('/');
    let mut body = normalize_string(path, !absolute);
    if body.is_empty() {
        if absolute {
            return "/".into();
        }
        return if trailing { "./".into() } else { ".".into() };
    }
    if trailing {
        body.push('/');
    }
    if absolute {
        format!("/{body}")
    } else {
        body
    }
}

/// `path.join(a, b)`.
pub fn join(a: &str, b: &str) -> String {
    let joined = match (a.is_empty(), b.is_empty()) {
        (true, true) => return ".".into(),
        (true, false) => b.to_string(),
        (false, true) => a.to_string(),
        _ => format!("{a}/{b}"),
    };
    normalize(&joined)
}

/// `path.resolve(cwd, path)`: absolute, normalised, no trailing slash.
pub fn resolve(cwd: &str, path: &str) -> String {
    let full = if path.starts_with('/') { path.to_string() } else { format!("{cwd}/{path}") };
    let body = normalize_string(&full, false);
    format!("/{body}")
}

/// `path.isAbsolute`.
pub fn is_absolute(path: &str) -> bool {
    path.starts_with('/')
}

/// `path.dirname`.
pub fn dirname(path: &str) -> String {
    if path.is_empty() {
        return ".".into();
    }
    let bytes = path.as_bytes();
    let has_root = bytes[0] == b'/';
    let mut end: Option<usize> = None;
    let mut matched_slash = true;
    for i in (1..bytes.len()).rev() {
        if bytes[i] == b'/' {
            if !matched_slash {
                end = Some(i);
                break;
            }
        } else {
            matched_slash = false;
        }
    }
    match end {
        None => (if has_root { "/" } else { "." }).into(),
        Some(1) if has_root => "//".into(),
        Some(e) => path[..e].into(),
    }
}

/// `path.basename`.
pub fn basename(path: &str) -> String {
    let trimmed = path.trim_end_matches('/');
    if trimmed.is_empty() {
        return if path.is_empty() { String::new() } else { String::new() };
    }
    trimmed.rsplit('/').next().unwrap_or("").to_string()
}

/// `path.extname`: from the last `.` of the base name, "" for a dot file or none.
pub fn extname(path: &str) -> String {
    let base = basename(path);
    match base.rfind('.') {
        Some(0) | None => String::new(),
        Some(i) => base[i..].to_string(),
    }
}

/// `fs.existsSync` (links followed).
pub fn exists(path: &str) -> bool {
    Path::new(path).exists()
}

/// `stats.mtimeMs` as Bun computes it.
pub fn mtime_ms(meta: &std::fs::Metadata) -> f64 {
    use std::os::unix::fs::MetadataExt;
    meta.mtime() as f64 * 1000.0 + meta.mtime_nsec() as f64 / 1_000_000.0
}

/// An `fs` error as Bun words it: `CODE: description, syscall 'path'`.
pub fn fs_error(error: &std::io::Error, syscall: &str, path: &str) -> String {
    let (code, text) = match error.raw_os_error() {
        Some(2) => ("ENOENT", "no such file or directory"),
        Some(13) => ("EACCES", "permission denied"),
        Some(1) => ("EPERM", "operation not permitted"),
        Some(21) => ("EISDIR", "illegal operation on a directory"),
        Some(20) => ("ENOTDIR", "not a directory"),
        Some(17) => ("EEXIST", "file already exists"),
        Some(28) => ("ENOSPC", "no space left on device"),
        Some(30) => ("EROFS", "read-only file system"),
        Some(36) => ("ENAMETOOLONG", "name too long"),
        Some(40) => ("ELOOP", "too many symbolic links encountered"),
        _ => return format!("{error}, {syscall} '{path}'"),
    };
    // Bun names no path for a read of a folder.
    if code == "EISDIR" && syscall == "read" {
        return format!("{code}: {text}, read");
    }
    format!("{code}: {text}, {syscall} '{path}'")
}

/// `readFileSync(path)`.
pub fn read(path: &str) -> Result<Vec<u8>, String> {
    let mut file = std::fs::File::open(path).map_err(|e| fs_error(&e, "open", path))?;
    let mut bytes = Vec::new();
    std::io::Read::read_to_end(&mut file, &mut bytes).map_err(|e| fs_error(&e, "read", path))?;
    Ok(bytes)
}

/// `writeFileSync(path, data)`.
pub fn write(path: &str, data: &[u8]) -> Result<(), String> {
    std::fs::write(path, data).map_err(|e| fs_error(&e, "open", path))
}

/// `mkdirSync(path, { recursive: true })`.
pub fn mkdir_all(path: &str) -> Result<(), String> {
    std::fs::create_dir_all(path).map_err(|e| fs_error(&e, "mkdir", path))
}

/// `String.prototype.slice(0, max)` in UTF-16 units (a pair cut in two is left whole: Rust strings hold no lone halves).
pub fn slice_units(text: &str, max: usize) -> String {
    let mut units = 0;
    for (at, c) in text.char_indices() {
        let next = units + c.len_utf16();
        if next > max {
            return text[..at].to_string();
        }
        units = next;
    }
    text.to_string()
}

/// `Math.round(x)` for the finite numbers settings hold.
pub fn js_round(x: f64) -> f64 {
    (x + 0.5).floor()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_as_node_makes_them() {
        assert_eq!(join("/a/b", "../c"), "/a/c");
        assert_eq!(join("/a/", "b/"), "/a/b/");
        assert_eq!(join("", ""), ".");
        assert_eq!(resolve("/home/x", "notes/../a.md"), "/home/x/a.md");
        assert_eq!(resolve("/home/x", "/y//z/"), "/y/z");
        assert_eq!(resolve("/", ".."), "/");
        assert_eq!(dirname("/a/b/c"), "/a/b");
        assert_eq!(dirname("/a"), "/");
        assert_eq!(dirname("a"), ".");
        assert_eq!(dirname("/a/b/"), "/a");
        assert_eq!(basename("/a/b.noter.html"), "b.noter.html");
        assert_eq!(basename("/a/b/"), "b");
        assert_eq!(extname("/a/b.noter.html"), ".html");
        assert_eq!(extname("/a/.bashrc"), "");
        assert_eq!(extname("/a/plan"), "");
        assert_eq!(normalize("a/../.."), "..");
    }

    #[test]
    fn errors_as_bun_words_them() {
        let missing = read("/no/such/file").unwrap_err();
        assert_eq!(missing, "ENOENT: no such file or directory, open '/no/such/file'");
        assert_eq!(read("/").unwrap_err(), "EISDIR: illegal operation on a directory, read");
    }

    #[test]
    fn slices_in_utf16_units() {
        assert_eq!(slice_units("abc", 2), "ab");
        assert_eq!(slice_units("a😀b", 3), "a😀");
        assert_eq!(slice_units("a😀b", 2), "a");
    }
}
