//! The files a replayed request starts from and what it did to them: a folder
//! read whole before and after, written with its permissions and times, and
//! the two compared. Paths are written `<HOME>`, `<CWD>` (a scratch working
//! folder), `<REPO>` (the checkout), and the OS user's name `<USER>`.

use noter_native::rpc::{Backend, Config, RecordingHost};
use regex::Regex;
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub struct Roots {
    pub pairs: Vec<(String, String)>,
}

impl Roots {
    /// A recorded string made into this run's.
    pub fn put(&self, text: &str) -> String {
        let mut out = text.to_string();
        for (token, path) in &self.pairs {
            out = out.replace(token, path);
        }
        out
    }
    /// This run's string made into the recorded form.
    pub fn hide(&self, text: &str) -> String {
        let mut out = text.to_string();
        for (token, path) in &self.pairs {
            out = out.replace(path, token);
        }
        out
    }
    fn map(&self, value: &Value, f: &dyn Fn(&str) -> String) -> Value {
        match value {
            Value::String(s) => Value::String(f(s)),
            Value::Array(items) => Value::Array(items.iter().map(|v| self.map(v, f)).collect()),
            Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (f(k), self.map(v, f))).collect()),
            other => other.clone(),
        }
    }
    pub fn put_value(&self, value: &Value) -> Value {
        self.map(value, &|s| self.put(s))
    }
    pub fn hide_value(&self, value: &Value) -> Value {
        self.map(value, &|s| self.hide(s))
    }
    pub fn root(&self, token: &str) -> &str {
        &self.pairs.iter().find(|(t, _)| t == token).expect("a known root").1
    }
}

/* ---- files ---- */

#[derive(Debug, Clone, PartialEq)]
pub enum Kind {
    File(Vec<u8>),
    Dir,
    Link(String),
}

#[derive(Debug, Clone)]
pub struct Entry {
    pub kind: Kind,
    pub mode: u32,
}

pub fn scan(root: &Path) -> BTreeMap<String, Entry> {
    let mut out = BTreeMap::new();
    fn visit(root: &Path, dir: &Path, out: &mut BTreeMap<String, Entry>) {
        let Ok(read) = std::fs::read_dir(dir) else { return };
        for item in read.flatten() {
            let full = item.path();
            let rel = full.strip_prefix(root).unwrap().to_string_lossy().into_owned();
            if rel == ".cache" {
                continue;
            }
            let Ok(meta) = std::fs::symlink_metadata(&full) else { continue };
            let mode = meta.permissions().mode() & 0o7777;
            if meta.file_type().is_symlink() {
                let target = std::fs::read_link(&full).unwrap().to_string_lossy().into_owned();
                out.insert(rel, Entry { kind: Kind::Link(target), mode: 0 });
            } else if meta.is_dir() {
                out.insert(rel, Entry { kind: Kind::Dir, mode });
                visit(root, &full, out);
            } else {
                let bytes = std::fs::read(&full).unwrap_or_default();
                out.insert(rel, Entry { kind: Kind::File(bytes), mode });
            }
        }
    }
    visit(root, root, &mut out);
    out
}

pub fn b64_decode(text: &str) -> Vec<u8> {
    let value = |c: u8| -> u32 {
        match c {
            b'A'..=b'Z' => (c - b'A') as u32,
            b'a'..=b'z' => (c - b'a' + 26) as u32,
            b'0'..=b'9' => (c - b'0' + 52) as u32,
            b'+' => 62,
            b'/' => 63,
            _ => 0,
        }
    };
    let clean: Vec<u8> = text.bytes().filter(|c| !c.is_ascii_whitespace()).collect();
    let mut out = Vec::with_capacity(clean.len() / 4 * 3);
    for chunk in clean.chunks(4) {
        let pad = chunk.iter().filter(|&&c| c == b'=').count();
        let n = chunk.iter().fold(0u32, |acc, &c| (acc << 6) | value(c)) << (6 * (4 - chunk.len() as u32));
        let bytes = [(n >> 16) as u8, (n >> 8) as u8, n as u8];
        out.extend_from_slice(&bytes[..3 - pad.min(2)]);
    }
    out
}

