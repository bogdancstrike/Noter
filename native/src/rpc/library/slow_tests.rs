//! Patterns that backtrack without an end, and files that cannot be read, across a library.

use super::tests::{call, Home};
use super::*;
use std::sync::atomic::AtomicBool;

/// Holds a look-ahead, so the engine that backtracks runs it; on "aaaa…!" it never ends by itself.
const ENDLESS: &str = "(?:(?=a)a+)+$";
const NOTES: usize = 1000;

fn library_of_a(tag: &str) -> Home {
    let home = Home::new(tag);
    for i in 0..NOTES {
        home.write(&format!("Noter/n{i}.md"), &format!("zebra {i}\n\n{}!\n", "a".repeat(200)));
    }
    home
}

fn search(b: &Backend, query: &str) -> Value {
    call(b, "searchLibrary", json!({ "query": query, "options": { "regex": true }, "exclude": [] }))
}

fn count(answer: &Value, key: &str) -> usize {
    answer[key].as_array().map_or(0, Vec::len)
}

#[test]
fn a_slow_pattern_ends_and_other_requests_are_answered_meanwhile() {
    let home = library_of_a("slow");
    let b = home.backend();
    assert_eq!(count(&search(&b, "zebra 7$"), "rows"), 1);
    let ended = AtomicBool::new(false);
    std::thread::scope(|scope| {
        let slow = scope.spawn(|| {
            let answer = search(&b, ENDLESS);
            ended.store(true, Ordering::SeqCst);
            answer
        });
        std::thread::sleep(Duration::from_millis(100));
        for _ in 0..3 {
            let pages = call(&b, "workspacePages", json!({ "refs": [] }));
            assert_eq!(count(&pages, "pages"), NOTES);
        }
        assert!(!ended.load(Ordering::SeqCst), "answered while the search ran");
        let answer = slow.join().expect("it ends");
        assert_eq!(count(&answer, "gaveUp"), NOTES, "each note given up on is named");
    });
}

#[test]
fn a_newer_search_ends_an_older_one() {
    let home = library_of_a("stale");
    let b = home.backend();
    search(&b, "zebra");
    std::thread::scope(|scope| {
        let old = scope.spawn(|| search(&b, ENDLESS));
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(search(&b, "zebra 7$")["matchCount"], 1);
        let looked = count(&old.join().expect("it ends"), "gaveUp");
        assert!(looked < NOTES, "it stopped after {looked} notes");
    });
}

#[test]
fn replace_leaves_out_a_note_it_could_not_search_to_the_end() {
    let home = Home::new("slow-replace");
    home.write("Noter/slow.md", &format!("aab {}!\n", "a".repeat(200)));
    home.write("Noter/quick.md", "aab\n");
    let b = home.backend();
    let plan = |query: &str| call(&b, "planReplaceInFiles", json!({ "spec": { "query": query, "options": { "regex": true }, "replacement": "x" }, "exclude": [] }))["$plan"].clone();
    let part = plan("(?:(?=a)a+)+(?=b|$)");
    assert_eq!(count(&part, "sources"), 1, "{part}");
    assert_eq!(part["sources"][0]["path"], home.path("Noter/quick.md"));
    assert_eq!(part["gaveUp"], json!([home.path("Noter/slow.md")]));
    assert!(plan("aab").get("gaveUp").is_none());
}

#[cfg(unix)]
#[test]
fn files_that_cannot_be_read_are_named() {
    use std::os::unix::fs::PermissionsExt;
    let home = Home::new("unread");
    home.write("Noter/good.md", "zebra\n");
    home.write("Noter/closed.md", "zebra\n");
    let closed = home.path("Noter/closed.md");
    std::fs::set_permissions(&closed, std::fs::Permissions::from_mode(0o000)).unwrap();
    if std::fs::read(&closed).is_ok() {
        return; // root reads everything
    }
    let b = home.backend();
    let answer = search(&b, "zebra");
    assert_eq!((count(&answer, "rows"), &answer["unread"]), (1, &json!([closed])));
    let masked = call(&b, "searchLibrary", json!({ "query": "zebra", "options": {}, "exclude": [], "mask": { "include": ["g*.md"], "exclude": [] } }));
    assert!(masked.get("unread").is_none(), "only what the search is over");
    std::fs::set_permissions(&closed, std::fs::Permissions::from_mode(0o644)).unwrap();
    assert!(search(&b, "zebra").get("unread").is_none());
}
