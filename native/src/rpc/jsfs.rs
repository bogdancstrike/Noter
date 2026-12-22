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

/// Whether paths here may start with a drive (`C:/…`) or a share (`//server/share/…`).
const WINDOWS: bool = cfg!(windows);

/// A path as the back end and the view write it: `/` between its parts on every system.
/// Windows takes `/` too, so one spelling serves the disk, the preferences, links and comparisons:
/// a drive's letter is a capital, and the `\\?\` form `canonicalize` answers is undone.
pub fn slashed(path: &str) -> String {
    slashed_on(WINDOWS, path)
}

fn slashed_on(windows: bool, path: &str) -> String {
    if !windows {
        return path.to_string();
    }
    let path = path.replace('\\', "/");
    let mut path = match (path.strip_prefix("//?/UNC/"), path.strip_prefix("//?/")) {
        (Some(share), _) => format!("//{share}"),
        (None, Some(plain)) => plain.to_string(),
        _ => path,
    };
    // `/C:/x`: how a `file:///C:/x` address names it.
    if has_drive(path.trim_start_matches('/')) && path.starts_with('/') {
        path = path.trim_start_matches('/').to_string();
    }
    if has_drive(&path) {
        path[..1].make_ascii_uppercase();
    }
    path
}

fn has_drive(path: &str) -> bool {
    let bytes = path.as_bytes();
    bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && (bytes.len() == 2 || bytes[2] == b'/')
}

/// A path the system gave (`current_dir`, a panel, a watcher), spelled as `slashed`.
pub fn from_os(path: &Path) -> String {
    slashed(&path.to_string_lossy())
}

/// The same path with the system's own separators, for the programs and Windows calls that want them.
pub fn to_os(path: &str) -> String {
    if WINDOWS { path.replace('/', "\\") } else { path.to_string() }
}

/// The user's home folder: `HOME`, or `USERPROFILE` on Windows (where `HOME` is some other program's idea).
pub fn home_dir() -> String {
    std::env::var(if WINDOWS { "USERPROFILE" } else { "HOME" }).map(|home| slashed(&home)).unwrap_or_else(|_| "/".into())
}

/// The folder for scratch files.
pub fn temp_dir() -> String {
    from_os(&std::env::temp_dir())
}

/// A slashed path's root, with its slash (`/`, `C:/`, `//server/share/`), "" for a relative one, and what follows it.
fn split_root(windows: bool, path: &str) -> (String, &str) {
    if windows {
        if has_drive(path) {
            return (format!("{}/", &path[..2]), path[2..].trim_start_matches('/'));
        }
        if let Some(share) = path.strip_prefix("//").filter(|rest| !rest.starts_with('/')) {
            let mut parts = share.splitn(3, '/');
            if let (Some(server), Some(folder)) = (parts.next(), parts.next().filter(|folder| !folder.is_empty())) {
                return (format!("//{server}/{folder}/"), parts.next().unwrap_or(""));
            }
        }
    }
    match path.strip_prefix('/') {
        Some(rest) => ("/".into(), rest),
        None => (String::new(), path),
    }
}

/// `path.normalize`.
pub fn normalize(path: &str) -> String {
    normalize_on(WINDOWS, path)
}

fn normalize_on(windows: bool, path: &str) -> String {
    if path.is_empty() {
        return ".".into();
    }
    let path = slashed_on(windows, path);
    let (root, rest) = split_root(windows, &path);
    let trailing = path.ends_with('/');
    let mut body = normalize_string(rest, root.is_empty());
    if body.is_empty() {
        if !root.is_empty() {
            return root;
        }
        return if trailing { "./".into() } else { ".".into() };
    }
    if trailing {
        body.push('/');
    }
    format!("{root}{body}")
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
    resolve_on(WINDOWS, cwd, path)
}

fn resolve_on(windows: bool, cwd: &str, path: &str) -> String {
    let path = slashed_on(windows, path);
    let (root, rest) = split_root(windows, &path);
    let (root, body) = if root.is_empty() || (windows && root == "/") {
        // Relative; or from the top of the working folder's drive.
        let cwd = slashed_on(windows, cwd);
        let (base, folder) = split_root(windows, &cwd);
        let full = if root.is_empty() { format!("{folder}/{rest}") } else { rest.to_string() };
        (if base.is_empty() { "/".into() } else { base }, normalize_string(&full, false))
    } else {
        (root, normalize_string(rest, false))
    };
    format!("{root}{body}")
}

/// `path.isAbsolute`.
pub fn is_absolute(path: &str) -> bool {
    is_absolute_on(WINDOWS, path)
}

fn is_absolute_on(windows: bool, path: &str) -> bool {
    let path = slashed_on(windows, path);
    if windows { !matches!(split_root(true, &path).0.as_str(), "" | "/") } else { path.starts_with('/') }
}

/// `path.dirname`.
pub fn dirname(path: &str) -> String {
    dirname_on(WINDOWS, path)
}