pub fn b64_encode(bytes: &[u8]) -> String {
    const ABC: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::new();
    for chunk in bytes.chunks(3) {
        let n = chunk.iter().enumerate().fold(0u32, |acc, (i, &b)| acc | (b as u32) << (16 - 8 * i));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(ABC[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// A recorded entry as this run's (paths and the user put in).
fn entry_of(value: &Value, roots: &Roots) -> Entry {
    let mode = value.get("m").and_then(Value::as_u64).unwrap_or(0o644) as u32;
    let kind = if let Some(text) = value.get("f").and_then(Value::as_str) {
        Kind::File(roots.put(text).into_bytes())
    } else if let Some(b) = value.get("b").and_then(Value::as_str) {
        Kind::File(b64_decode(b))
    } else if value.get("d").is_some() {
        Kind::Dir
    } else {
        Kind::Link(roots.put(value.get("l").and_then(Value::as_str).unwrap_or_default()))
    };
    Entry { kind, mode }
}

/// A file's moment of writing masked: a saved note's minute, a draft's or session's `savedAt`.
fn mask_times(text: &str) -> String {
    let iso = Regex::new(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z").unwrap();
    let stamp = Regex::new(r"\d{4}-\d\d-\d\d \d\d:\d\d").unwrap();
    stamp.replace_all(&iso.replace_all(text, "<time>"), "<saved>").into_owned()
}

/// This run's entry in the recorded form, for comparing (the saved-at minute masked).
fn shown(entry: &Entry, roots: &Roots) -> Value {
    match &entry.kind {
        Kind::File(bytes) => match std::str::from_utf8(bytes) {
            Ok(text) => serde_json::json!({ "f": mask_times(&roots.hide(text)), "m": entry.mode }),
            Err(_) => serde_json::json!({ "b": b64_encode(bytes), "m": entry.mode }),
        },
        Kind::Dir => serde_json::json!({ "d": 1, "m": entry.mode }),
        Kind::Link(target) => serde_json::json!({ "l": roots.hide(target) }),
    }
}

fn set_time(path: &Path, nanos: &str) {
    let Ok(n) = nanos.parse::<u128>() else { return };
    let at = UNIX_EPOCH + Duration::new((n / 1_000_000_000) as u64, (n % 1_000_000_000) as u32);
    let times = std::fs::FileTimes::new().set_modified(at).set_accessed(at);
    if let Ok(file) = std::fs::File::open(path) {
        let _ = file.set_times(times);
    }
}

/// Writes what a `files` op sets and removes what it removes: content, then times, then permissions.
///
/// Listings follow the folder's own order, which on tmpfs is newest first: each folder's new
/// entries are made in the reverse of the order they were recorded in (the replay runs on tmpfs).
pub fn apply(root: &Path, set: &[Value], del: &[Value], roots: &Roots) {
    for rel in del.iter().filter_map(Value::as_str) {
        let path = root.join(rel);
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755));
        if std::fs::symlink_metadata(&path).map(|m| m.is_dir()).unwrap_or(false) {
            let _ = std::fs::remove_dir_all(&path);
        } else {
            let _ = std::fs::remove_file(&path);
        }
    }
    let pairs: Vec<(String, Value)> = set.iter().map(|pair| (pair[0].as_str().unwrap().to_string(), pair[1].clone())).collect();
    let parent_of = |rel: &str| rel.rfind('/').map(|at| rel[..at].to_string()).unwrap_or_default();
    let in_set: std::collections::HashSet<&str> = pairs.iter().map(|(rel, _)| rel.as_str()).collect();
    fn make(root: &Path, parent: &str, pairs: &[(String, Value)], parent_of: &dyn Fn(&str) -> String, roots: &Roots) {
        let children: Vec<&(String, Value)> = pairs.iter().filter(|(rel, _)| parent_of(rel) == parent).collect();
        for (rel, value) in children.iter().rev() {
            let path = root.join(rel);
            match entry_of(value, roots).kind {
                Kind::Dir => {
                    if std::fs::symlink_metadata(&path).map(|m| !m.is_dir()).unwrap_or(false) {
                        std::fs::remove_file(&path).unwrap();
                    }
                    let _ = std::fs::create_dir(&path);
                    let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755));
                }
                Kind::File(bytes) => {
                    if std::fs::symlink_metadata(&path).map(|m| m.is_dir()).unwrap_or(false) {
                        std::fs::remove_dir_all(&path).unwrap();
                    }
                    let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644));
                    if std::fs::symlink_metadata(&path).map(|m| m.file_type().is_symlink()).unwrap_or(false) {
                        std::fs::remove_file(&path).unwrap();
                    }
                    std::fs::write(&path, bytes).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
                }
                Kind::Link(target) => {
                    if std::fs::symlink_metadata(&path).map(|m| m.is_dir()).unwrap_or(false) {
                        std::fs::remove_dir_all(&path).unwrap();
                    }
                    let _ = std::fs::remove_file(&path);
                    symlink(target, &path).unwrap();
                }
            }
        }
        for (rel, value) in children {
            if value.get("d").is_some() {
                make(root, rel, pairs, parent_of, roots);
            }
        }
    }
    let mut starts: Vec<String> = pairs.iter().map(|(rel, _)| parent_of(rel)).filter(|parent| !in_set.contains(parent.as_str())).collect();
    starts.dedup();
    let mut done = std::collections::HashSet::new();
    for parent in starts {
        if done.insert(parent.clone()) {
            std::fs::create_dir_all(root.join(&parent)).unwrap();
            make(root, &parent, &pairs, &parent_of, roots);
        }
    }
    // Times while the files can still be opened, then the permissions, then the folders' times again
    // (writing into a folder moved its time); deepest first.
    for (rel, value) in pairs.iter().rev() {
        if value.get("l").is_none() {
            if let Some(t) = value.get("t").and_then(Value::as_str) {
                set_time(&root.join(rel), t);
            }
        }
    }
    for (rel, value) in pairs.iter().rev() {
        if value.get("l").is_none() {
            let mode = value.get("m").and_then(Value::as_u64).unwrap_or(0o644) as u32;
            let _ = std::fs::set_permissions(root.join(rel), std::fs::Permissions::from_mode(mode));
        }
    }
    for (rel, value) in pairs.iter().rev() {
        if value.get("d").is_some() {
            if let Some(t) = value.get("t").and_then(Value::as_str) {
                set_time(&root.join(rel), t);
            }
        }
    }
}

