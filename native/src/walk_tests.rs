//! Unit tests of the folder walk (`cargo test`); `src/bun/vault.native.test.ts`
//! holds the walks built on it to the script ones.
use super::*;
use std::fs;
use std::path::PathBuf;

struct Temp(PathBuf);

impl Temp {
    fn new(tag: &str) -> Temp {
        let path = std::env::temp_dir().join(format!("noter-walk-{tag}-{}-{:?}", std::process::id(), std::thread::current().id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        Temp(path)
    }
    fn file(&self, rel: &str) {
        let path = self.0.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "x").unwrap();
    }
    fn dir(&self, rel: &str) {
        fs::create_dir_all(self.0.join(rel)).unwrap();
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            // Give back any folder a test locked, so it can be removed.
            for entry in walk_all(&self.0) {
                let _ = fs::set_permissions(&entry, fs::Permissions::from_mode(0o755));
            }
        }
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[cfg(unix)]
fn walk_all(path: &Path) -> Vec<PathBuf> {
    let mut out = vec![path.to_path_buf()];
    if let Ok(reader) = fs::read_dir(path) {
        for entry in reader.flatten() {
            if entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
                let _ = fs::set_permissions(entry.path(), {
                    use std::os::unix::fs::PermissionsExt;
                    fs::Permissions::from_mode(0o755)
                });
                out.extend(walk_all(&entry.path()));
            }
        }
    }
    out
}

fn names(dir: &Dir) -> Vec<String> {
    let mut out: Vec<String> = dir.entries.iter().map(|entry| entry.name.clone()).collect();
    out.sort();
    out
}

fn entry<'a>(dir: &'a Dir, name: &str) -> &'a Entry {
    dir.entries.iter().find(|entry| entry.name == name).unwrap_or_else(|| panic!("no entry {name}"))
}

#[test]
fn hidden_entries_and_tool_folders_are_left_out() {
    assert!(skipped(".obsidian") && skipped(".git") && skipped(".x.md") && skipped("node_modules") && skipped("__pycache__"));
    assert!(!skipped("notes") && !skipped("a.md") && !skipped("node_modules2"));
    let temp = Temp::new("skip");
    temp.file(".obsidian/app.json");
    temp.file("node_modules/x.md");
    temp.file("__pycache__/y.md");
    temp.file(".hidden.md");
    temp.file("a.md");
    temp.dir("Folder");
    let dirs = scan(&temp.0, MODE_ALL);
    assert_eq!(dirs.len(), 2, "the root and Folder only");
    assert_eq!(names(&dirs[0]), ["Folder", "a.md"]);
}

#[test]
fn the_explorer_files_are_known_by_their_endings_in_any_case() {
    for name in ["a.noter.html", "A.NOTER.HTML", "b.noter.json", "c.md", "C.MD", "d.markdown", "e.canvas", "E.Canvas"] {
        assert!(listed_file(name), "{name}");
    }
    for name in ["a.html", "md", "x.mdx", "y.txt", "z.png", "noter.html", ""] {
        assert!(!listed_file(name), "{name}");
    }
}

#[test]
fn every_entry_is_stated_in_mode_all_and_only_listed_ones_in_mode_list() {
    let temp = Temp::new("modes");
    temp.file("a.md");
    temp.file("b.txt");
    temp.file("c.png");
    temp.dir("sub");
    let all = scan(&temp.0, MODE_ALL);
    assert_eq!(entry(&all[0], "b.txt").stat, STAT_FILE);
    assert_eq!(entry(&all[0], "c.png").stat, STAT_FILE);
    assert!(entry(&all[0], "a.md").mtime > 1e12, "an mtime in milliseconds");
    let list = scan(&temp.0, MODE_LIST);
    assert_eq!(entry(&list[0], "a.md").stat, STAT_FILE);
    assert_eq!(entry(&list[0], "b.txt").stat, STAT_NONE);
    assert_eq!(entry(&list[0], "c.png").stat, STAT_NONE);
    let sub = entry(&list[0], "sub");
    assert_eq!((sub.kind, sub.stat), (TYPE_DIR, STAT_DIR));
    assert_eq!(sub.child, 1);
}

#[test]
fn many_entries_in_one_folder_are_all_stated() {
    let temp = Temp::new("many");
    for i in 0..500 {
        temp.file(&format!("n{i}.md"));
    }
    for i in 0..20 {
        temp.dir(&format!("d{i}"));
    }
    let dirs = scan(&temp.0, MODE_LIST);
    assert_eq!(dirs.len(), 21);
    assert_eq!(dirs[0].entries.len(), 520);
    assert!(dirs[0].entries.iter().all(|entry| entry.stat != STAT_NONE));
    let mut children: Vec<i32> = dirs[0].entries.iter().filter(|entry| entry.stat == STAT_DIR).map(|entry| entry.child).collect();
    children.sort();
    assert_eq!(children, (1..=20).collect::<Vec<i32>>());
}

#[test]
fn an_empty_folder_and_a_missing_root() {
    let temp = Temp::new("empty");
    let dirs = scan(&temp.0, MODE_ALL);
    assert_eq!(dirs.len(), 1);
    assert!(dirs[0].listed && dirs[0].entries.is_empty());
    assert!(scan(&temp.0.join("nope"), MODE_ALL).is_empty());
}

