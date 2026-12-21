//! The parity cases, replayed: each `fixtures/rpc/*.json.gz` is a session
//! recorded from the parity tests that held every Rust handler to the
//! former TypeScript back end it replaced (the last run before that back
//! end was deleted; see test/helpers/rpcrecord.ts in the git history). Here the same
//! calls go through `Backend::dispatch` with the RecordingHost on a fresh
//! home, and each answer, each list of host calls and the files each
//! request wrote or removed must be the recorded ones.
//!
//! A session's files are kept with their permissions and times; paths are
//! written `<HOME>`, `<CWD>` (a scratch working folder) and `<REPO>` (the
//! checkout), and the OS user's name `<USER>`.
//!
//! When a handler's answer changes on purpose, rerun with
//! `NOTER_RPC_BLESS=1 cargo test --test rpc_replay` to write the new
//! answers into the fixtures (and review the diff of what changed).

use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use noter_native::rpc::{Backend, Config, RecordingHost};
use regex::Regex;
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Once};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const USER: &str = "noter-replay";

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/rpc")
}

fn repo() -> String {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_string_lossy().into_owned()
}

/// Dates in UTC, as the sessions were recorded (before the first date is read).
fn utc() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| std::env::set_var("TZ", "UTC"));
}

struct Roots {
    pairs: Vec<(String, String)>,
}

impl Roots {
    /// A recorded string made into this run's.
    fn put(&self, text: &str) -> String {
        let mut out = text.to_string();
        for (token, path) in &self.pairs {
            out = out.replace(token, path);
        }
        out
    }
    /// This run's string made into the recorded form.
    fn hide(&self, text: &str) -> String {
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
    fn put_value(&self, value: &Value) -> Value {
        self.map(value, &|s| self.put(s))
    }
    fn hide_value(&self, value: &Value) -> Value {
        self.map(value, &|s| self.hide(s))
    }
    fn root(&self, token: &str) -> &str {
        &self.pairs.iter().find(|(t, _)| t == token).expect("a known root").1
    }
}

/* ---- files ---- */

#[derive(Debug, Clone, PartialEq)]
enum Kind {
    File(Vec<u8>),
    Dir,
    Link(String),
}

#[derive(Debug, Clone)]
struct Entry {
    kind: Kind,
    mode: u32,
}

fn scan(root: &Path) -> BTreeMap<String, Entry> {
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

fn b64_decode(text: &str) -> Vec<u8> {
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

fn b64_encode(bytes: &[u8]) -> String {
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
fn apply(root: &Path, set: &[Value], del: &[Value], roots: &Roots) {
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
fn changes(before: &BTreeMap<String, Entry>, after: &BTreeMap<String, Entry>, roots: &Roots) -> Value {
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
fn recorded_changes(value: &Value) -> Value {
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

/// Where two change lists differ, briefly.
fn files_diff(want: Option<&Value>, got: &Value) -> String {
    let empty = serde_json::json!({ "set": {}, "del": [] });
    let want = want.unwrap_or(&empty);
    let mut out = Vec::new();
    if want["del"] != got["del"] {
        out.push(format!("removed {} ≠ {}", want["del"], got["del"]));
    }
    let (a, b) = (want["set"].as_object().unwrap(), got["set"].as_object().unwrap());
    for key in a.keys().chain(b.keys().filter(|k| !a.contains_key(*k))) {
        match (a.get(key), b.get(key)) {
            (Some(x), Some(y)) if x == y => {}
            (Some(x), Some(y)) => {
                let (x, y) = (x.to_string(), y.to_string());
                let at = x.bytes().zip(y.bytes()).position(|(p, q)| p != q).unwrap_or(x.len().min(y.len()));
                let from = x.floor_char_boundary(at.saturating_sub(80));
                out.push(format!("{key} differs: …{} ≠ …{}", &x[from..x.ceil_char_boundary((at + 80).min(x.len()))], &y[y.floor_char_boundary(from.min(y.len()))..y.ceil_char_boundary((at + 80).min(y.len()))]));
            }
            (Some(_), None) => out.push(format!("{key} not written")),
            (None, _) => out.push(format!("{key} written, not recorded")),
        }
    }
    out.join("; ")
}

/* ---- answers ---- */

fn strip(value: &Value, keys: &[String]) -> Value {
    match value {
        Value::Array(items) => Value::Array(items.iter().map(|v| strip(v, keys)).collect()),
        Value::Object(map) => Value::Object(map.iter().filter(|(k, _)| !keys.contains(k)).map(|(k, v)| (k.clone(), strip(v, keys))).collect()),
        other => other.clone(),
    }
}

/// Generated ids (a lower-case letter, then 11 or more letters and digits, some digit) as `#id`.
///
/// Not numbered by first appearance as the parity tests did: whether a Markdown note's page keeps
/// the id it was first read with or is read afresh depends on when the index caught up.
fn canon_ids(value: &Value) -> Value {
    let id = Regex::new(r"\b[a-z][a-z0-9]{11,}\b").unwrap();
    fn visit(value: &Value, id: &Regex) -> Value {
        match value {
            Value::String(s) => Value::String(id.replace_all(s, |caps: &regex::Captures| if caps[0].bytes().any(|b| b.is_ascii_digit()) { "#id".to_string() } else { caps[0].to_string() }).into_owned()),
            Value::Array(items) => Value::Array(items.iter().map(|v| visit(v, id)).collect()),
            Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), visit(v, id))).collect()),
            other => other.clone(),
        }
    }
    visit(value, &id)
}

/// Whole numbers as integers (the recording went through JavaScript, where 10.0 is 10).
fn whole(value: &Value) -> Value {
    match value {
        Value::Number(n) => match n.as_f64() {
            Some(f) if n.is_f64() && f.fract() == 0.0 && f.abs() < 9.0e15 => Value::from(f as i64),
            _ => value.clone(),
        },
        Value::Array(items) => Value::Array(items.iter().map(whole).collect()),
        Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), whole(v))).collect()),
        other => other.clone(),
    }
}