/// What a request changed: entries set (in the recorded form, no times) and paths removed.
pub fn changes(before: &BTreeMap<String, Entry>, after: &BTreeMap<String, Entry>, roots: &Roots) -> Value {
    let mut set = Map::new();
    for (rel, entry) in after {
        let same = before.get(rel).map(|old| old.kind == entry.kind && old.mode == entry.mode).unwrap_or(false);
        if !same {
            set.insert(rel.clone(), shown(entry, roots));
        }
    }
    let del: Vec<Value> = before.keys().filter(|rel| !after.contains_key(*rel)).map(|rel| Value::from(rel.clone())).collect();
    // (`before` is a sorted map: the removed paths in sorted order, as `recorded_changes` gives them.)
    serde_json::json!({ "set": set, "del": del })
}

/// A recorded change list in the compared form (the saved-at minute masked, no times).
pub fn recorded_changes(value: &Value) -> Value {
    let mut set = Map::new();
    if let Some(map) = value.get("set").and_then(Value::as_object) {
        for (rel, entry) in map {
            let shown = if let Some(text) = entry.get("f").and_then(Value::as_str) {
                serde_json::json!({ "f": mask_times(text), "m": entry["m"] })
            } else if entry.get("b").is_some() {
                serde_json::json!({ "b": entry["b"], "m": entry["m"] })
            } else if entry.get("d").is_some() {
                serde_json::json!({ "d": 1, "m": entry["m"] })
            } else {
                serde_json::json!({ "l": entry["l"] })
            };
            set.insert(rel.clone(), shown);
        }
    }
    let mut del: Vec<String> = value.get("del").and_then(Value::as_array).map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
    del.sort();
    serde_json::json!({ "set": set, "del": del })
}

