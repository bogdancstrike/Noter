//! The library on a throwaway home: what the parity tests
//! (src/bun/rpcparity.wp4.test.ts) cannot see — the index kept on disk
//! between runs, the freshness rule, and the undo of a replace refusing
//! what it must.

use super::store::{Sources, Store};
use super::*;
use crate::rpc::{Config, RecordingHost};
use serde_json::json;

struct Home {
    dir: String,
}

impl Home {
    fn new(tag: &str) -> Home {
        let dir = std::env::temp_dir().join(format!("noter-lib-{tag}-{}-{:?}", std::process::id(), std::thread::current().id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("Noter")).unwrap();
        Home { dir: dir.to_string_lossy().into_owned() }
    }
    fn path(&self, rel: &str) -> String {
        format!("{}/{rel}", self.dir)
    }
    fn write(&self, rel: &str, text: &str) {
        let path = self.path(rel);
        std::fs::create_dir_all(std::path::Path::new(&path).parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
    fn sources(&self) -> Sources {
        Sources { roots: vec![self.path("Noter")], files: vec![], skip: vec![self.path("Noter/templates")] }
    }
    fn backend(&self) -> Arc<Backend> {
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

fn call(b: &Backend, method: &str, params: Value) -> Value {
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
    assert_eq!(render[0]["doc"]["title"], "Alpha");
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
        let graph = workspace::graph(&mut store, &ws, &json!({ "refs": [] }));
        let built = t.elapsed();
        let text = serde_json::to_string(&graph).unwrap();
        println!("graph {:?} built + {:?} as text ({} bytes)", built, t.elapsed() - built, text.len());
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