fn normalize(value: &Value, options: &Value) -> Value {
    let value = &whole(value);
    // Sent with `both`: the test compared what it cared about, with the fresh ids and stamps aside.
    if options.get("loose").and_then(Value::as_bool).unwrap_or(false) {
        let mut keys: Vec<String> = vec!["stamp".into()];
        keys.extend(options.get("ignore").and_then(Value::as_array).map(|a| a.iter().filter_map(|k| k.as_str().map(String::from)).collect::<Vec<_>>()).unwrap_or_default());
        return canon_ids(&strip(value, &keys));
    }
    let mut keys: Vec<String> = options.get("ignore").and_then(Value::as_array).map(|a| a.iter().filter_map(|k| k.as_str().map(String::from)).collect()).unwrap_or_default();
    if options.get("ignoreMtime").and_then(Value::as_bool).unwrap_or(false) {
        keys.push("mtime".into());
    }
    let stripped = strip(value, &keys);
    if options.get("canonIds").and_then(Value::as_bool).unwrap_or(false) {
        canon_ids(&stripped)
    } else {
        stripped
    }
}

/// The strings that differ between a recorded answer and this run's, at the same place.
fn collect(want: &Value, got: &Value, out: &mut BTreeMap<String, String>) {
    match (want, got) {
        (Value::String(a), Value::String(b)) if a != b => {
            out.insert(a.clone(), b.clone());
        }
        (Value::Array(a), Value::Array(b)) => a.iter().zip(b).for_each(|(a, b)| collect(a, b, out)),
        (Value::Object(a), Value::Object(b)) => a.iter().for_each(|(k, v)| {
            if let Some(other) = b.get(k) {
                collect(v, other, out)
            }
        }),
        _ => {}
    }
}

fn carry(value: &Value, carried: &BTreeMap<String, String>) -> Value {
    match value {
        Value::String(s) => Value::String(carried.get(s).cloned().unwrap_or_else(|| s.clone())),
        Value::Array(items) => Value::Array(items.iter().map(|v| carry(v, carried)).collect()),
        Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), carry(v, carried))).collect()),
        other => other.clone(),
    }
}

fn which(program: &str) -> bool {
    std::env::var_os("PATH").map(|paths| std::env::split_paths(&paths).any(|dir| dir.join(program).is_file())).unwrap_or(false)
}

/* ---- the replay ---- */

struct Scratch(Vec<PathBuf>);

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