fn dirname_on(windows: bool, path: &str) -> String {
    if path.is_empty() {
        return ".".into();
    }
    let path = &slashed_on(windows, path);
    let (root, rest) = split_root(windows, path);
    if windows && root.len() > 1 {
        return match rest.trim_end_matches('/').rfind('/') {
            Some(at) => format!("{root}{}", rest[..at].trim_end_matches('/')),
            None => root,
        };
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
    let path = &slashed(path);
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
    crate::walk::mtime_ms(meta)
}

/// The system's error number by the name Node gives it, with its description.
#[cfg(unix)]
fn error_name(number: i32) -> Option<(&'static str, &'static str)> {
    Some(match number {
        libc::ENOENT => ("ENOENT", "no such file or directory"),
        libc::EACCES => ("EACCES", "permission denied"),
        libc::EPERM => ("EPERM", "operation not permitted"),
        libc::EISDIR => ("EISDIR", "illegal operation on a directory"),
        libc::ENOTDIR => ("ENOTDIR", "not a directory"),
        libc::EEXIST => ("EEXIST", "file already exists"),
        libc::ENOSPC => ("ENOSPC", "no space left on device"),
        libc::EROFS => ("EROFS", "read-only file system"),
        libc::ENAMETOOLONG => ("ENAMETOOLONG", "name too long"),
        libc::ELOOP => ("ELOOP", "too many symbolic links encountered"),
        _ => return None,
    })
}

/// Windows' own numbers (winerror.h), as libuv names them.
#[cfg(windows)]
fn error_name(number: i32) -> Option<(&'static str, &'static str)> {
    Some(match number {
        2 | 3 | 15 | 53 | 67 | 123 | 161 => ("ENOENT", "no such file or directory"),
        5 => ("EACCES", "permission denied"),
        32 | 33 => ("EBUSY", "resource busy or locked"),
        19 => ("EROFS", "read-only file system"),
        39 | 112 => ("ENOSPC", "no space left on device"),
        80 | 183 => ("EEXIST", "file already exists"),
        206 => ("ENAMETOOLONG", "name too long"),
        267 => ("ENOTDIR", "not a directory"),
        1921 => ("ELOOP", "too many symbolic links encountered"),
        _ => return None,
    })
}

/// An `fs` error as Bun words it: `CODE: description, syscall 'path'`.
pub fn fs_error(error: &std::io::Error, syscall: &str, path: &str) -> String {
    let Some((code, text)) = error.raw_os_error().and_then(error_name) else { return format!("{error}, {syscall} '{path}'") };
    // Bun names no path for a read of a folder.
    if code == "EISDIR" && syscall == "read" {
        return format!("{code}: {text}, read");
    }
    format!("{code}: {text}, {syscall} '{path}'")
}

/// `readFileSync(path)`.
pub fn read(path: &str) -> Result<Vec<u8>, String> {
    let mut file = std::fs::File::open(path).map_err(|e| {
        // Unix opens a folder and refuses to read it; Windows refuses at once, for want of permission.
        if WINDOWS && Path::new(path).is_dir() { "EISDIR: illegal operation on a directory, read".into() } else { fs_error(&e, "open", path) }
    })?;
    let mut bytes = Vec::new();
    std::io::Read::read_to_end(&mut file, &mut bytes).map_err(|e| fs_error(&e, "read", path))?;
    Ok(bytes)
}

/// A scratch file for a program to read, in a folder of its own; a file that is kept goes through filewrite.rs.
pub fn write_scratch(path: &str, data: &[u8]) -> Result<(), String> {
    std::fs::write(path, data).map_err(|e| fs_error(&e, "open", path))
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

    /// Windows' paths, checked on every system.
    #[test]
    fn windows_paths_keep_their_drive_or_share() {
        let resolve = |cwd: &str, path: &str| resolve_on(true, cwd, path);
        assert_eq!(resolve("C:\\Users\\Ada", "notes\\a.md"), "C:/Users/Ada/notes/a.md");
        assert_eq!(resolve("C:/Users/Ada", "d:\\x\\..\\b.md"), "D:/b.md");
        assert_eq!(resolve("C:/Users/Ada", "\\b.md"), "C:/b.md");
        assert_eq!(resolve("C:/", ".."), "C:/");
        assert_eq!(resolve("C:/x", "/C:/Notes/a.md"), "C:/Notes/a.md");
        assert_eq!(resolve("C:/x", r"\\nas\notes\team\..\a.md"), "//nas/notes/a.md");
        assert_eq!(resolve("C:/x", r"\\?\C:\y"), "C:/y");
        assert_eq!(slashed_on(true, r"\\?\UNC\nas\notes\a.md"), "//nas/notes/a.md");
        assert_eq!(normalize_on(true, "C:/a/../../b/"), "C:/b/");
        assert_eq!(dirname_on(true, "C:/a/b.md"), "C:/a");
        assert_eq!(dirname_on(true, "C:/a"), "C:/");
        assert_eq!(dirname_on(true, "C:/"), "C:/");
        assert_eq!(dirname_on(true, "//nas/notes/a"), "//nas/notes/");
        assert_eq!(dirname_on(true, "a/b"), "a");
        assert!(is_absolute_on(true, "c:\\x") && is_absolute_on(true, r"\\nas\notes"));
        assert!(!is_absolute_on(true, "\\x") && !is_absolute_on(true, "x"));
        // Elsewhere those are plain names.
        assert_eq!(resolve_on(false, "/h", "C:/a\\b"), "/h/C:/a\\b");
        assert!(!is_absolute_on(false, "C:/x"));
    }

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
