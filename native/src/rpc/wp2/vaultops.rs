//! The explorer's file commands (`createInVault`,
//! `moveInVault`, `renameInVault`, `trashInVault`; vaultrpc.ts): only
//! inside the vault folder, never writing over anything, and Delete goes
//! to the desktop's Trash (`Host::move_to_trash`, `gio trash` in the app).
//!
//! A new note's page is the view's (`toHtml(emptyDoc(name))`), sent as
//! `html` (requests.ts `vaultCreate`).

use super::templates::collapse_spaces;
use super::{full, is_dir};
use crate::rpc::filewrite::{self, Written};
use crate::rpc::jsfs::{self, basename, dirname, exists, join};
use crate::rpc::{Backend, RpcResult};
use serde_json::{json, Value};

fn vault_root(b: &Backend) -> String {
    b.prefs.lock().unwrap().settings.vault_folder.clone()
}

/// `inside(root, path)`: whether `path` is `root` or inside it, as
/// `path.relative` decides it (a first name starting with `..` counts as outside).
pub fn inside(cwd: &str, root: &str, path: &str) -> bool {
    let root = jsfs::resolve(cwd, root);
    let path = jsfs::resolve(cwd, path);
    let rel: &str = if path == root {
        ""
    } else if root.ends_with('/') && path.starts_with(&root) {
        // The top of the disk, or of a drive.
        &path[root.len()..]
    } else if let Some(rest) = path.strip_prefix(&format!("{root}/")) {
        rest
    } else {
        return false;
    };
    let drive = rel.len() >= 2 && rel.as_bytes()[0].is_ascii_alphabetic() && rel.as_bytes()[1] == b':';
    !rel.starts_with("..") && !rel.starts_with('/') && !drive
}

/// shared/markdown.ts `safeFileName(value)`.
pub fn safe_file_name(value: &str) -> String {
    let replaced: String = value.chars().map(|c| if matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '#' | '^' | '[' | ']' | '\u{0}'..='\u{1f}') { '-' } else { c }).collect();
    let spaced = collapse_spaces(&replaced);
    let is_space = crate::js::is_js_space;
    let start = spaced.trim_start_matches(|c: char| c == '.' || c == '-' || is_space(c));
    let end = start.trim_end_matches(|c: char| c == '.' || is_space(c));
    crate::js::trim(end).to_string()
}

/// `text` with `suffix` taken off its end, ASCII case ignored.
fn strip_suffix_ci<'t>(text: &'t str, suffix: &str) -> &'t str {
    let n = suffix.len();
    if text.len() >= n && text.is_char_boundary(text.len() - n) && text[text.len() - n..].eq_ignore_ascii_case(suffix) {
        &text[..text.len() - n]
    } else {
        text
    }
}

fn create(b: &Backend, params: &Value) -> Result<(String, bool), String> {
    let folder = params.get("folder").and_then(Value::as_str).unwrap_or("");
    let kind = params.get("kind").and_then(Value::as_str).unwrap_or("");
    let name = params.get("name").and_then(Value::as_str).unwrap_or("");
    if !inside(&b.config.cwd, &vault_root(b), folder) {
        return Err("That folder is not inside the vault.".into());
    }
    let cleaned = safe_file_name(strip_suffix_ci(name, ".noter.html"));
    let clean = if !cleaned.is_empty() {
        cleaned
    } else if kind == "note" {
        "Untitled note".to_string()
    } else {
        "New folder".to_string()
    };
    let into = full(b, folder);
    filewrite::make_folder(&into)?;
    if kind == "folder" {
        let path = filewrite::make_new_folder(&into, &clean)?;
        return Ok((join(folder, &basename(&path)), false));
    }
    let html = params.get("html").and_then(Value::as_str).ok_or("The new note's page is missing (the view's transport writes it).")?;
    let path = filewrite::write_free(&into, &clean, ".noter.html", html.as_bytes())?;
    Ok((join(folder, &basename(&path)), true))
}

pub fn vault_create(b: &Backend, params: &Value) -> RpcResult {
    let kind = params.get("kind").and_then(Value::as_str).unwrap_or("");
    Ok(match create(b, params) {
        Ok((path, _)) => {
            let message = if kind == "note" { format!("Created {}", basename(&path)) } else { format!("Created the folder {}", basename(&path)) };
            json!({ "path": path, "message": message })
        }
        Err(message) => json!({ "path": null, "message": message }),
    })
}

/// Moves `path` into `folder`. A clash with something of the same name
/// there is refused, unless `keep_both`: then it lands as `Name 2`, `Name 3`…
fn move_in_vault(b: &Backend, path: &str, folder: &str, keep_both: bool) -> Result<String, String> {
    let cwd = &b.config.cwd;
    let root = vault_root(b);
    let from = full(b, path);
    let into = full(b, folder);
    if !inside(cwd, &root, &from) || !inside(cwd, &root, &into) {
        return Err("Only files inside the vault can be moved, and only within it.".into());
    }
    if from == full(b, &root) {
        return Err("The vault folder itself cannot be moved.".into());
    }
    if !exists(&from) {
        return Err(format!("{} is no longer there.", basename(&from)));
    }
    if !exists(&into) || !is_dir(&into) {
        return Err(format!("{} is not a folder.", basename(&into)));
    }
    if inside(cwd, &from, &into) {
        return Err("A folder cannot go inside itself.".into());
    }
    if dirname(&from) == into {
        return Ok(from);
    }
    let base = basename(&from);
    if keep_both {
        let ending = if is_dir(&from) { "" } else { numbered_ending(&base) };
        return filewrite::first_free(&into, &base[..base.len() - ending.len()], ending, |target| filewrite::rename_new(&from, target));
    }
    let target = join(&into, &base);
    match filewrite::rename_new(&from, &target)? {
        Written::Done => Ok(target),
        Written::Taken => Err(format!("{} already has something called {base}.", basename(&into))),
    }
}

