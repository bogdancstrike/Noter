//! What the task list (View › Tasks) needs of the notes on disk, and the
//! writing of a note that is not open.
//!
//! What counts as a task is the window's to say (shared/worklist.ts, the
//! same for an open note as for a saved one). This only finds the notes
//! that may have some and sends the blocks they would be in, so a note
//! full of pictures costs no more than its to-do lists.

use super::store::{is_markdown, Store, MAX_BYTES};
use super::{library, sources};
use crate::rpc::jsfs::{fs_error, mtime_ms, resolve};
use crate::rpc::{filewrite, opt_str, req_str, Backend, RpcResult};
use rayon::prelude::*;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;

/// A file as it was last looked at: its time and size, and its stamp when it may hold tasks.
pub type Looked = HashMap<String, (f64, u64, Option<String>)>;

/// A file written less than this ago may be written again within the clock's step.
const SETTLED: Duration = Duration::from_secs(2);

struct Found {
    path: String,
    mtime: f64,
    size: u64,
    settled: bool,
    stamp: Option<String>,
    /// What to send: None when the window has it already, or there is nothing.
    text: Option<(&'static str, String)>,
}

fn has(content: &[u8], words: &[&str]) -> bool {
    words.iter().any(|word| memchr::memmem::find(content, word.as_bytes()).is_some())
}

/// A note's document with only its to-do lists, and its boards with a dated card.
fn only_tasks(source: &str) -> Option<String> {
    let doc: Value = serde_json::from_str(crate::note::doc_text(source)?).ok()?;
    let mut any = false;
    let pages: Vec<Value> = doc
        .get("pages")?
        .as_array()?
        .iter()
        .map(|page| {
            let blocks: Vec<&Value> = page
                .get("blocks")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
                .unwrap_or(&[])
                .iter()
                .filter(|block| match block.get("kind").and_then(Value::as_str) {
                    Some("list") => block.get("style").and_then(Value::as_str) == Some("todo"),
                    Some("board") => block.get("cards").and_then(Value::as_array).is_some_and(|cards| cards.iter().any(|card| card.get("deadline").is_some_and(Value::is_string))),
                    _ => false,
                })
                .collect();
            any |= !blocks.is_empty();
            json!({ "id": page.get("id"), "title": page.get("title"), "level": page.get("level"), "blocks": blocks })
        })
        .collect();
    any.then(|| json!({ "version": doc.get("version"), "title": doc.get("title"), "pages": pages }).to_string())
}

fn look(path: String, looked: &Looked, known: Option<&Value>) -> Option<Found> {
    let meta = std::fs::metadata(&path).ok()?;
    let (mtime, size) = (mtime_ms(&meta), meta.len());
    if size > MAX_BYTES {
        return None;
    }
    let settled = meta.modified().ok().and_then(|at| at.elapsed().ok()).is_some_and(|age| age >= SETTLED);
    let mine = known.and_then(|known| known.get(&path)).and_then(Value::as_str);
    if let Some((_, _, stamp)) = looked.get(&path).filter(|(at, len, _)| *at == mtime && *len == size) {
        if stamp.is_none() || stamp.as_deref() == mine {
            return Some(Found { path, mtime, size, settled, stamp: stamp.clone(), text: None });
        }
    }
    let content = std::fs::read(&path).ok()?;
    let markdown = is_markdown(&path);
    let maybe = if markdown { has(&content, &["[ ]", "[x]", "[X]"]) } else { has(&content, &["\"todo\"", "\"board\""]) };
    let source = if maybe { String::from_utf8(content).ok() } else { None };
    let text = source.as_deref().and_then(|source| if markdown { Some(("markdown", source.to_owned())) } else { only_tasks(source).map(|doc| ("docText", doc)) });
    let stamp = text.as_ref().and(source.as_deref()).map(|source| filewrite::stamp(source.as_bytes()));
    let text = text.filter(|_| stamp.as_deref() != mine);
    Some(Found { path, mtime, size, settled, stamp, text })
}

/// `workspaceTasks`: every saved note that may hold tasks, each with its stamp, and its blocks
/// unless `known` (path → stamp) says the window has this version. One that cannot be read is left out.
pub fn workspace_tasks(b: &Backend, params: &Value) -> RpcResult {
    let lib = library(b);
    let paths = Store::list_files(&sources(b), &b.config.cwd);
    let known = params.get("known");
    let mut looked = lib.looked.lock().unwrap_or_else(|e| e.into_inner());
    let found: Vec<Found> = paths.into_par_iter().filter_map(|path| look(path, &looked, known)).collect();
    looked.clear();
    let mut notes: Vec<Value> = Vec::new();
    for Found { path, mtime, size, settled, stamp, text } in found {
        if settled {
            looked.insert(path.clone(), (mtime, size, stamp.clone()));
        }
        let Some(stamp) = stamp else { continue };
        let mut note = json!({ "path": path, "stamp": stamp });
        if let Some((key, text)) = text {
            note[key] = Value::from(text);
        }
        notes.push(note);
    }
    let chosen = b.prefs.lock().unwrap_or_else(|e| e.into_inner()).settings.vault_folder.clone();
    let folder = resolve(&b.config.cwd, &if chosen.is_empty() { b.root_dir() } else { chosen });
    Ok(json!({ "folder": folder, "notes": notes }))
}

/// `writeNoteFile`: writes a note that is not open, with nothing else: not in the recent list, no
/// title. Only over the version the change was made to (`seen`, a stamp; null: no file yet).
pub fn write_note_file(b: &Backend, params: &Value) -> RpcResult {
    let path = resolve(&b.config.cwd, req_str(params, "path")?);
    let text = req_str(params, if is_markdown(&path) { "markdown" } else { "html" })?;
    let now = match std::fs::read(&path) {
        Ok(content) => Some(filewrite::stamp(&content)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Ok(json!({ "error": fs_error(&error, "open", &path) })),
    };
    if now.as_deref() != opt_str(params, "seen") {
        return Ok(json!({ "changed": now }));
    }
    Ok(match filewrite::save(&path, text.as_bytes()) {
        Ok(()) => json!({ "stamp": filewrite::stamp(text.as_bytes()) }),
        Err(error) => json!({ "error": error }),
    })
}
