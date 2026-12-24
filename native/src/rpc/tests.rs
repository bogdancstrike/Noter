//! The dispatch and the handlers on a throwaway home. The replayed parity
//! cases (byte for byte, as the TypeScript handlers answered) are tests/rpc_replay.

use super::*;
use serde_json::{json, Value};
use std::sync::Arc;

struct Home {
    dir: String,
}

impl Home {
    fn new(tag: &str) -> Home {
        let dir = std::env::temp_dir().join(format!("noter-rpc-{tag}-{}-{:?}", std::process::id(), std::thread::current().id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Home { dir: crate::rpc::jsfs::from_os(&dir) }
    }
    fn backend(&self) -> (Backend, Arc<RecordingHost>) {
        let host = Arc::new(RecordingHost::new("light", true));
        let config = Config { home: self.dir.clone(), cwd: self.dir.clone(), user_name: "ada".into(), argv: vec![] };
        (Backend::new(config, Box::new(host.clone())), host)
    }
    fn path(&self, rel: &str) -> String {
        format!("{}/{rel}", self.dir)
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

const NOTE: &str = r#"<!doctype html><html><body><script type="application/json" id="noter-document">{"version":2,"title":"Alpha","pages":[{"id":"p1","title":"One","blocks":[]}]}</script></body></html>"#;

#[test]
fn a_request_not_ported_says_so() {
    let home = Home::new("np");
    let (b, _) = home.backend();
    assert_eq!(b.dispatch("noSuchRequest", "{}"), Err(RpcError::NotPorted("noSuchRequest".into())));
    let envelope: Value = serde_json::from_str(&b.dispatch_envelope("noSuchRequest", "{}")).unwrap();
    assert_eq!(envelope["notPorted"], true);
    assert!(matches!(b.dispatch("setTitle", "{not json"), Err(RpcError::BadParams(_))));
}

#[test]
fn settings_are_kept_and_written_back() {
    let home = Home::new("settings");
    let (b, _) = home.backend();
    let first = call(&b, "settings", json!({}));
    assert_eq!(first["settings"]["vaultFolder"], home.path("Noter"));
    assert_eq!(first["system"], "light");
    let changed = call(&b, "updateSettings", json!({ "theme": "dark", "uiZoom": 1.234 }));
    assert_eq!(changed["settings"]["theme"], "dark");
    assert_eq!(changed["settings"]["uiZoom"], 1.23);
    // A second back end reads what the first wrote.
    let (again, _) = home.backend();
    assert_eq!(call(&again, "settings", json!({}))["settings"]["theme"], "dark");
    assert_eq!(call(&again, "fileInfo", json!({})), json!({ "recent": [], "firstRun": true }));
}

#[test]
fn a_note_opens_saves_and_is_remembered() {
    let home = Home::new("open");
    let (b, host) = home.backend();
    std::fs::write(home.path("a.noter.html"), NOTE).unwrap();
    let opened = call(&b, "openFile", json!({ "path": "a.noter.html" }));
    assert_eq!(opened["cancelled"], false);
    assert_eq!(opened["path"], home.path("a.noter.html"));
    assert!(opened["docText"].as_str().unwrap().contains("Alpha"));
    assert_eq!(opened["message"], "Opened a.noter.html");
    // The title bar is the view's to set, once the note is in front.
    assert!(host.take_calls().is_empty());
    assert_eq!(call(&b, "fileInfo", json!({}))["recent"], json!([home.path("a.noter.html")]));

    let saved = call(&b, "saveFileAs", json!({ "doc": { "title": "Beta" }, "directory": home.path("out"), "html": "<p>page</p>" }));
    assert_eq!(saved["path"], home.path("out/Beta.noter.html"));
    assert_eq!(std::fs::read_to_string(home.path("out/Beta.noter.html")).unwrap(), "<p>page</p>");
    assert_eq!(call(&b, "saveFile", json!({ "doc": {}, "path": null }))["needsSaveAs"], true);

    let missing = call(&b, "openFile", json!({ "path": home.path("no/such.noter.html") }));
    assert_eq!(missing["message"], format!("ENOENT: no such file or directory, open '{}'", home.path("no/such.noter.html")));
    std::fs::write(home.path("plain.html"), "<p>hi</p>").unwrap();
    assert_eq!(call(&b, "openFile", json!({ "path": home.path("plain.html") }))["message"], "plain.html does not carry a Noter document.");
    assert_eq!(call(&b, "openFile", json!({ "path": home.path("x.md") }))["message"], format!("ENOENT: no such file or directory, open '{}'", home.path("x.md")));
}

#[test]
fn a_cancelled_panel_opens_nothing() {
    let home = Home::new("panel");
    let (b, host) = home.backend();
    assert_eq!(call(&b, "openFile", json!({})), json!({ "cancelled": true, "path": null, "doc": null, "message": "" }));
    let calls = host.take_calls();
    assert_eq!(calls[0].method, "openFileDialog");
    assert!(calls[0].args["allowedFileTypes"].as_str().unwrap().contains("*.noter.html,*.NOTER.HTML"));
    host.open.lock().unwrap().push_back(vec![home.path("f")]);
    assert_eq!(call(&b, "pickFolder", json!({})), json!({ "path": home.path("f") }));
}

#[test]
fn the_vault_lists_folders_first_in_name_order() {
    let home = Home::new("vault");
    let (b, _) = home.backend();
    let root = home.path("Noter");
    std::fs::create_dir_all(format!("{root}/b folder")).unwrap();
    std::fs::create_dir_all(format!("{root}/.hidden")).unwrap();
    for name in ["item 10.md", "Item 2.md", "x.txt", "n.noter.html", "b folder/c.canvas"] {
        std::fs::write(format!("{root}/{name}"), "").unwrap();
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(&root, format!("{root}/b folder/loop")).unwrap();
    // A link needs no special right as a junction.
    #[cfg(windows)]
    assert!(std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(crate::rpc::jsfs::to_os(&format!("{root}/b folder/loop"))).arg(crate::rpc::jsfs::to_os(&root)).output().unwrap().status.success());
    let listing = call(&b, "listVault", json!({}));
    let names: Vec<&str> = listing["tree"].as_array().unwrap().iter().map(|n| n["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["b folder", "Item 2.md", "item 10.md", "n.noter.html", "x.txt"]);
    let inner = &listing["tree"][0]["children"];
    assert_eq!(inner[0]["name"], "loop");
    assert_eq!(inner[1]["name"], "c.canvas");
    assert_eq!(inner[0]["children"], json!([]));
    let stamp = listing["stamp"].as_str().unwrap();
    assert!(stamp.starts_with("5."));
    let again = call(&b, "listVault", json!({ "stamp": stamp }));
    assert_eq!(again["unchanged"], true);
    assert_eq!(again["tree"], json!([]));
}

#[test]
fn queued_and_command_line_files_are_taken_once() {
    let home = Home::new("queue");
    let host = Arc::new(RecordingHost::new("light", true));
    let note = home.path("q.noter.html");
    std::fs::write(&note, NOTE).unwrap();
    std::fs::create_dir_all(home.path("Noter")).unwrap();
    std::fs::write(home.path("Noter/open.queue"), format!("{note}\n/gone.noter.html\n")).unwrap();
    let config = Config { home: home.dir.clone(), cwd: home.dir.clone(), user_name: "ada".into(), argv: vec!["noter".into(), "app".into(), "q.noter.html".into(), "--flag".into(), "index.js".into()] };
    let b = Backend::new(config, Box::new(host));
    assert_eq!(call(&b, "takeOpenRequests", json!({})), json!({ "paths": [note] }));
    let queue = home.path("Noter/open.queue");
    // Taken, it is gone, and nothing is written in its place: the watcher would hear of that, and look again for ever.
    let left = || std::fs::read_dir(home.path("Noter")).unwrap().map(|entry| entry.unwrap().file_name().into_string().unwrap()).filter(|name| name.contains("queue")).collect::<Vec<_>>();
    assert!(!std::path::Path::new(&queue).exists());
    assert_eq!(left(), Vec::<String>::new());
    let before = std::fs::metadata(home.path("Noter")).unwrap().modified().unwrap();
    call(&b, "takeOpenRequests", json!({}));
    assert_eq!(std::fs::metadata(home.path("Noter")).unwrap().modified().unwrap(), before);
}

#[test]
fn a_file_queued_while_the_queue_is_taken_is_not_lost() {
    use std::io::Write;
    let home = Home::new("queue-race");
    std::fs::create_dir_all(home.path("Noter")).unwrap();
    let config = Config { home: home.dir.clone(), cwd: home.dir.clone(), user_name: "ada".into(), argv: vec!["noter".into(), "app".into()] };
    let b = Backend::new(config, Box::new(RecordingHost::new("light", true)));
    let queue = home.path("Noter/open.queue");
    const FILES: usize = 2000;
    let notes: Vec<String> = (0..FILES).map(|i| home.path(&format!("{i}.md"))).collect();
    for note in &notes {
        std::fs::write(note, "x").unwrap();
    }
    let mut taken: Vec<String> = Vec::new();
    std::thread::scope(|scope| {
        let writer = scope.spawn(|| {
            for note in &notes {
                std::fs::OpenOptions::new().create(true).append(true).open(&queue).and_then(|mut file| file.write_all(format!("{note}\n").as_bytes())).unwrap();
            }
        });
        loop {
            let over = writer.is_finished();
            taken.extend(super::files::take_open_requests_from(&b, false).paths);
            if over {
                break;
            }
        }
    });
    taken.sort();
    let mut all = notes.clone();
    all.sort();
    assert_eq!(taken.len(), FILES);
    assert_eq!(taken, all);
}

#[test]
fn what_a_second_start_asks_for_waits_until_the_page_listens() {
    let home = Home::new("second");
    let host = Arc::new(RecordingHost::new("light", true));
    let config = Config { home: home.dir.clone(), cwd: home.dir.clone(), user_name: "ada".into(), argv: vec!["noter".into(), "app".into()] };
    let b = Backend::new(config, Box::new(host.clone()));
    let asked = |path: &str| super::files::OpenRequests { paths: vec![path.into()], folder: None };
    super::shell::open_in_window(&b, asked("/a.md"));
    super::shell::open_in_window(&b, asked("/b.md"));
    super::shell::open_in_window(&b, asked("/a.md"));
    assert_eq!(call(&b, "takeOpenRequests", json!({})), json!({ "paths": ["/a.md", "/b.md"] }));
    assert_eq!(call(&b, "takeOpenRequests", json!({})), json!({ "paths": [] }));
    super::shell::open_in_window(&b, asked("/c.md"));
    assert_eq!(call(&b, "takeOpenRequests", json!({})), json!({ "paths": [] }));
}

#[test]
fn a_folder_on_the_command_line_becomes_the_vault_whatever_its_name() {
    let home = Home::new("openfolder");
    for folder in ["work", "my.notes"] {
        std::fs::create_dir_all(home.path(folder)).unwrap();
        for (cwd, arg) in [(home.dir.clone(), folder.to_string()), (home.path(folder), ".".to_string()), (home.dir.clone(), home.path(folder))] {
            let config = Config { home: home.dir.clone(), cwd, user_name: "ada".into(), argv: vec!["noter".into(), "app".into(), arg, "--flag".into(), "missing".into()] };
            let b = Backend::new(config, Box::new(Arc::new(RecordingHost::new("light", true))));
            assert_eq!(call(&b, "takeOpenRequests", json!({})), json!({ "paths": [], "folder": home.path(folder) }));
        }
    }
}

#[test]
fn noters_own_files_are_not_listed_in_its_folder_but_are_the_persons_elsewhere() {
    let home = Home::new("ownfiles");
    let (b, _) = home.backend();
    std::fs::create_dir_all(home.path("Noter/drafts")).unwrap();
    std::fs::create_dir_all(home.path("site")).unwrap();
    for name in ["Noter/session.json", "Noter/window.json", "Noter/mine.json", "Noter/drafts/draftab.json", "site/session.json"] {
        std::fs::write(home.path(name), "{}").unwrap();
    }
    let names = |path: &str| -> Vec<String> { call(&b, "listVault", json!({ "path": path }))["tree"].as_array().unwrap().iter().map(|n| n["name"].as_str().unwrap().to_string()).collect() };
    assert_eq!(names(&home.path("Noter")), ["drafts", "mine.json"]);
    assert!(names(&home.path("Noter/drafts")).is_empty());
    assert_eq!(names(&home.path("site")), ["session.json"]);
}

#[test]
fn a_plugin_file_type_exports_and_saves_back_what_the_view_rendered() {
    let home = Home::new("filetypes");
    let (b, _) = home.backend();
    // Text, bytes and zip entries, each as `exportRendered` writes them.
    let text = call(&b, "exportRendered", json!({ "directory": home.path("out"), "filename": "Table.csv", "extension": ".csv", "rendered": { "text": "a,b\n1,2\n" } }));
    assert_eq!(text["cancelled"], false);
    assert_eq!(text["message"], "Exported Table.csv");
    assert_eq!(std::fs::read_to_string(home.path("out/Table.csv")).unwrap(), "a,b\n1,2\n");
    call(&b, "exportRendered", json!({ "directory": home.path("out"), "filename": "raw", "extension": "bin", "rendered": { "base64": "AAEC" } }));
    assert_eq!(std::fs::read(home.path("out/raw.bin")).unwrap(), vec![0u8, 1, 2]);
    call(&b, "exportRendered", json!({ "directory": home.path("out"), "filename": "Doc", "extension": ".docx", "rendered": { "entries": [{ "name": "word/document.xml", "text": "<w:document/>" }] } }));
    let docx = std::fs::read(home.path("out/Doc.docx")).unwrap();
    assert!(crate::zip::Archive::open(&docx).unwrap().has("word/document.xml"));
    // A render that failed writes nothing and says why.
    let failed = call(&b, "exportRendered", json!({ "directory": home.path("out"), "filename": "x", "extension": ".csv", "rendered": { "error": "No table here." } }));
    assert_eq!(failed, json!({ "cancelled": true, "path": null, "message": "No table here." }));
    assert!(!std::path::Path::new(&home.path("out/x.csv")).exists());

    // Save back: the file keeps its own name and extension (no .noter.html).
    std::fs::write(home.path("data.csv"), "old").unwrap();
    let saved = call(&b, "saveFile", json!({ "doc": { "title": "data" }, "path": home.path("data.csv"), "format": "csv", "rendered": { "text": "new" } }));
    assert_eq!(saved["path"], home.path("data.csv"));
    assert_eq!(saved["message"], "Saved data.csv");
    assert_eq!(std::fs::read_to_string(home.path("data.csv")).unwrap(), "new");
    let saved_as = call(&b, "saveFileAs", json!({ "doc": { "title": "data" }, "directory": home.path("as"), "filename": "Copy.noter.html", "format": "csv", "extension": ".tsv", "rendered": { "text": "a\tb" } }));
    assert_eq!(saved_as["path"], home.path("as/Copy.tsv"));
    assert_eq!(std::fs::read_to_string(home.path("as/Copy.tsv")).unwrap(), "a\tb");
    // Without `rendered`, a note is still a note.
    let note = call(&b, "saveFileAs", json!({ "doc": { "title": "N" }, "directory": home.path("as"), "html": "<p/>" }));
    assert_eq!(note["path"], home.path("as/N.noter.html"));
}

#[test]
fn an_imported_file_says_where_it_came_from_and_view_types_come_as_bytes() {
    let home = Home::new("sources");
    let (b, host) = home.backend();
    std::fs::write(home.path("semi.csv"), "\u{FEFF}name;price\r\napple;1,50\r\npear;2\r\n").unwrap();
    let opened = call(&b, "openFile", json!({ "path": home.path("semi.csv") }));
    assert_eq!(opened["path"], Value::Null);
    let build = &opened["build"];
    assert_eq!(build["kind"], "blocks");
    assert_eq!(build["source"], home.path("semi.csv"));
    assert_eq!(build["meta"], json!({ "delimiter": ";", "encoding": "utf-8", "bom": true, "whole": true, "crlf": true, "returns": [] }));
    let blocks: Value = serde_json::from_str(build["json"].as_str().unwrap()).unwrap();
    assert_eq!(blocks["blocks"][0]["rows"][1], json!(["apple", "1,50"]));
    // A Windows line break inside a cell is told apart, by where it is.
    std::fs::write(home.path("breaks.csv"), "a,b\n1,\"x\r\ny\"\n").unwrap();
    let breaks = call(&b, "openFile", json!({ "path": home.path("breaks.csv") }));
    assert_eq!(breaks["build"]["meta"]["returns"], json!([[1, 1, "x\r\ny"]]));
    assert_eq!(breaks["build"]["meta"]["crlf"], false);
    // A .tsv reads as a table too.
    std::fs::write(home.path("t.tsv"), "a\tb\n1\t2\n").unwrap();
    let tsv = call(&b, "openFile", json!({ "path": home.path("t.tsv") }));
    assert_eq!(tsv["build"]["meta"]["delimiter"], "\t");

    // An extension a plugin reads in the view: its bytes, its name and where it is.
    std::fs::write(home.path("notes.org"), "* Heading").unwrap();
    let org = call(&b, "openFile", json!({ "path": home.path("notes.org"), "extensions": ["org"] }));
    assert_eq!(org["build"], json!({ "kind": "file", "name": "notes.org", "source": home.path("notes.org"), "base64": "KiBIZWFkaW5n" }));
    // Without the plugin, Noter does not read it.
    let unknown = call(&b, "openFile", json!({ "path": home.path("notes.org") }));
    assert_eq!(unknown["doc"], Value::Null);
    // The open panel offers the plugin's extension.
    host.take_calls();
    call(&b, "openFiles", json!({ "extensions": [".org"] }));
    assert!(host.take_calls()[0].args["allowedFileTypes"].as_str().unwrap().contains("*.org"));
}

/// A disk that stops answering while the note's file is read for its stamp: here a pipe in the file's
/// place, which answers only when the test writes to it. Meanwhile the note is saved again over the file.
#[cfg(unix)]
#[test]
fn a_save_that_hung_leaves_what_was_saved_over_its_file_since() {
    use std::io::Write;
    let home = Home::new("hung");
    let (b, _) = home.backend();
    let path = home.path("N.noter.html");
    let made = std::process::Command::new("mkfifo").arg(&path).status().unwrap();
    assert!(made.success());
    let mut disk = std::fs::OpenOptions::new().read(true).write(true).open(&path).unwrap();
    std::thread::scope(|scope| {
        let older = scope.spawn(|| call(&b, "saveFile", json!({ "html": "OLDER", "path": path, "seen": filewrite::stamp(b"x") })));
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert!(!older.is_finished(), "it waits for the disk");
        std::fs::remove_file(&path).unwrap();
        let newer = call(&b, "saveFileAs", json!({ "html": "NEWER", "directory": home.dir, "filename": "N", "overwrite": true }));
        assert_eq!(newer["path"], json!(path));
        disk.write_all(b"x").unwrap();
        drop(disk);
        assert_eq!(older.join().unwrap(), json!({ "cancelled": true, "path": null, "message": filewrite::OVERTAKEN, "overtaken": true }));
    });
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "NEWER");
}

#[test]
fn two_notes_saved_at_once_under_one_name_are_both_answered() {
    let home = Home::new("two");
    let (b, _) = home.backend();
    for (free, round) in [true, false].into_iter().flat_map(|free| (0..200).map(move |round| (free, round))) {
        let dir = home.path(&format!("{free}{round}"));
        std::fs::create_dir_all(&dir).unwrap();
        let answers: Vec<Value> = std::thread::scope(|scope| {
            let save = |n: usize| call(&b, "saveFileAs", json!({ "html": format!("note {n}"), "directory": dir, "filename": "N", "free": free }));
            let runs: Vec<_> = (0..2).map(|n| scope.spawn(move || save(n))).collect();
            runs.into_iter().map(|run| run.join().unwrap()).collect()
        });
        let written = answers.iter().filter(|answer| answer["cancelled"] == json!(false)).count();
        let asked = answers.iter().filter(|answer| answer.get("taken").is_some()).count();
        assert_eq!((written, asked), if free { (2, 0) } else { (1, 1) }, "{answers:?}");
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), written);
    }
}