pub fn vault_move(b: &Backend, params: &Value) -> RpcResult {
    let path = params.get("path").and_then(Value::as_str).unwrap_or("");
    let folder = params.get("folder").and_then(Value::as_str).unwrap_or("");
    let keep_both = params.get("keepBoth").and_then(Value::as_bool).unwrap_or(false);
    Ok(match move_in_vault(b, path, folder, keep_both) {
        Ok(moved) => json!({ "path": moved, "message": format!("Moved {} to {}", basename(&moved), basename(folder)) }),
        Err(message) => json!({ "path": null, "message": message }),
    })
}

/// The ending a file keeps through a rename (`/\.noter\.(html|json)$|\.(md|markdown|canvas)$/i`), as written.
fn kept_ending(name: &str) -> &str {
    let lower = name.to_ascii_lowercase();
    for ending in [".noter.html", ".noter.json", ".markdown", ".md", ".canvas"] {
        if lower.ends_with(ending) && name.is_char_boundary(name.len() - ending.len()) {
            return &name[name.len() - ending.len()..];
        }
    }
    ""
}

/// The ending a file keeps when a number goes into its name: `main.py` becomes `main 2.py`.
fn numbered_ending(name: &str) -> &str {
    match (kept_ending(name), name.rfind('.')) {
        ("", Some(dot)) if dot > 0 => &name[dot..],
        (ending, _) => ending,
    }
}

fn rename_in_vault(b: &Backend, path: &str, name: &str) -> Result<String, String> {
    let root = vault_root(b);
    let from = full(b, path);
    if !inside(&b.config.cwd, &root, &from) || from == full(b, &root) {
        return Err("Only files inside the vault can be renamed.".into());
    }
    if !exists(&from) {
        return Err(format!("{} is no longer there.", basename(&from)));
    }
    let base = basename(&from);
    let ending = if is_dir(&from) { "" } else { kept_ending(&base) };
    let mut clean = safe_file_name(crate::js::trim(name));
    if clean.is_empty() {
        return Err("The name cannot be empty.".into());
    }
    if !ending.is_empty() && !clean.to_lowercase().ends_with(&ending.to_lowercase()) {
        clean.push_str(ending);
    }
    let target = join(&dirname(&from), &clean);
    if target == from {
        return Ok(from);
    }
    match filewrite::rename_new(&from, &target)? {
        Written::Done => Ok(target),
        Written::Taken => Err(format!("{clean} already exists there.")),
    }
}

pub fn vault_rename(b: &Backend, params: &Value) -> RpcResult {
    let path = params.get("path").and_then(Value::as_str).unwrap_or("");
    let name = params.get("name").and_then(Value::as_str).unwrap_or("");
    Ok(match rename_in_vault(b, path, name) {
        Ok(renamed) => json!({ "path": renamed, "message": format!("Renamed to {}", basename(&renamed)) }),
        Err(message) => json!({ "path": null, "message": message }),
    })
}

fn trash_in_vault(b: &Backend, path: &str) -> Result<(), String> {
    let root = vault_root(b);
    let target = full(b, path);
    if !inside(&b.config.cwd, &root, &target) || target == full(b, &root) {
        return Err("Only files inside the vault can be deleted.".into());
    }
    if !exists(&target) {
        return Err(format!("{} is no longer there.", basename(&target)));
    }
    b.host.move_to_trash(&target)
}

pub fn vault_trash(b: &Backend, params: &Value) -> RpcResult {
    let path = params.get("path").and_then(Value::as_str).unwrap_or("");
    Ok(match trash_in_vault(b, path) {
        Ok(()) => json!({ "ok": true, "message": format!("Moved {} to the Trash", basename(path)) }),
        Err(message) => json!({ "ok": false, "message": message }),
    })
}

/// `gio trash -- <path>` with the messages the handler always gave; the
/// Tauri host's `Host::move_to_trash`. `program` is "gio" (a test names another).
pub fn gio_trash_with(program: &str, path: &str) -> Result<(), String> {
    let mut command = std::process::Command::new(program);
    command.args(["trash", "--", path]).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::piped());
    let out = crate::rpc::child::run(command, None, crate::limits::CHILD)
        .map_err(|_| "No Trash is available here (gio was not found), so nothing was deleted.".to_string())?;
    if out.timed_out {
        return Err(format!("Could not move {} to the Trash: it took longer than {} s and was stopped.", basename(path), crate::limits::CHILD.as_secs()));
    }
    if out.code == 0 {
        return Ok(());
    }
    let detail = String::from_utf8_lossy(&out.stderr);
    let detail = crate::js::trim(&detail);
    Err(format!("Could not move {} to the Trash{}.", basename(path), if detail.is_empty() { String::new() } else { format!(": {detail}") }))
}

pub fn gio_trash(path: &str) -> Result<(), String> {
    gio_trash_with("gio", path)
}

#[cfg(test)]
mod ending_tests {
    use super::numbered_ending;

    #[test]
    fn a_number_goes_before_the_ending_of_any_file() {
        for (name, ending) in [("a.noter.html", ".noter.html"), ("main.py", ".py"), ("a.tar.gz", ".gz"), ("Makefile", ""), (".env", ""), ("é.txt", ".txt")] {
            assert_eq!(numbered_ending(name), ending, "{name}");
        }
    }
}
