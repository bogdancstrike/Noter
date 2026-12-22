//! Templates people save themselves: ordinary
//! notes in `~/Noter/templates`, one `.noter.html` each; a customised
//! copy of a built-in is `builtin-<id>.noter.html`.
//!
//! The page written for a template is the view's (`toHtml`, with the
//! template's name as its title), sent as `html` (rpcshims
//! `BEFORE.saveTemplate`). A template the Rust reader declines comes back
//! as `docText` for the view to read (`AFTER.listTemplates/readTemplate`).

use super::{full, read_note, NoteRead};
use crate::rpc::filewrite;
use crate::rpc::jsfs::{self, join, mtime_ms};
use crate::rpc::{Backend, RpcResult};
use serde_json::{json, Value};

const EXT: &str = ".noter.html";
const OVERRIDE_PREFIX: &str = "builtin-";

pub fn templates_dir(b: &Backend) -> String {
    join(&b.root_dir(), "templates")
}

/// `templateFileName(name)`: a file name that is safe on every system.
pub fn template_file_name(name: &str) -> String {
    let mut replaced = String::new();
    let mut in_bad = false;
    for c in crate::js::trim(name).chars() {
        if matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\u{0}'..='\u{1f}') {
            if !in_bad {
                replaced.push(' ');
            }
            in_bad = true;
        } else {
            replaced.push(c);
            in_bad = false;
        }
    }
    let stem = jsfs::slice_units(crate::js::trim(&collapse_spaces(&replaced)), 80);
    format!("{}{EXT}", if stem.is_empty() { "Template" } else { &stem })
}

/// `.replace(/\s+/g, " ")`.
pub(crate) fn collapse_spaces(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_space = false;
    for c in text.chars() {
        if crate::js::is_js_space(c) {
            if !in_space {
                out.push(' ');
            }
            in_space = true;
        } else {
            out.push(c);
            in_space = false;
        }
    }
    out
}

/// `overrideOf(fileName)`: the built-in a file customises, or "".
fn override_of(file_name: &str) -> String {
    match file_name.strip_prefix(OVERRIDE_PREFIX) {
        Some(rest) => {
            let keep = rest.chars().count().saturating_sub(EXT.chars().count());
            rest.chars().take(keep).collect()
        }
        None => String::new(),
    }
}

/// `name` without its last `EXT.length` characters.
fn stem_of(name: &str) -> String {
    let keep = name.chars().count().saturating_sub(EXT.chars().count());
    name.chars().take(keep).collect()
}

pub fn list_templates(b: &Backend, _: &Value) -> RpcResult {
    let dir = templates_dir(b);
    let mut found: Vec<(f64, Value)> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(full(b, &dir)) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if !name.to_lowercase().ends_with(EXT) {
                continue;
            }
            let path = join(&dir, &name);
            let Ok(Some(read)) = read_note(&full(b, &path)) else { continue };
            let Ok(meta) = std::fs::metadata(full(b, &path)) else { continue };
            let overrides = override_of(&name);
            let info = match read {
                NoteRead::Doc(json) => {
                    let doc: Value = serde_json::from_str(&json).expect("the note reader writes JSON");
                    let title = doc.get("title").and_then(Value::as_str).filter(|t| !t.is_empty()).map(String::from).unwrap_or_else(|| stem_of(&name));
                    let pages = doc.get("pages").and_then(Value::as_array).map_or(0, Vec::len);
                    json!({ "path": path, "name": title, "pages": pages, "overrides": overrides })
                }
                // Read by the view (`AFTER.listTemplates`): left out there when it holds no document.
                NoteRead::Text(text) => json!({ "path": path, "name": stem_of(&name), "pages": 0, "overrides": overrides, "docText": text }),
            };
            found.push((mtime_ms(&meta), info));
        }
    }
    // Newest first; equal times keep the folder's order.
    found.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let templates: Vec<Value> = found.into_iter().map(|(_, info)| info).collect();
    Ok(json!({ "templates": templates, "folder": dir }))
}

/// `insideTemplates(path)`: only files in the templates folder are read or removed through here.
fn inside_templates(b: &Backend, path: &str) -> Result<String, String> {
    let resolved = full(b, path);
    let dir = templates_dir(b);
    if !resolved.starts_with(&format!("{dir}/")) && !resolved.starts_with(&format!("{dir}\\")) {
        return Err("That file is not in the templates folder.".into());
    }
    Ok(resolved)
}

pub fn read_template(b: &Backend, params: &Value) -> RpcResult {
    let path = params.get("path").and_then(Value::as_str).unwrap_or("");
    let read = inside_templates(b, path).and_then(|full| read_note(&full));
    Ok(match read {
        Ok(Some(NoteRead::Doc(json))) => json!({ "doc": serde_json::from_str::<Value>(&json).expect("the note reader writes JSON"), "message": "" }),
        // Read by the view (`AFTER.readTemplate`), which says so when it holds no document.
        Ok(Some(NoteRead::Text(text))) => json!({ "doc": null, "docText": text, "message": "" }),
        Ok(None) => json!({ "doc": null, "message": "That template could not be read." }),
        Err(message) => json!({ "doc": null, "message": message }),
    })
}

fn write_template(b: &Backend, params: &Value) -> Result<String, String> {
    let dir = templates_dir(b);
    filewrite::make_folder(&full(b, &dir))?;
    let name = params.get("name").and_then(Value::as_str).ok_or("A template needs a name.")?;
    // `overrides.replace(/[^\w-]/g, "")`
    let id: String = params.get("overrides").and_then(Value::as_str).unwrap_or("").chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect();
    let file = if id.is_empty() { template_file_name(name) } else { format!("{OVERRIDE_PREFIX}{id}{EXT}") };
    let path = join(&dir, &file);
    let html = params.get("html").and_then(Value::as_str).ok_or("The template's page is missing (the view's transport writes it).")?;
    filewrite::write(&full(b, &path), html.as_bytes())?;
    Ok(path)
}

pub fn save_template(b: &Backend, params: &Value) -> RpcResult {
    Ok(match write_template(b, params) {
        Ok(path) => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or("");
            json!({ "path": path, "message": format!("Saved the template \"{name}\"") })
        }
        Err(message) => json!({ "path": null, "message": message }),
    })
}

pub fn delete_template(b: &Backend, params: &Value) -> RpcResult {
    let path = params.get("path").and_then(Value::as_str).unwrap_or("");
    // `rmSync(path, { force: true })`: a file that is not there is fine; a folder is refused.
    let removed = inside_templates(b, path).and_then(|full| match std::fs::symlink_metadata(&full) {
        Err(_) => Ok(()),
        Ok(meta) if meta.is_dir() => Err(format!("Path is a directory: rm returned EISDIR (is a directory) {full}")),
        Ok(_) => std::fs::remove_file(&full).map_err(|e| jsfs::fs_error(&e, "rm", &full)),
    });
    Ok(match removed {
        Ok(()) => json!({ "ok": true, "message": "Template removed" }),
        Err(message) => json!({ "ok": false, "message": message }),
    })
}