/// Replays one session; returns the requests it dispatched.
fn replay(file: &str) -> Vec<String> {
    utc();
    let path = fixtures().join(file);
    let mut text = String::new();
    GzDecoder::new(std::fs::File::open(&path).unwrap_or_else(|e| panic!("{file}: {e}"))).read_to_string(&mut text).unwrap();
    let mut session: Value = serde_json::from_str(&text).unwrap();
    let name = session["name"].as_str().unwrap().to_string();

    let missing: Vec<&str> = session["tools"].as_object().unwrap().iter().filter(|(program, had)| had.as_bool() == Some(true) && !which(program)).map(|(program, _)| program.as_str()).collect();
    if !missing.is_empty() {
        eprintln!("rpc replay: {name} skipped: recorded with {missing:?}, not on this PATH");
        return session["ops"].as_array().unwrap().iter().filter(|op| op["op"] == "dispatch").map(|op| op["method"].as_str().unwrap().to_string()).collect();
    }

    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
    // On tmpfs, where the sessions were recorded: a folder lists its entries newest first.
    let shm = Path::new("/dev/shm");
    let tmp = if shm.is_dir() { shm.to_path_buf() } else { std::env::temp_dir() };
    let base = tmp.join(format!("noter-replay-{}-{}-{stamp}", name.replace('.', "-"), std::process::id()));
    let home = base.join("home");
    let cwd_dir = base.join("app");
    std::fs::create_dir_all(&home).unwrap();
    let _scratch = Scratch(vec![base.clone()]);
    let config = session["config"].clone();
    let uses_cwd = config["cwd"] == "<CWD>";
    if uses_cwd {
        std::fs::create_dir_all(&cwd_dir).unwrap();
    }
    let mut pairs = vec![("<HOME>".to_string(), home.to_string_lossy().into_owned())];
    if uses_cwd {
        pairs.push(("<CWD>".into(), cwd_dir.to_string_lossy().into_owned()));
    }
    pairs.push(("<REPO>".into(), repo()));
    pairs.push(("<USER>".into(), USER.into()));
    let roots = Roots { pairs };

    // The files the session starts with come before the back end reads its preferences.
    let ops = session["ops"].as_array().unwrap().clone();
    let mut start = 0;
    while start < ops.len() && ops[start]["op"] == "files" {
        let op = &ops[start];
        apply(Path::new(roots.root(op["root"].as_str().unwrap())), op["set"].as_array().unwrap(), op["del"].as_array().unwrap(), &roots);
        start += 1;
    }

    let config_value = roots.put_value(&config);
    let host = Arc::new(RecordingHost::new(config_value["scheme"].as_str().unwrap_or("light"), config_value["nativeFrame"].as_bool().unwrap_or(true)));
    let backend_config = Config {
        home: home.to_string_lossy().into_owned(),
        argv: config_value["argv"].as_array().unwrap().iter().filter_map(|a| a.as_str().map(String::from)).collect(),
        cwd: config_value["cwd"].as_str().unwrap().to_string(),
        user_name: USER.into(),
    };
    let mut backend = Backend::new(backend_config, Box::new(host.clone()));
    backend.env = config_value["env"].as_object().map(|env| env.iter().map(|(k, v)| (k.clone(), v.as_str().unwrap_or_default().to_string())).collect()).unwrap_or_default();

    let bless = std::env::var_os("NOTER_RPC_BLESS").is_some();
    let mut failures: Vec<String> = Vec::new();
    let mut carried: BTreeMap<String, String> = BTreeMap::new();
    let mut methods = Vec::new();
    let tracked: Vec<(String, PathBuf)> = roots.pairs.iter().filter(|(t, _)| t == "<HOME>" || t == "<CWD>").map(|(t, p)| (t.clone(), PathBuf::from(p))).collect();

    for index in start..ops.len() {
        let op = ops[index].clone();
        let waited = op.get("waited").and_then(Value::as_u64).unwrap_or(0);
        match op["op"].as_str().unwrap() {
            "files" => apply(Path::new(roots.root(op["root"].as_str().unwrap())), op["set"].as_array().unwrap(), op["del"].as_array().unwrap(), &roots),
            "queueOpen" => {
                let paths = roots.put_value(&op["paths"]);
                host.open.lock().unwrap().push_back(paths.as_array().unwrap().iter().map(|p| p.as_str().unwrap().to_string()).collect());
            }
            "queueMessage" => host.message.lock().unwrap().push_back(op["button"].as_u64().unwrap() as usize),
            "setClipboard" => *host.clipboard.lock().unwrap() = op["text"].as_str().map(String::from),
            "quit" => backend.shell.quit(),
            "takeHostCalls" => {
                let clear = op["clear"].as_bool().unwrap_or(false);
                // A watcher's batch is told after a quiet moment: wait as the recording did.
                if !clear && waited > 100 {
                    std::thread::sleep(Duration::from_millis(waited.min(3000)));
                }
                let calls = whole(&roots.hide_value(&serde_json::to_value(host.take_calls()).unwrap()));
                if !clear && calls != whole(&op["calls"]) {
                    if bless {
                        session["ops"][index]["calls"] = calls;
                    } else {
                        failures.push(format!("#{index} host calls\n  want {}\n  got  {}", op["calls"], calls));
                    }
                }
            }
            "dispatch" => {
                let method = op["method"].as_str().unwrap();
                methods.push(method.to_string());
                // A value an earlier answer gave (a listing's stamp) sent back as this run's.
                let params = roots.put_value(&carry(&op["params"], &carried));
                let before: Vec<_> = tracked.iter().map(|(_, p)| scan(p)).collect();
                let raw = backend.dispatch_envelope(method, &params.to_string());
                let result = roots.hide_value(&serde_json::from_str::<Value>(&raw).unwrap());
                let options = &op["options"];
                // An answer that repeats a carried value (the stamp it was asked with) has this run's.
                let recorded = carry(&op["result"], &carried);
                collect(&recorded, &result, &mut carried);
                if normalize(&result, options) != normalize(&recorded, options) {
                    if bless {
                        session["ops"][index]["result"] = result.clone();
                    } else {
                        let want = normalize(&recorded, options).to_string();
                        if let Some(dir) = std::env::var_os("NOTER_RPC_DUMP") {
                            let _ = std::fs::write(Path::new(&dir).join(format!("{name}-{index}.want.json")), serde_json::to_string_pretty(&normalize(&recorded, options)).unwrap());
                            let _ = std::fs::write(Path::new(&dir).join(format!("{name}-{index}.got.json")), serde_json::to_string_pretty(&normalize(&result, options)).unwrap());
                        }
                        let got = normalize(&result, options).to_string();
                        let at = want.bytes().zip(got.bytes()).position(|(a, b)| a != b).unwrap_or(want.len().min(got.len()));
                        let from = at.saturating_sub(120);
                        failures.push(format!("#{index} {method} {}\n  want …{}\n  got  …{}", op["params"], want.get(from..(at + 200).min(want.len())).unwrap_or(""), got.get(from..(at + 200).min(got.len())).unwrap_or("")));
                    }
                }
                let mut files = Map::new();
                for (i, (token, root)) in tracked.iter().enumerate() {
                    let change = changes(&before[i], &scan(root), &roots);
                    let empty = change["set"].as_object().unwrap().is_empty() && change["del"].as_array().unwrap().is_empty();
                    let want = op["files"].get(token).map(recorded_changes);
                    let matches = match &want {
                        Some(want) => *want == change,
                        None => empty,
                    };
                    if !matches {
                        if bless {
                            if !empty {
                                files.insert(token.clone(), change);
                            }
                        } else {
                            failures.push(format!("#{index} {method}: the files {token}: {}", files_diff(want.as_ref(), &change)));
                        }
                    } else if let Some(recorded) = op["files"].get(token) {
                        files.insert(token.clone(), recorded.clone());
                    }
                }
                if bless {
                    session["ops"][index]["files"] = Value::Object(files);
                }
            }
            other => panic!("{file}: unknown op {other}"),
        }
    }
    backend.shell.quit();

    if bless {
        let mut out = GzEncoder::new(std::fs::File::create(&path).unwrap(), flate2::Compression::best());
        out.write_all(serde_json::to_string(&session).unwrap().as_bytes()).unwrap();
        out.finish().unwrap();
    } else if !failures.is_empty() {
        panic!("{name}: {} of the recorded calls differ\n{}", failures.len(), failures.iter().take(12).cloned().collect::<Vec<_>>().join("\n"));
    }
    methods
}

