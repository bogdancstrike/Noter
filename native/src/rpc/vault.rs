//! The Files explorer's tree: the `listVault` handler (`listVault` and
//! `stampedListing`).
//!
//! Folders first, then every file, each sorted as `NAME_ORDER` sorts them;
//! hidden names and Noter's own bookkeeping are left out; a link back up
//! the tree is listed once, as an empty folder after that.
//!
//! The stamp names the listing as the TypeScript one does (`<count>.<hash
//! in base 36>`), with a hash of its own: the view only hands it back.

use super::collate::name_order;
use super::jsfs::{exists, join, mtime_ms, resolve};
use super::{opt_str, Backend, RpcResult};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::hash::Hasher;

#[derive(Serialize)]
pub struct Node {
    pub name: String,
    pub path: String,
    pub kind: &'static str,
    pub mtime: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<Node>>,
}

fn skipped(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules" || name == "__pycache__"
}

/// Noter's own files in `~/Noter`, its default vault: not the person's, so not listed.
fn bookkeeping(own: &str, dir: &str, name: &str) -> bool {
    if dir == own {
        return ["open.queue", "preferences.json", "session.json", "window.json"].contains(&name);
    }
    name.starts_with("draft") && name.ends_with(".json") && dir == join(own, "drafts")
}

/// Whether the explorer lists a file or folder of this name in `dir`; `own` is `~/Noter`.
pub fn lists(own: &str, dir: &str, name: &str) -> bool {
    !skipped(name) && !bookkeeping(own, dir, name)
}

/// What a file is to the explorer: one Noter reads as a note, or any other `file`.
pub fn kind_of_file(name: &str) -> &'static str {
    let lower = name.to_lowercase();
    if lower.ends_with(".noter.html") || lower.ends_with(".noter.json") {
        "note"
    } else if lower.ends_with(".md") || lower.ends_with(".markdown") {
        "markdown"
    } else if lower.ends_with(".canvas") {
        "canvas"
    } else {
        "file"
    }
}

/// Whether a folder is seen for the first time, by its real path.
fn first_visit(seen: &mut HashSet<std::path::PathBuf>, dir: &str) -> bool {
    match std::fs::canonicalize(dir) {
        Ok(real) => seen.insert(real),
        Err(_) => false,
    }
}

fn walk(seen: &mut HashSet<std::path::PathBuf>, own: &str, dir: &str) -> Vec<Node> {
    if !first_visit(seen, dir) {
        return vec![];
    }
    let Ok(items) = std::fs::read_dir(dir) else { return vec![] };
    let mut kinds: Vec<(String, &'static str)> = Vec::new();
    for item in items.flatten() {
        let name = item.file_name().to_string_lossy().into_owned();
        if !lists(own, dir, &name) {
            continue;
        }
        let Ok(kind) = item.file_type() else { continue };
        let kind = if kind.is_dir() {
            Some("folder")
        } else if kind.is_file() {
            Some(kind_of_file(&name))
        } else if kind.is_symlink() {
            Some("link")
        } else {
            None
        };
        if let Some(kind) = kind {
            kinds.push((name, kind));
        }
    }
    kinds.sort_by(|a, b| name_order(&a.0, &b.0));
    let mut folders = Vec::new();
    let mut files = Vec::new();
    for (name, kind) in kinds {
        let path = join(dir, &name);
        let Ok(meta) = std::fs::metadata(&path) else { continue };
        let mtime = mtime_ms(&meta);
        if kind == "folder" || kind == "link" {
            if meta.is_dir() {
                let children = walk(seen, own, &path);
                folders.push(Node { name, path, kind: "folder", mtime, children: Some(children) });
            } else if meta.is_file() {
                let kind = kind_of_file(&name);
                files.push(Node { name, path, kind, mtime, children: None });
            }
            continue;
        }
        files.push(Node { name, path, kind, mtime, children: None });
    }
    folders.extend(files);
    folders
}

/// `listVault(root)`; `own` is Noter's folder (`~/Noter`).
pub fn list(cwd: &str, own: &str, root: &str) -> (String, bool, Vec<Node>) {
    let full = resolve(cwd, root);
    if !exists(&full) {
        return (full, false, vec![]);
    }
    let tree = walk(&mut HashSet::new(), own, &full);
    (full, true, tree)
}

fn base36(mut n: u64) -> String {
    let digits = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut out = Vec::new();
    loop {
        out.push(digits[(n % 36) as usize]);
        n /= 36;
        if n == 0 {
            break;
        }
    }
    out.reverse();
    String::from_utf8(out).unwrap()
}

/// What the listing holds, in a few characters.
pub fn stamp(root: &str, tree: &[Node]) -> String {
    let mut hasher = rustc_hash::FxHasher::default();
    hasher.write(root.as_bytes());
    hasher.write_u8(0);
    hasher.write(serde_json::to_string(tree).expect("nodes serialise").as_bytes());
    format!("{}.{}", tree.len(), base36(hasher.finish()))
}

pub fn list_vault(b: &Backend, params: &Value) -> RpcResult {
    let root = match opt_str(params, "path").filter(|p| !p.is_empty()) {
        Some(path) => path.to_string(),
        None => b.prefs.lock().unwrap().settings.vault_folder.clone(),
    };
    let (root, exists, tree) = list(&b.config.cwd, &b.root_dir(), &root);
    let stamp = stamp(&root, &tree);
    if opt_str(params, "stamp").is_some_and(|known| !known.is_empty() && known == stamp) {
        return Ok(json!({ "root": root, "exists": exists, "tree": [], "truncated": false, "stamp": stamp, "unchanged": true }));
    }
    Ok(json!({ "root": root, "exists": exists, "tree": tree, "truncated": false, "stamp": stamp }))
}