/* ---- the scratch home ---- */

pub struct Scratch(pub Vec<PathBuf>);

impl Drop for Scratch {
    fn drop(&mut self) {
        for dir in &self.0 {
            // Folders a test made unreadable first.
            fn open_up(dir: &Path) {
                let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o755));
                if let Ok(read) = std::fs::read_dir(dir) {
                    for item in read.flatten() {
                        if item.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                            open_up(&item.path());
                        }
                    }
                }
            }
            open_up(dir);
            let _ = std::fs::remove_dir_all(dir);
        }
    }
}


const USER: &str = "noter-replay";

pub fn repo() -> String {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_string_lossy().into_owned()
}

/// A fresh home of its own for one case or session, and what `<HOME>` and the rest stand for in it.
pub struct Place {
    pub home: PathBuf,
    /// The scratch working folder, made when the configuration's `cwd` is `<CWD>`.
    pub cwd: Option<PathBuf>,
    pub roots: Roots,
    _scratch: Scratch,
}

impl Place {
    pub fn new(name: &str, own_cwd: bool) -> Place {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        // On tmpfs, where the sessions were recorded: a folder lists its entries newest first.
        let shm = Path::new("/dev/shm");
        let tmp = if shm.is_dir() { shm.to_path_buf() } else { std::env::temp_dir() };
        let base = tmp.join(format!("noter-replay-{}-{}-{stamp}", name.replace(['.', '/'], "-"), std::process::id()));
        let home = base.join("home");
        std::fs::create_dir_all(&home).unwrap();
        let cwd = own_cwd.then(|| base.join("app"));
        let mut pairs = vec![("<HOME>".to_string(), home.to_string_lossy().into_owned())];
        if let Some(cwd) = &cwd {
            std::fs::create_dir_all(cwd).unwrap();
            pairs.push(("<CWD>".into(), cwd.to_string_lossy().into_owned()));
        }
        pairs.push(("<REPO>".into(), repo()));
        pairs.push(("<USER>".into(), USER.into()));
        Place { home, cwd, roots: Roots { pairs }, _scratch: Scratch(vec![base]) }
    }

    /// The back end over this home, which must hold its starting files by now: it reads the preferences here.
    pub fn backend(&self, config: &Value) -> (Backend, Arc<RecordingHost>) {
        let config = self.roots.put_value(config);
        let host = Arc::new(RecordingHost::new(config["scheme"].as_str().unwrap_or("light"), config["nativeFrame"].as_bool().unwrap_or(true)));
        let mut backend = Backend::new(
            Config {
                home: self.home.to_string_lossy().into_owned(),
                argv: config["argv"].as_array().map(|list| list.iter().filter_map(|a| a.as_str().map(String::from)).collect()).unwrap_or_default(),
                cwd: config["cwd"].as_str().map(String::from).unwrap_or_else(repo),
                user_name: USER.into(),
            },
            Box::new(host.clone()),
        );
        backend.env = config["env"].as_object().map(|env| env.iter().map(|(k, v)| (k.clone(), v.as_str().unwrap_or_default().to_string())).collect()).unwrap_or_default();
        (backend, host)
    }
}
