//! What the task list (View › Tasks) and the vault's databases need of the
//! notes on disk, and the writing of a note that is not open.
//!
//! What counts as a task is the window's to say (shared/worklist.ts, the
//! same for an open note as for a saved one). This only finds the notes
//! that may have some and sends the blocks they would be in, so a note
//! full of pictures costs no more than its to-do lists.

use super::store::{is_markdown, Store, MAX_BYTES};
use super::{library, sources};
use crate::markdown::{import::import_page, title_of};
use crate::rpc::jsfs::{fs_error, mtime_ms, resolve};
use crate::rpc::{filewrite, opt_str, req_str, Backend, RpcResult};
use rayon::prelude::*;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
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
    text: Option<(&'static str, Value)>,
}

/// What a list wants of one file: under which name it is sent, and what. None: nothing in it.
type Read = fn(&str, Vec<u8>) -> Option<(String, &'static str, Value)>;

fn has(content: &[u8], words: &[&str]) -> bool {
    words.iter().any(|word| memchr::memmem::find(content, word.as_bytes()).is_some())
}

/// A note's document with only its to-do lists, and its boards with a dated card.
fn only_tasks(source: &str, own: bool) -> Option<String> {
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
                    Some("board") => block.get("cards").and_then(Value::as_array).is_some_and(|cards| cards.iter().any(|card| own || card.get("deadline").is_some_and(Value::is_string))),
                    _ => false,
                })
                .collect();
            any |= !blocks.is_empty();
            json!({ "id": page.get("id"), "title": page.get("title"), "level": page.get("level"), "blocks": blocks })
        })
        .collect();
    any.then(|| json!({ "version": doc.get("version"), "title": doc.get("title"), "pages": pages }).to_string())
}

fn tasks_in(path: &str, content: Vec<u8>) -> Option<(String, &'static str, Value)> {
    let markdown = is_markdown(path);
    let maybe = if markdown { has(&content, &["[ ]", "[x]", "[X]"]) } else { has(&content, &["\"todo\"", "\"board\""]) };
    let source = if maybe { String::from_utf8(content).ok()? } else { return None };
    if markdown {
        let text = Value::from(source.as_str());
        return Some((source, "markdown", text));
    }
    // Every card of the note "Tasks" is a task; elsewhere, those with a deadline.
    let doc = only_tasks(&source, path.ends_with("/Tasks.noter.html"))?;
    Some((source, "docText", Value::from(doc)))
}

/// A page as a database's row: everything but its blocks, which are counted.
fn row_of(page: &Value) -> Value {
    json!({
        "id": page.get("id"), "title": page.get("title"), "level": page.get("level"), "properties": page.get("properties"),
        "blocks": page.get("blocks").and_then(Value::as_array).map_or(0, Vec::len),
    })
}

fn rows_in(path: &str, content: Vec<u8>) -> Option<(String, &'static str, Value)> {
    let source = String::from_utf8(content).ok()?;
    if is_markdown(path) {
        let page = import_page(&source, title_of(path)).ok().and_then(|page| serde_json::from_str::<Value>(&page).ok());
        // What only the window reads (a picture, a review) goes as it is.
        return Some(match page {
            Some(page) => (source, "rows", json!({ "title": "", "pages": [row_of(&page)] })),
            None => { let text = Value::from(source.as_str()); (source, "markdown", text) }
        });
    }
    let doc: Value = serde_json::from_str(crate::note::doc_text(&source)?).ok()?;
    let pages: Vec<Value> = doc.get("pages")?.as_array()?.iter().map(row_of).collect();
    Some((source, "rows", json!({ "title": doc.get("title"), "pages": pages })))
}

/// Whole notes, for what only the window can count (the words of a plugin's block).
fn whole(path: &str, content: Vec<u8>) -> Option<(String, &'static str, Value)> {
    let source = String::from_utf8(content).ok()?;
    let (key, text) = if is_markdown(path) { ("markdown", Value::from(source.as_str())) } else { ("docText", Value::from(crate::note::doc_text(&source)?)) };
    Some((source, key, text))
}

fn look(path: String, looked: &Looked, known: Option<&Value>, read: Read) -> Option<Found> {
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
    let (stamp, text) = match read(&path, content) {
        Some((source, key, value)) => (Some(filewrite::stamp(source.as_bytes())), Some((key, value))),
        None => (None, None),
    };
    let text = text.filter(|_| stamp.as_deref() != mine);
    Some(Found { path, mtime, size, settled, stamp, text })
}

/// Every saved note `read` finds something in, each with its stamp, and what was found unless
/// `known` (path → stamp) says the window has this version. One that cannot be read is left out.
fn changed_notes(b: &Backend, params: &Value, looked: &Mutex<Looked>, read: Read) -> Vec<Value> {
    let paths = Store::list_files(&sources(b), &b.config.cwd);
    let known = params.get("known");
    let mut looked = looked.lock().unwrap_or_else(|e| e.into_inner());
    let found: Vec<Found> = paths.into_par_iter().filter_map(|path| look(path, &looked, known, read)).collect();
    looked.clear();
    let mut notes: Vec<Value> = Vec::new();
    for Found { path, mtime, size, settled, stamp, text } in found {
        if settled {
            looked.insert(path.clone(), (mtime, size, stamp.clone()));
        }
        let Some(stamp) = stamp else { continue };
        let mut note = json!({ "path": path, "stamp": stamp });
        if let Some((key, text)) = text {
            note[key] = text;
        }
        notes.push(note);
    }
    notes
}

/// `workspaceTasks`: the saved notes that may hold tasks, with the blocks they are in, and the
/// folder of the note "Tasks": always `~/Noter`, so the person has one list whatever the vault.
pub fn workspace_tasks(b: &Backend, params: &Value) -> RpcResult {
    let notes = changed_notes(b, params, &library(b).looked, tasks_in);
    Ok(json!({ "folder": b.root_dir(), "notes": notes }))
}

/// `workspaceRows`: the pages of every saved note, for a database of the vault: their titles,
/// places and properties. With `words`, the whole notes, for the window to count.
pub fn workspace_rows(b: &Backend, params: &Value) -> RpcResult {
    let lib = library(b);
    let words = params.get("words").and_then(Value::as_bool).unwrap_or(false);
    let notes = changed_notes(b, params, if words { &lib.looked_words } else { &lib.looked_rows }, if words { whole } else { rows_in });
    Ok(json!({ "notes": notes }))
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