#[cfg(unix)]
#[test]
fn links_are_followed_and_a_loop_reads_each_real_folder_once() {
    use std::os::unix::fs::symlink;
    let temp = Temp::new("links");
    temp.file("a/b/note.md");
    symlink(temp.0.join("a"), temp.0.join("a/b/up")).unwrap(); // back up the tree
    symlink(temp.0.join("a/b/note.md"), temp.0.join("linked.md")).unwrap();
    symlink(temp.0.join("gone"), temp.0.join("dangling.md")).unwrap();
    symlink(temp.0.join("a"), temp.0.join("again")).unwrap();
    let dirs = scan(&temp.0, MODE_LIST);
    assert_eq!(dirs.len(), 3, "root, a, a/b: each once");
    let linked = entry(&dirs[0], "linked.md");
    assert_eq!((linked.kind, linked.stat), (TYPE_LINK, STAT_FILE));
    let dangling = entry(&dirs[0], "dangling.md");
    assert_eq!((dangling.kind, dangling.stat, dangling.child), (TYPE_LINK, STAT_NONE, -1));
    let a = entry(&dirs[0], "a");
    let again = entry(&dirs[0], "again");
    assert_eq!((again.kind, again.stat), (TYPE_LINK, STAT_DIR));
    assert_eq!(a.child, again.child, "a link names the folder it points at");
    let b = &dirs[entry(&dirs[a.child as usize], "b").child as usize];
    assert_eq!(entry(b, "up").child, a.child, "the loop ends at a folder already read");
}

#[cfg(unix)]
#[test]
fn an_unreadable_folder_is_there_but_not_listed() {
    use std::os::unix::fs::PermissionsExt;
    let temp = Temp::new("locked");
    temp.file("locked/inside.md");
    fs::set_permissions(temp.0.join("locked"), fs::Permissions::from_mode(0o000)).unwrap();
    if fs::read_dir(temp.0.join("locked")).is_ok() {
        return; // running as root: nothing is unreadable
    }
    let dirs = scan(&temp.0, MODE_ALL);
    let locked = entry(&dirs[0], "locked");
    assert_eq!(locked.stat, STAT_DIR);
    let inner = &dirs[locked.child as usize];
    assert!(!inner.listed && inner.entries.is_empty());
}

#[test]
fn a_deep_tree_is_read_whole() {
    let temp = Temp::new("deep");
    let mut rel = String::new();
    for depth in 0..60 {
        rel.push_str(&format!("level{depth}/"));
    }
    temp.file(&format!("{rel}bottom.md"));
    let dirs = scan(&temp.0, MODE_ALL);
    assert_eq!(dirs.len(), 61);
    assert!(dirs.iter().any(|dir| dir.entries.iter().any(|entry| entry.name == "bottom.md")));
}

/// The weights the collator gives printable ASCII (en): what `vault.ts` hands over.
fn en_ranks() -> Vec<u8> {
    let order = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789AaBbCcDdEeFfGgHhIiJjKkLlMmNnOoPpQqRrSsTtUuVvWwXxYyZz";
    let mut ranks = vec![0u8; 128];
    let mut rank = 0u8;
    let mut last: Option<u8> = None;
    for byte in order.bytes() {
        // Upper and lower case weigh the same.
        let same = matches!(last, Some(prev) if prev.is_ascii_uppercase() && byte == prev.to_ascii_lowercase());
        if !same {
            rank += 1;
        }
        ranks[byte as usize] = rank;
        last = Some(byte);
    }
    ranks
}

fn sorted(names: &[&str]) -> Vec<String> {
    let order = sort_order(names, &en_ranks()).expect("sortable");
    order.into_iter().map(|at| names[at as usize].to_owned()).collect()
}

#[test]
fn names_sort_as_the_collator_sorts_them() {
    use std::cmp::Ordering::*;
    let ranks = en_ranks();
    assert_eq!(compare_names("a", "A", &ranks), Equal);
    assert_eq!(compare_names("file01", "file1", &ranks), Equal);
    assert_eq!(compare_names("x9", "x10", &ranks), Less);
    assert_eq!(compare_names("a1", "a-", &ranks), Greater);
    assert_eq!(compare_names("a 1", "a1", &ranks), Less);
    assert_eq!(compare_names("1.5", "1.10", &ranks), Less);
    assert_eq!(compare_names("", "a", &ranks), Less);
    assert_eq!(compare_names("0", "00", &ranks), Equal);
    assert_eq!(compare_names("0", "a", &ranks), Less);
    assert_eq!(compare_names("_a", "a", &ranks), Less);
    assert_eq!(
        sorted(&["item 10.md", "Item 2.md", "item 1.md", "B", "a", "A", "_x", "10", "9"]),
        ["_x", "9", "10", "a", "A", "B", "item 1.md", "Item 2.md", "item 10.md"],
    );
}

#[test]
fn a_name_outside_printable_ascii_is_left_to_javascript() {
    let ranks = en_ranks();
    assert!(sortable("Plain name-1.md", &ranks));
    assert!(!sortable("café.md", &ranks));
    assert!(!sortable("tab\there", &ranks));
    assert!(!sortable(&"9".repeat(31), &ranks));
    assert!(sortable(&"9".repeat(30), &ranks));
    assert!(sort_order(&["a", "é"], &ranks).is_none());
    assert!(!sortable("a", &[0u8; 128]));
}
