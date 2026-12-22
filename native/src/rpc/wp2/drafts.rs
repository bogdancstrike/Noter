//! Drafts: a note's unsaved changes in
//! `~/Noter/drafts/<key>.json`, written a moment after every change,
//! read back as tabs at the next start, removed on save or close.
//!
//! Requests may arrive on several threads at once (the Tauri app answers
//! each on its own); the writes take one lock, so two saves of one draft
//! never interleave in its `.tmp` file.

use super::{full, iso_now, nj, obj_set, safe_key, to_j, write_atomic};
use crate::note::json::J;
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

/// `listDrafts`: every draft file as it was written, in the folder's order.
/// The view reads each (one that is no draft is left out) and sorts them.
pub fn list_drafts(b: &Backend, _: &Value) -> RpcResult {
    let dir = full(b, &drafts_dir(b));
    let Ok(entries) = std::fs::read_dir(&dir) else { return Ok(json!({ "files": [] })) };
    let files: Vec<String> = entries
        .flatten()
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| name.ends_with(".json"))
        .filter_map(|name| std::fs::read(join(&dir, &name)).ok())
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
        .collect();
    Ok(json!({ "files": files }))
}
