//! The library on a throwaway home: what the replayed parity cases
//! (tests/rpc_replay) cannot see — the index kept on disk
//! between runs, the freshness rule, and the undo of a replace refusing
//! what it must.

use super::store::{Sources, Store};
use super::*;
use crate::rpc::{Config, RecordingHost};
use serde_json::json;

pub(super) struct Home {
    dir: String,
}

impl Home {
    pub(super) fn new(tag: &str) -> Home {
        let dir = std::env::temp_dir().join(format!("noter-lib-{tag}-{}-{:?}", std::process::id(), std::thread::current().id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("Noter")).unwrap();
        Home { dir: crate::rpc::jsfs::from_os(&dir) }
    }
    pub(super) fn path(&self, rel: &str) -> String {
        format!("{}/{rel}", self.dir)
    }
    pub(super) fn write(&self, rel: &str, text: &str) {
        let path = self.path(rel);
        std::fs::create_dir_all(std::path::Path::new(&path).parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
    fn sources(&self) -> Sources {
        Sources { roots: vec![self.path("Noter")], files: vec![], skip: vec![self.path("Noter/templates")] }
    }
    pub(super) fn backend(&self) -> Arc<Backend> {
        let host = Arc::new(RecordingHost::new("light", true));
        let config = Config { home: self.dir.clone(), cwd: self.dir.clone(), user_name: "ada".into(), argv: vec![] };
        Arc::new(Backend::new(config, Box::new(host)))
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

pub(super) fn call(b: &Backend, method: &str, params: Value) -> Value {
    serde_json::from_str(&b.dispatch(method, &params.to_string()).unwrap()).unwrap()
}

fn rows(b: &Backend, query: &str) -> Value {
    call(b, "searchLibrary", json!({ "query": query, "options": {}, "exclude": [] }))
}

#[test]
fn the_index_kept_on_disk_is_read_back_and_only_changed_files_are_read_again() {
    let home = Home::new("cache");
    for i in 0..40 {
        home.write(&format!("Noter/n{i}.md"), &format!("# Note {i}\n\nzebra number {i} links [[Note {}]]\n", i + 1));
    }
    let cache = home.path(".cache/noter/index");
    let mut first = Store::new(Some(cache.clone()));
    let stats = first.refresh(&home.sources(), &home.dir);
    assert_eq!((stats.files, stats.read), (40, 40));
    first.save();
    assert!(std::fs::read_dir(&cache).unwrap().count() > 0);

    let mut second = Store::new(Some(cache.clone()));
    let stats = second.refresh(&home.sources(), &home.dir);
    assert_eq!((stats.files, stats.read, stats.unchanged), (40, 0, 40));
    let ws_first = super::workspace::current(&mut first);
    let ws_second = super::workspace::current(&mut second);
    assert_eq!(ws_first.from.len(), ws_second.from.len());
    assert_eq!(ws_first.sites.len(), 40);

    // One file changed, one gone, one new: only those are read.
    std::thread::sleep(std::time::Duration::from_millis(5));
    home.write("Noter/n3.md", "# Note 3\n\nchanged words\n");
    std::fs::remove_file(home.path("Noter/n4.md")).unwrap();
    home.write("Noter/new.md", "# New\n");
    let stats = second.refresh(&home.sources(), &home.dir);
    assert_eq!((stats.files, stats.read, stats.removed), (40, 2, 1));
    second.save();

    // A third store starts from what the second saved: nothing to read.
    let mut third = Store::new(Some(cache));
    let stats = third.refresh(&home.sources(), &home.dir);
    assert_eq!(stats.read, 0);
}

#[test]
fn workspace_queries_reuse_a_fresh_walk_find_in_notes_always_walks() {
    let home = Home::new("fresh");
    home.write("Noter/a.md", "# A\n\nzebra\n");
    let b = home.backend();
    assert_eq!(rows(&b, "zebra")["matchCount"], 1);
    home.write("Noter/b.md", "# B\n\nzebra again\n");
    // Within FRESH_MS the graph does not walk again; Find in notes does.
    assert_eq!(call(&b, "workspacePages", json!({ "refs": [] }))["pages"].as_array().unwrap().len(), 1);
    assert_eq!(rows(&b, "zebra")["matchCount"], 2);
    assert_eq!(call(&b, "workspacePages", json!({ "refs": [] }))["pages"].as_array().unwrap().len(), 2);
    // Templates are not notes of the library.
    home.write("Noter/templates/t.md", "# T\n\nzebra\n");
    assert_eq!(rows(&b, "zebra")["matchCount"], 2);
}

#[test]
fn every_markdown_file_is_found_whatever_is_in_it() {
    let home = Home::new("odd");
    home.write("Noter/plain.md", "zebra\n");
    home.write("Noter/review.md", "zebra\n\n<!-- comments\n1. \"zebra\"\n   - Ana, 2026-12-16 14:05: the giraffe\n-->\n");
    home.write("Noter/year.md", "---\n2024: a year\n---\nzebra\n");
    home.write("Noter/new.md", "zebra \u{A7CE}\n");
    home.write("Noter/link.md", "zebra [x](file://server/a.md)\n");
    std::fs::write(home.path("Noter/latin.md"), b"zebra caf\xe9\n").unwrap();
    let b = home.backend();
    assert_eq!(rows(&b, "zebra")["matchCount"], 6);
    assert_eq!(rows(&b, "giraffe")["matchCount"], 1);
    assert_eq!(call(&b, "workspacePages", json!({ "refs": [] }))["pages"].as_array().unwrap().len(), 6);

    // Found, but not rewritten: its \xe9 would be lost.
    let edit = json!({ "path": home.path("Noter/latin.md"), "format": "md", "changes": [{ "loc": { "path": ["$text"] }, "before": "zebra caf\u{FFFD}\n", "after": "horse caf\u{FFFD}\n" }] });
    let done = call(&b, "replaceInFiles", json!({ "edits": [edit] }));
    assert_eq!(done["refused"][0]["reason"], "The file is not UTF-8 text, so writing it would lose characters.");
    assert_eq!(std::fs::read(home.path("Noter/latin.md")).unwrap(), b"zebra caf\xe9\n");
}

#[test]
fn a_replace_is_undone_only_where_the_file_is_as_the_replace_left_it() {
    let home = Home::new("undo");
    home.write("Noter/a.md", "zebra one\n");
    home.write("Noter/b.md", "zebra two\n");
    let b = home.backend();
    let edit = |path: &str, before: &str, after: &str| json!({ "note": { "path": home.path(path), "noteId": "" }, "path": home.path(path), "format": "md", "title": "", "count": 1, "changes": [{ "loc": { "path": ["$text"] }, "before": before, "after": after }] });
    let done = call(&b, "replaceInFiles", json!({ "edits": [edit("Noter/a.md", "zebra one\n", "horse one\n"), edit("Noter/b.md", "zebra two\n", "horse two\n"), edit("Noter/b.md", "x", "y"), edit("Noter/c.md", "", "")] }));
    assert_eq!(done["applied"].as_array().unwrap().len(), 2);
    let reasons: Vec<&str> = done["refused"].as_array().unwrap().iter().map(|r| r["reason"].as_str().unwrap()).collect();
    assert_eq!(reasons, ["The file was named twice in one replace.", "The file is no longer there."]);
    let id = done["id"].as_str().unwrap().to_owned();
    assert_eq!(call(&b, "lastReplace", json!({}))["id"], id);
    let manifest: Value = serde_json::from_slice(&std::fs::read(home.path(&format!(".cache/noter/replace-undo/{id}/manifest.json"))).unwrap()).unwrap();
    assert_eq!(manifest["label"], "Replace across notes");
    assert_eq!(manifest["files"][0]["count"], 1);

    // b.md is changed by hand after the replace: it is kept, a.md comes back.
    std::thread::sleep(std::time::Duration::from_millis(5));
    home.write("Noter/b.md", "horse two, and more\n");
    let undone = call(&b, "undoReplace", json!({}));
    assert_eq!(undone["restored"], json!([home.path("Noter/a.md")]));
    assert!(undone["refused"][0]["reason"].as_str().unwrap().starts_with("It was changed after the replace; its backup is kept at "));
    assert_eq!(undone["message"], "Restored 1 file; 1 could not be restored.");
    assert_eq!(std::fs::read_to_string(home.path("Noter/a.md")).unwrap(), "zebra one\n");
    assert_eq!(call(&b, "undoReplace", json!({ "id": id }))["message"], "That replace was already undone.");
    assert_eq!(call(&b, "undoReplace", json!({ "id": "../escape" }))["message"], "There is no replace to undo.");
    assert_eq!(call(&b, "lastReplace", json!({}))["id"], Value::Null);
}

#[test]
fn a_noter_note_in_a_replace_is_handed_to_the_view_then_written_as_it_renders_it() {
    let home = Home::new("render");
    let note = r#"<!doctype html><html><body><script type="application/json" id="noter-document">{"version":2,"title":"Alpha","pages":[{"id":"p1","title":"One","blocks":[]}]}</script></body></html>"#;
    home.write("Noter/a.noter.html", note);
    let b = home.backend();
    let edit = json!({ "note": { "path": home.path("Noter/a.noter.html"), "noteId": "" }, "path": home.path("Noter/a.noter.html"), "format": "doc", "title": "Alpha", "count": 1, "changes": [] });
    let first = call(&b, "replaceInFiles", json!({ "edits": [edit] }));
    let render = first["$render"].as_array().unwrap();
    assert!(render[0]["docText"].as_str().unwrap().contains("Alpha"));
    let stamp = render[0]["stamp"].clone();
    // A stale stamp is refused; the right one is written.
    let stale = call(&b, "replaceInFiles", json!({ "edits": [edit], "$rendered": [{ "index": 0, "stamp": "0:0", "html": "x" }] }));
    assert_eq!(stale["refused"][0]["reason"], "The file changed since the preview. Search again to see it as it is now.");
    let written = call(&b, "replaceInFiles", json!({ "edits": [edit], "$rendered": [{ "index": 0, "stamp": stamp, "html": "<p>new</p>" }] }));
    assert_eq!(written["applied"].as_array().unwrap().len(), 1);
    assert_eq!(std::fs::read_to_string(home.path("Noter/a.noter.html")).unwrap(), "<p>new</p>");
}

/// The heap the store holds over a vault, by part, and the graph's time (a profile, not a check):
/// `NOTER_HEAP_VAULT=/tmp/noter-bench-20000 cargo test --release heap_profile -- --ignored --nocapture`.
#[cfg(target_os = "linux")]
#[test]
#[ignore]
fn heap_profile() {
    fn live() -> f64 {
        // SAFETY: mallinfo2 only reads the allocator's counters.
        unsafe { libc::mallinfo2().uordblks as f64 / 1e6 }
    }
    let Ok(root) = std::env::var("NOTER_HEAP_VAULT") else { return };
    let base = live();
    let mut store = Store::new(std::env::var("NOTER_HEAP_CACHE").ok());
    let t = Instant::now();
    store.refresh(&Sources { roots: vec![root], files: vec![], skip: vec![] }, "/");
    println!("refresh {:?}: {:.1} MB held", t.elapsed(), live() - base);
    println!("  units (search store) {:.1} MB", store.held().1 as f64 / 1e6);
    let before = live();
    let entries: Vec<_> = store.records().map(|r| (*r.entry).clone()).collect();
    println!("  entries (a copy) {:.1} MB", live() - before);
    drop(entries);
    let before = live();
    let outlines: Vec<_> = store.records().map(|r| r.outline.clone()).collect();
    println!("  outlines (a copy) {:.1} MB", live() - before);
    drop(outlines);
    let before = live();
    let ws = workspace::current(&mut store);
    println!("workspace: {:.1} MB", live() - before);
    for _ in 0..3 {
        let t = Instant::now();
        let text = workspace::graph(&mut store, &ws, &json!({ "refs": [] }));
        println!("graph {:?} ({} bytes)", t.elapsed(), text.len());
    }
    if let Ok(cache) = std::env::var("NOTER_HEAP_CACHE") {
        store.dirty = (0..store::CACHE_SHARDS).collect();
        store.save();
        let before = live();
        let mut again = Store::new(Some(cache));
        let t = Instant::now();
        again.refresh(&Sources { roots: vec![std::env::var("NOTER_HEAP_VAULT").unwrap()], files: vec![], skip: vec![] }, "/");
        println!("restart {:?}: {:.1} MB held", t.elapsed(), live() - before);
    }
    drop(ws);
    store.built = None;
    let (entries, outlines, links) = store.take_parts();
    for (name, part) in [("entries", Box::new(entries) as Box<dyn std::any::Any>), ("outlines", Box::new(outlines)), ("link mirror", Box::new(links))] {
        let before = live();
        drop(part);
        println!("  {name} held {:.1} MB", before - live());
    }
    let before = live();
    drop(store);
    println!("  the rest {:.1} MB", before - live());
}


fn note(title: &str, blocks: Value) -> String {
    let doc = json!({ "version": 6, "title": title, "pages": [{ "id": "pg1", "title": "Page", "level": 0, "blocks": blocks }] });
    format!("<!doctype html><script type=\"application/json\" id=\"noter-document\">{doc}</script>")
}

#[test]
fn the_task_list_is_sent_only_the_blocks_it_reads_and_only_when_a_note_changed() {
    let home = Home::new("tasks");
    let todo = json!({ "kind": "list", "id": "ul", "style": "todo", "items": [{ "id": "li", "html": "milk", "done": false }] });
    let board = |deadline: Value| json!({ "kind": "board", "id": "bd", "columns": [], "cards": [{ "id": "c", "deadline": deadline }] });
    home.write("Noter/a.noter.html", &note("A", json!([{ "kind": "image", "id": "im", "src": "data:big" }, todo, board(Value::Null)])));
    home.write("Noter/b.noter.html", &note("B", json!([board(json!("2026-12-01"))])));
    home.write("Noter/none.noter.html", &note("None", json!([board(Value::Null), { "kind": "paragraph", "id": "p", "html": "\"todo\"" }])));
    home.write("Noter/Tasks.noter.html", &note("Tasks", json!([board(Value::Null)])));
    home.write("Noter/broken.noter.html", "\"todo\"");
    home.write("Noter/c.md", "- [ ] tea\n");
    home.write("Noter/d.md", "no tasks\n");
    let b = home.backend();
    let first = call(&b, "workspaceTasks", json!({ "known": {} }));
    assert_eq!(first["folder"], home.path("Noter"));
    let mut notes = first["notes"].as_array().unwrap().clone();
    notes.sort_by_key(|n| n["path"].as_str().unwrap().to_owned());
    let paths: Vec<&str> = notes.iter().map(|n| n["path"].as_str().unwrap()).collect();
    assert_eq!(paths, [home.path("Noter/Tasks.noter.html"), home.path("Noter/a.noter.html"), home.path("Noter/b.noter.html"), home.path("Noter/c.md")]);
    let a = notes[1]["docText"].as_str().unwrap();
    assert!(a.contains("milk") && !a.contains("data:big") && !a.contains("board"));
    assert_eq!(notes[3]["markdown"], "- [ ] tea\n");

    // Known: named, not sent. Changed: sent.
    let known: Value = notes.iter().map(|n| (n["path"].as_str().unwrap().to_owned(), n["stamp"].clone())).collect::<serde_json::Map<_, _>>().into();
    home.write("Noter/c.md", "- [x] tea\n");
    let again = call(&b, "workspaceTasks", json!({ "known": known }));
    for n in again["notes"].as_array().unwrap() {
        let changed = n["path"].as_str().unwrap().ends_with("c.md");
        assert_eq!(n.get("markdown").is_some(), changed);
        assert!(n.get("docText").is_none());
    }
}

#[test]
fn a_note_that_is_not_open_is_written_only_over_the_version_named() {
    let home = Home::new("writenote");
    let b = home.backend();
    let path = home.path("Noter/t.noter.html");
    let made = call(&b, "writeNoteFile", json!({ "path": path, "seen": null, "html": "one" }));
    let stamp = made["stamp"].as_str().unwrap().to_owned();
    // It is there now: `null` no longer names it.
    assert_eq!(call(&b, "writeNoteFile", json!({ "path": path, "seen": null, "html": "two" }))["changed"], stamp.as_str());
    let second = call(&b, "writeNoteFile", json!({ "path": path, "seen": stamp, "html": "two" }));
    assert!(second["stamp"].is_string());
    assert_eq!(call(&b, "writeNoteFile", json!({ "path": path, "seen": stamp, "html": "three" }))["changed"], second["stamp"]);
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "two");
    std::fs::remove_file(&path).unwrap();
    assert_eq!(call(&b, "writeNoteFile", json!({ "path": path, "seen": second["stamp"], "html": "three" })), json!({ "changed": null }));
    assert!(!std::path::Path::new(&path).exists());
    assert!(b.prefs.lock().unwrap().recent.is_empty());
}

#[test]
fn a_database_of_the_vault_gets_the_pages_with_their_properties_and_only_when_a_note_changed() {
    let home = Home::new("rows");
    let doc = json!({ "version": 6, "title": "A", "pages": [
        { "id": "pg1", "title": "Plan", "level": 0, "properties": [{ "key": "status", "type": "text", "value": "draft" }], "blocks": [{ "kind": "image", "id": "im", "src": "data:big" }, { "kind": "paragraph", "id": "p", "html": "x" }] },
        { "id": "pg2", "title": "Under", "level": 1, "blocks": [] },
    ] });
    home.write("Noter/a.noter.html", &format!("<script type=\"application/json\" id=\"noter-document\">{doc}</script>"));
    home.write("Noter/b.md", "---\nstatus: final\n---\n# Head\n\nwords\n");
    home.write("Noter/c.md", "![[picture.png]]\n");
    home.write("Noter/page.html", "<p>not a note</p>");
    let b = home.backend();
    let sorted = |answer: Value| {
        let mut notes = answer["notes"].as_array().unwrap().clone();
        notes.sort_by_key(|n| n["path"].as_str().unwrap().to_owned());
        notes
    };
    let notes = sorted(call(&b, "workspaceRows", json!({ "known": {} })));
    assert_eq!(notes.len(), 3);
    assert_eq!(notes[0]["rows"]["title"], "A");
    assert_eq!(notes[0]["rows"]["pages"][0], json!({ "id": "pg1", "title": "Plan", "level": 0, "properties": [{ "key": "status", "type": "text", "value": "draft" }], "blocks": 2 }));
    assert!(!notes[0].to_string().contains("data:big"));
    assert_eq!(notes[1]["rows"]["pages"][0]["title"], "b");
    assert_eq!(notes[1]["rows"]["pages"][0]["properties"][0]["value"], "final");
    assert_eq!(notes[1]["rows"]["pages"][0]["blocks"], 2);
    // Only the window reads a picture's place in the vault.
    assert_eq!(notes[2]["markdown"], "![[picture.png]]\n");

    let known: Value = notes.iter().map(|n| (n["path"].as_str().unwrap().to_owned(), n["stamp"].clone())).collect::<serde_json::Map<_, _>>().into();
    home.write("Noter/b.md", "changed\n");
    for n in sorted(call(&b, "workspaceRows", json!({ "known": known }))) {
        assert_eq!(n.get("rows").is_some(), n["path"].as_str().unwrap().ends_with("b.md"));
        assert!(n.get("markdown").is_none());
    }
    // With their words: whole notes, for the window to count.
    let whole = sorted(call(&b, "workspaceRows", json!({ "known": {}, "words": true })));
    assert!(whole[0]["docText"].as_str().unwrap().contains("data:big"));
    assert_eq!(whole[1]["markdown"], "changed\n");
}

#[test]
fn a_page_rename_is_told_where_the_title_leads_in_the_vault() {
    let home = Home::new("rename-title");
    let page = |id: &str, title: &str| json!({ "id": id, "title": title, "blocks": [] });
    let text = |title: &str, pages: Value| {
        let doc = json!({ "version": 5, "title": title, "pages": pages });
        format!("<!doctype html><script type=\"application/json\" id=\"noter-document\">{doc}</script>")
    };
    home.write("Noter/a.noter.html", &text("A", json!([page("pg1", "Notes")])));
    home.write("Noter/z.noter.html", &text("Z", json!([page("pg2", "notes"), page("pg3", "Plan")])));
    home.write("Noter/plan.md", "[[Notes]]");
    let b = home.backend();
    rows(&b, "notes");
    let ask = |file: &str, page: &str, title: &str| {
        let target = json!({ "note": { "path": home.path(file), "noteId": "" }, "pageId": page });
        let answer = call(&b, "planRenameInFiles", json!({ "kind": "page", "target": target, "oldTitle": title, "newTitle": "New", "exclude": [] }));
        answer.pointer("/value/$rename/vault").or_else(|| answer.pointer("/$rename/vault")).cloned().unwrap_or(answer)
    };
    assert_eq!(ask("Noter/a.noter.html", "pg1", "Notes"), json!({ "pageFirst": true, "noteNamed": false }));
    assert_eq!(ask("Noter/z.noter.html", "pg2", "Notes"), json!({ "pageFirst": false, "noteNamed": false }));
    assert_eq!(ask("Noter/z.noter.html", "pg3", "Plan")["noteNamed"], json!(true));
}
