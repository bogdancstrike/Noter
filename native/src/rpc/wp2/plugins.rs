//! User plugins: `~/Noter/plugins/<id>/plugin.js` (or
//! `plugin.mjs`), one folder per plugin. The back end only reads the
//! files; the view runs them.

use super::{full, is_dir};
use crate::rpc::filewrite;
use crate::rpc::jsfs::{self, join};
use crate::rpc::{Backend, RpcResult};
use serde_json::{json, Value};

/// A plugin is one file of script; anything bigger than this is refused.
pub const PLUGIN_SIZE_CAP: u64 = 2 * 1024 * 1024;
const ENTRY_FILES: [&str; 2] = ["plugin.js", "plugin.mjs"];

/// `Array.prototype.sort()` on strings: by UTF-16 code units.
fn utf16_order(a: &str, b: &str) -> std::cmp::Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

/// `listPlugins(folder)`.
pub fn plugins_in(b: &Backend, folder: &str) -> Value {
    let dir = full(b, folder);
    if filewrite::make_folder(&dir).is_err() {
        return json!({ "folder": folder, "plugins": [] });
    }
    let Ok(entries) = std::fs::read_dir(&dir) else { return json!({ "folder": folder, "plugins": [] }) };
    let mut names: Vec<String> = entries.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    names.sort_by(|a, b| utf16_order(a, b));
    let mut plugins = Vec::new();
    for id in names {
        if id.starts_with('.') {
            continue;
        }
        let plugin_dir = join(folder, &id);
        if !is_dir(&full(b, &plugin_dir)) {
            continue;
        }
        let Some(entry) = ENTRY_FILES.iter().map(|name| join(&plugin_dir, name)).find(|path| jsfs::exists(&full(b, path))) else { continue };
        let size = match std::fs::metadata(full(b, &entry)) {
            Ok(meta) => meta.len(),
            Err(e) => {
                plugins.push(json!({ "id": id, "path": entry, "error": jsfs::fs_error(&e, "stat", &entry) }));
                continue;
            }
        };
        if size > PLUGIN_SIZE_CAP {
            let kb = jsfs::js_round(size as f64 / 1024.0);
            plugins.push(json!({ "id": id, "path": entry, "error": format!("plugin.js is {kb} KB; the limit is {} KB", PLUGIN_SIZE_CAP / 1024) }));
            continue;
        }
        match jsfs::read(&full(b, &entry)) {
            Ok(bytes) => plugins.push(json!({ "id": id, "path": entry, "source": String::from_utf8_lossy(&bytes) })),
            Err(message) => plugins.push(json!({ "id": id, "path": entry, "error": message })),
        }
    }
    json!({ "folder": folder, "plugins": plugins })
}

pub fn list_plugins(b: &Backend, _: &Value) -> RpcResult {
    Ok(plugins_in(b, &join(&b.root_dir(), "plugins")))
}
