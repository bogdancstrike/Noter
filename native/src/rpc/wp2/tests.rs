//! What the replayed parity cases (tests/rpc_replay) cannot reach:
//! concurrent writes, the Trash's failures, a missing sample, the
//! helpers' corners.

use super::session::{normalize_session, prune_session};
use super::*;
use crate::rpc::{Backend, Config, Host, RecordingHost};
use serde_json::{json, Value};
use std::sync::Arc;

struct Home {
    dir: String,
}

impl Home {
    fn new(tag: &str) -> Home {
        let dir = std::env::temp_dir().join(format!("noter-wp2-{tag}-{}-{:?}", std::process::id(), std::thread::current().id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Home { dir: crate::rpc::jsfs::from_os(&dir) }
    }
    fn backend_with(&self, host: Box<dyn Host>) -> Backend {
        let config = Config { home: self.dir.clone(), cwd: self.dir.clone(), user_name: "ada".into(), argv: vec![] };
        Backend::new(config, host)
    }
    fn backend(&self) -> (Backend, Arc<RecordingHost>) {
        let host = Arc::new(RecordingHost::new("light", true));
        (self.backend_with(Box::new(host.clone())), host)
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

const DOC: &str = r#"{"version":3,"title":"Alpha","pages":[{"id":"p1","title":"One","blocks":[{"kind":"paragraph","id":"b1","html":"hi"}]}]}"#;

#[test]
fn concurrent_saves_of_one_draft_never_leave_half_a_file() {
    let home = Home::new("concurrent");
    let (b, _) = home.backend();
    let b = Arc::new(b);
    let doc: Value = serde_json::from_str(DOC).unwrap();
    let threads: Vec<_> = (0..8)
        .map(|n| {
            let b = b.clone();
            let mut doc = doc.clone();
            doc["title"] = Value::from(format!("version {n} {}", "x".repeat(200_000)));
            std::thread::spawn(move || {
                for _ in 0..10 {
                    let answer = call(&b, "saveDraft", json!({ "key": "same", "path": null, "format": "noter", "doc": doc }));
                    assert_eq!(answer["ok"], true);
                }
            })
        })
        .collect();
    for thread in threads {
        thread.join().unwrap();
    }
    let drafts = call(&b, "listDrafts", json!({}));
    let list = drafts["files"].as_array().unwrap();
    assert_eq!(list.len(), 1);
    let draft: Value = serde_json::from_str(list[0].as_str().unwrap()).unwrap();
    assert!(draft["doc"]["title"].as_str().unwrap().starts_with("version "));
    assert!(!std::path::Path::new(&home.path("Noter/drafts/same.json.tmp")).exists());
}

#[test]
fn draft_files_keep_the_order_the_view_sent() {
    let home = Home::new("order");
    let (b, _) = home.backend();
    b.dispatch("saveDraft", r#"{"key":"k","path":null,"format":"noter","doc":{"title":"T","pages":[],"version":3,"2":"two","1":"one","n":1e21,"m":0.1}}"#).unwrap();
    let text = std::fs::read_to_string(home.path("Noter/drafts/k.json")).unwrap();
    let cut = text.rfind(",\"savedAt\"").unwrap();
    assert_eq!(&text[..cut], r#"{"key":"k","path":null,"format":"noter","doc":{"1":"one","2":"two","title":"T","pages":[],"version":3,"n":1e+21,"m":0.1}"#);
    assert!(text[cut..].starts_with(r#","savedAt":"20"#) && text.ends_with("Z\"}"));
}

#[cfg(unix)]
#[test]
fn the_trash_says_why_it_failed() {
    let dir = Home::new("trash");
    let file = dir.path("old.md");
    std::fs::write(&file, "x").unwrap();
    assert_eq!(vaultops::gio_trash_with("/no/such/gio", &file), Err("No Trash is available here (gio was not found), so nothing was deleted.".into()));
    // A stand-in for gio that fails, with and without a reason on stderr.
    let script = dir.path("fake-gio");
    std::fs::write(&script, "#!/bin/sh\necho 'Trash is full' >&2\nexit 1\n").unwrap();
    std::fs::set_permissions(&script, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    assert_eq!(vaultops::gio_trash_with(&script, &file), Err("Could not move old.md to the Trash: Trash is full.".into()));
    std::fs::write(&script, "#!/bin/sh\nexit 2\n").unwrap();
    assert_eq!(vaultops::gio_trash_with(&script, &file), Err("Could not move old.md to the Trash.".into()));
    std::fs::write(&script, "#!/bin/sh\n[ \"$1 $2\" = 'trash --' ] && rm -- \"$3\"\n").unwrap();
    assert_eq!(vaultops::gio_trash_with(&script, &file), Ok(()));
    assert!(!std::path::Path::new(&file).exists());
}

/// A host whose Trash refuses, as the desktop's does when gio fails.
struct NoTrash;
impl Host for NoTrash {
    fn open_dialog(&self, _: &crate::rpc::OpenDialog) -> Vec<String> {
        vec![]
    }
    fn message_box(&self, _: &crate::rpc::MessageBox) -> usize {
        0
    }
    fn set_title(&self, _: &str) {}
    fn native_frame(&self) -> bool {
        true
    }
    fn system_scheme(&self) -> String {
        "light".into()
    }
    fn send(&self, _: &str, _: Value) {}
    fn move_to_trash(&self, path: &str) -> Result<(), String> {
        Err(format!("Could not move {} to the Trash: Trash is full.", crate::rpc::jsfs::basename(path)))
    }
}

#[test]
fn a_refused_trash_leaves_the_file_and_says_so() {
    let home = Home::new("refused");
    let b = home.backend_with(Box::new(NoTrash));
    std::fs::create_dir_all(home.path("Noter")).unwrap();
    std::fs::write(home.path("Noter/a.md"), "x").unwrap();
    let answer = call(&b, "vaultTrash", json!({ "path": home.path("Noter/a.md") }));
    assert_eq!(answer, json!({ "ok": false, "message": "Could not move a.md to the Trash: Trash is full." }));
    assert!(std::path::Path::new(&home.path("Noter/a.md")).exists());
}

#[test]
fn a_new_note_needs_its_page_from_the_view() {
    let home = Home::new("create");
    let (b, _) = home.backend();
    let folder = home.path("Noter");
    let answer = call(&b, "vaultCreate", json!({ "folder": folder, "kind": "note", "name": "x" }));
    assert_eq!(answer["path"], Value::Null);
    assert!(answer["message"].as_str().unwrap().contains("page is missing"));
    let made = call(&b, "vaultCreate", json!({ "folder": folder, "kind": "note", "name": "x", "html": "<p>page</p>" }));
    assert_eq!(made, json!({ "path": home.path("Noter/x.noter.html"), "message": "Created x.noter.html" }));
}

#[test]
fn a_move_onto_a_name_taken_is_refused_unless_both_are_kept() {
    let home = Home::new("keepboth");
    let (b, _) = home.backend();
    for dir in ["Noter/a", "Noter/b", "Noter/b/d", "Noter/a/d"] {
        std::fs::create_dir_all(home.path(dir)).unwrap();
    }
    std::fs::write(home.path("Noter/a/x.noter.html"), "new").unwrap();
    std::fs::write(home.path("Noter/b/x.noter.html"), "old").unwrap();
    let refused = call(&b, "vaultMove", json!({ "path": home.path("Noter/a/x.noter.html"), "folder": home.path("Noter/b") }));
    assert_eq!(refused, json!({ "path": null, "message": "b already has something called x.noter.html." }));
    let kept = call(&b, "vaultMove", json!({ "path": home.path("Noter/a/x.noter.html"), "folder": home.path("Noter/b"), "keepBoth": true }));
    assert_eq!(kept["path"], json!(home.path("Noter/b/x 2.noter.html")));
    assert_eq!(std::fs::read_to_string(home.path("Noter/b/x.noter.html")).unwrap(), "old");
    assert_eq!(std::fs::read_to_string(home.path("Noter/b/x 2.noter.html")).unwrap(), "new");
    // A folder keeps both as "d 2".
    let folder = call(&b, "vaultMove", json!({ "path": home.path("Noter/a/d"), "folder": home.path("Noter/b"), "keepBoth": true }));
    assert_eq!(folder["path"], json!(home.path("Noter/b/d 2")));
    // Never into itself, whatever is asked.
    let into_itself = call(&b, "vaultMove", json!({ "path": home.path("Noter/b"), "folder": home.path("Noter/b/d"), "keepBoth": true }));
    assert_eq!(into_itself["message"], json!("A folder cannot go inside itself."));
}

/// A disk that tells upper and lower case apart: two files.
#[cfg(target_os = "linux")]
#[test]
fn a_change_of_case_never_replaces_another_file() {
    let home = Home::new("case");
    let (b, _) = home.backend();
    std::fs::create_dir_all(home.path("Noter")).unwrap();
    std::fs::write(home.path("Noter/README.md"), "UPPER").unwrap();
    std::fs::write(home.path("Noter/readme.md"), "lower").unwrap();
    let answer = call(&b, "vaultRename", json!({ "path": home.path("Noter/README.md"), "name": "readme.md" }));
    assert_eq!(answer, json!({ "path": null, "message": "readme.md already exists there." }));
    assert_eq!(std::fs::read_to_string(home.path("Noter/readme.md")).unwrap(), "lower");
    std::fs::remove_file(home.path("Noter/readme.md")).unwrap();
    let answer = call(&b, "vaultRename", json!({ "path": home.path("Noter/README.md"), "name": "readme.md" }));
    assert_eq!(answer["path"], json!(home.path("Noter/readme.md")));
}

#[test]
fn names_are_made_safe_as_the_explorer_makes_them() {
    assert_eq!(vaultops::safe_file_name(" ..a/b:c? "), "a-b-c-");
    assert_eq!(vaultops::safe_file_name("..."), "");
    assert_eq!(vaultops::safe_file_name("a\u{3000}\u{a0} b.\u{2003}"), "a b");
    assert_eq!(vaultops::safe_file_name("-x [1] #2 ^3"), "x -1- -2 -3");
    assert_eq!(templates::template_file_name("  a:b??c  "), "a b c.noter.html");
    assert_eq!(templates::template_file_name(" \t "), "Template.noter.html");
    assert!(vaultops::inside("/", "/v", "/v/a"));
    assert!(vaultops::inside("/", "/v", "/v"));
    assert!(!vaultops::inside("/", "/v", "/vault"));
    assert!(!vaultops::inside("/", "/v", "/v/..x"));
    assert!(!vaultops::inside("/", "/v", "/v/c:x"));
    assert!(vaultops::inside("/", "/", "/anything"));
    assert!(vaultops::inside("/home", "v", "/home/v/a"));
}

#[test]
fn layouts_follow_their_tabs() {
    let raw = parse_js(r#"{"active":2,"tabs":[{"path":"/a"},{"path":"/gone"},{"path":"/b"}],"layout":{"root":{"direction":"row","ratio":2,"a":{"tab":0},"b":{"direction":"column","a":{"tab":1},"b":{"tab":2,"pageId":"p"}}},"active":2}}"#).unwrap();
    let session = normalize_session(&raw);
    assert_eq!(session.tabs.len(), 3);
    let (pruned, missing) = prune_session(&session, &|path| path != "/gone", &|_| false);
    assert_eq!(missing, ["/gone"]);
    assert_eq!(pruned.active, 1);
    let layout = to_value(&pruned.to_j())["layout"].clone();
    assert_eq!(layout, json!({ "root": { "direction": "row", "ratio": 0.9, "a": { "tab": 0, "pageId": null }, "b": { "tab": 1, "pageId": "p" } }, "active": 1 }));
    // One pane left is no split.
    let (alone, _) = prune_session(&session, &|path| path == "/a", &|_| false);
    assert_eq!(alone.layout, None);
}

#[test]
fn iso_times_as_javascript_writes_them() {
    assert_eq!(iso_time(0), "1970-01-01T00:00:00.000Z");
    assert_eq!(iso_time(1_766_224_245_123), "2025-12-20T09:50:45.123Z");
    assert_eq!(iso_time(951_782_400_000), "2000-02-29T00:00:00.000Z");
    assert!(iso_now().starts_with("20"));
}

#[test]
fn json_errors_as_javascriptcore_words_them() {
    assert_eq!(json_error(""), "JSON Parse error: Unexpected EOF");
    assert_eq!(json_error("  nope!"), "JSON Parse error: Unexpected identifier \"nope\"");
    assert_eq!(json_error("<html>"), "JSON Parse error: Unrecognized token '<'");
    assert_eq!(json_error("{} x"), "JSON Parse error: Unable to parse JSON string");
}

#[test]
fn pretty_json_as_json_stringify_writes_it() {
    let value = parse_js(r#"{"a":[],"b":{},"c":[1,{"d":"e\n"}],"f":0.5}"#).unwrap();
    assert_eq!(stringify_pretty(&value), "{\n  \"a\": [],\n  \"b\": {},\n  \"c\": [\n    1,\n    {\n      \"d\": \"e\\n\"\n    }\n  ],\n  \"f\": 0.5\n}");
}

#[test]
fn the_sample_is_looked_for_where_each_build_puts_it() {
    let found = sample::sample_candidates("/work", Some("/opt/noter/noter-tauri"));
    assert_eq!(found[0], "/work/examples/sample.noter.html");
    assert!(found.contains(&"/opt/noter/examples/sample.noter.html".to_string()));
    assert!(found.contains(&"/examples/sample.noter.html".to_string()) || found.iter().any(|p| p.ends_with("/examples/sample.noter.html")));
    // None there: the request says so, and nothing is marked seen.
    let home = Home::new("sample");
    let (b, host) = home.backend();
    if sample::sample_path(&b).is_none() {
        assert_eq!(call(&b, "openSample", json!({})), json!({ "cancelled": true, "path": null, "doc": null, "message": "No sample is bundled." }));
        assert!(host.take_calls().is_empty());
    }
}

#[test]
fn templates_and_workspaces_refuse_what_they_should() {
    let home = Home::new("refuse");
    let (b, _) = home.backend();
    let answer = call(&b, "readTemplate", json!({ "path": home.path("Noter/templates-not/x.noter.html") }));
    assert_eq!(answer["message"], "That file is not in the templates folder.");
    let saved = call(&b, "saveTemplate", json!({ "name": "x", "doc": {} }));
    assert_eq!(saved["path"], Value::Null);
    // A template of that name is not replaced unasked.
    let save = |html: &str, more: Value| {
        let mut params = json!({ "name": "Weekly", "doc": {}, "html": html });
        params.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        call(&b, "saveTemplate", params)
    };
    let file = home.path("Noter/templates/Weekly.noter.html");
    assert_eq!(save("one", json!({}))["path"], json!(file));
    let refused = save("two", json!({}));
    assert_eq!((&refused["path"], &refused["message"]), (&Value::Null, &json!("“Weekly.noter.html” already exists in that folder.")));
    assert_eq!(refused["taken"], json!({ "directory": home.path("Noter/templates"), "name": "Weekly.noter.html", "free": "Weekly 2.noter.html" }));
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "one");
    assert_eq!(save("three", json!({ "overwrite": true }))["path"], json!(file));
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "three");
    assert!(session::workspace_file_name(" a/b.JSON ").unwrap() == "b.noter-workspace");
    assert!(session::workspace_file_name(".noter-workspace").is_err());
    let open = call(&b, "openWorkspace", json!({ "path": home.path("none.noter-workspace") }));
    assert_eq!(open["message"], format!("Could not read none.noter-workspace: ENOENT: no such file or directory, open '{}'", home.path("none.noter-workspace")));
}