#[test]
fn settings_files_the_vault_and_the_recent_list() {
    replay("rpcparity.json.gz");
}

#[test]
fn drafts_sessions_templates_plugins_and_vault_operations() {
    replay("rpcparity.wp2.json.gz");
}

#[test]
fn opening_importing_and_exporting_other_formats() {
    replay("rpcparity.wp3.json.gz");
}

#[test]
fn the_workspace_index_search_and_replace() {
    replay("rpcparity.wp4.json.gz");
}

#[test]
fn the_shell_window_clipboard_and_watchers() {
    replay("rpcparity.wp5.json.gz");
}

/// Every request the back end answers is in a recorded session.
#[test]
fn every_request_is_replayed() {
    let mut seen = std::collections::BTreeSet::new();
    for entry in std::fs::read_dir(fixtures()).unwrap().flatten() {
        let mut text = String::new();
        GzDecoder::new(std::fs::File::open(entry.path()).unwrap()).read_to_string(&mut text).unwrap();
        let session: Value = serde_json::from_str(&text).unwrap();
        for op in session["ops"].as_array().unwrap() {
            if op["op"] == "dispatch" {
                seen.insert(op["method"].as_str().unwrap().to_string());
            }
        }
    }
    let missing: Vec<&str> = noter_native::rpc::ported().into_iter().filter(|name| !seen.contains(*name)).collect();
    assert!(missing.is_empty(), "requests no recorded session sends: {missing:?}");
}
