//! What a request says about a file that is there already, and the answer
//! when the name is taken (docs/adr/0003-writing-files.md, shared/types.ts
//! `Taken`): nothing was written, and this name is free. The window asks.

use super::filewrite::{self, Existing};
use super::jsfs::{basename, dirname};
use serde_json::{json, Value};

/// `overwrite: true` is the only way to replace what is there.
pub fn existing(params: &Value) -> Existing {
    if params.get("overwrite").and_then(Value::as_bool) == Some(true) { Existing::Replace } else { Existing::Refuse }
}

/// Why nothing was written, in words: also what an older caller shows.
pub fn message(path: &str) -> String {
    format!("“{}” already exists in that folder.", basename(path))
}

/// `taken`: the folder, the name in it, and one that is free. `ending` is what a number goes before.
pub fn taken(path: &str, ending: &str) -> Value {
    let (directory, name) = (dirname(path), basename(path));
    let stem = name.strip_suffix(ending).unwrap_or(&name);
    json!({ "directory": directory, "name": name, "free": filewrite::free_name(&directory, stem, ending) })
}

/// The `SaveResult` of a write that was refused.
pub fn answer(path: &str, ending: &str) -> Value {
    json!({ "cancelled": true, "path": null, "message": message(path), "taken": taken(path, ending) })
}
