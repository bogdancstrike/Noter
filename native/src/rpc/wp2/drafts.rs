//! Drafts (bun/drafts.ts): a note's unsaved changes in
//! `~/Noter/drafts/<key>.json`, written a moment after every change,
//! read back as tabs at the next start, removed on save or close.
//!
//! Requests may arrive on several threads at once (the Tauri app answers
//! each on its own); the writes take one lock, so two saves of one draft
//! never interleave in its `.tmp` file.

use super::{full, iso_now, nj, obj_set, owned, parse_js, safe_key, to_j, to_value, write_atomic};
use crate::note::json::J;
use crate::rpc::collate::locale_compare;
use crate::rpc::jsfs::{self, join};
use crate::rpc::{Backend, RpcResult};
use serde_json::{json, Value};
use std::borrow::Cow;
use std::sync::Mutex;

/// One writer at a time for drafts and sessions.
pub(crate) static WRITES: Mutex<()> = Mutex::new(());

pub(crate) fn drafts_dir(b: &Backend) -> String {
    join(&b.root_dir(), "drafts")
}

/// `fileFor(key)`.
fn file_for(b: &Backend, key: Option<&Value>) -> Result<String, String> {
    let Some(key) = key.and_then(Value::as_str) else { return Err("A draft's key must be text.".into()) };
    let safe = safe_key(key);
    if safe.is_empty() {
        return Err("A draft needs a key.".into());
    }
    Ok(join(&drafts_dir(b), &format!("{safe}.json")))
}

fn write_draft(b: &Backend, draft: &Value) -> Result<(), String> {
    let dir = drafts_dir(b);
    jsfs::mkdir_all(&full(b, &dir))?;
    let target = file_for(b, draft.get("key"))?;
    // `{ ...draft, savedAt }`
    let mut record = match to_j(draft) {
        J::Obj(fields) => fields,
        _ => Vec::new(),
    };
    obj_set(&mut record, Cow::Borrowed("savedAt"), J::Str(Cow::Owned(iso_now())));
    let text = nj::to_string(&J::Obj(record));
    let _one = WRITES.lock().unwrap_or_else(|e| e.into_inner());
    write_atomic(&full(b, &target), &text)
}

pub fn save_draft(b: &Backend, params: &Value) -> RpcResult {
    match write_draft(b, params) {
        Ok(()) => Ok(json!({ "ok": true })),
        Err(message) => {
            eprintln!("Could not write a draft: {message}");
            Ok(json!({ "ok": false }))
        }
    }
}

pub fn discard_draft(b: &Backend, params: &Value) -> RpcResult {
    let removed = file_for(b, params.get("key")).and_then(|path| match std::fs::remove_file(full(b, &path)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    });
    Ok(json!({ "ok": removed.is_ok() }))
}

/// One draft as `listDrafts` gives it, before sorting.
struct Found {
    saved_at: String,
    record: Value,
}

/// Whether JSON text holds an escaped UTF-16 surrogate (`\ud800`), which a Rust string cannot hold alone.
fn has_surrogate_escape(text: &str) -> bool {
    text.as_bytes().windows(4).any(|w| w[0] == b'\\' && w[1] == b'u' && matches!(w[2], b'd' | b'D') && matches!(w[3], b'8'..=b'9' | b'a'..=b'f' | b'A'..=b'F'))
}

fn read_draft(path: &str) -> Option<Found> {
    let bytes = std::fs::read(path).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    let Some(raw) = parse_js(&text) else {
        // Possibly a lone surrogate, which JavaScript reads: the view reads the whole file (`AFTER.listDrafts`).
        return has_surrogate_escape(&text).then(|| Found { saved_at: String::new(), record: json!({ "fileText": text }) });
    };
    // `raw.doc` (a null file throws, and is skipped).
    if matches!(raw, J::Null) {
        return None;
    }
    let doc = raw.get("doc")?;
    let mut record = serde_json::Map::new();
    let key = raw.get("key").and_then(J::as_str);
    match crate::note::norm::normalize_doc(doc) {
        Ok(Some(doc)) => {
            record.insert("key".into(), Value::from(key?));
            record.insert("doc".into(), to_value(&doc));
        }
        Ok(None) => return None,
        // Values the Rust normaliser cannot carry: the view normalises it (rpcshims `AFTER.listDrafts`).
        Err(_) => {
            record.insert("key".into(), Value::from(key?));
            record.insert("docText".into(), Value::from(nj::to_string(&owned(doc))));
        }
    }
    let path_field = raw.get("path").and_then(J::as_str).map(Value::from).unwrap_or(Value::Null);
    record.insert("path".into(), path_field);
    record.insert("format".into(), Value::from(if raw.get("format").and_then(J::as_str) == Some("mspdi") { "mspdi" } else { "noter" }));
    let saved_at = raw.get("savedAt").and_then(J::as_str).unwrap_or("").to_string();
    record.insert("savedAt".into(), Value::from(saved_at.clone()));
    Some(Found { saved_at, record: Value::Object(record) })
}

pub fn list_drafts(b: &Backend, _: &Value) -> RpcResult {
    let dir = full(b, &drafts_dir(b));
    let Ok(entries) = std::fs::read_dir(&dir) else { return Ok(json!({ "drafts": [] })) };
    let mut found: Vec<Found> = entries
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name.ends_with(".json"))
        .filter_map(|name| read_draft(&join(&dir, &name)))
        .collect();
    // Oldest first; a stable sort keeps the folder's order for equal times, as `Array.prototype.sort` does.
    found.sort_by(|a, b| locale_compare(&a.saved_at, &b.saved_at));
    // Field order as the TypeScript record lists them.
    let drafts: Vec<Value> = found
        .into_iter()
        .map(|f| {
            let Value::Object(mut map) = f.record else { unreachable!() };
            let mut out = serde_json::Map::new();
            for key in ["key", "path", "format", "savedAt", "doc", "docText", "fileText"] {
                if let Some(value) = map.remove(key) {
                    out.insert(key.into(), value);
                }
            }
            Value::Object(out)
        })
        .collect();
    Ok(json!({ "drafts": drafts }))
}
