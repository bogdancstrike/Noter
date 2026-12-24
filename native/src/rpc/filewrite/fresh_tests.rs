//! A name that is taken is never written over, however the writes meet.

use super::*;
use crate::rpc::wp3::tools::scratch_dir;

struct Folder(String);

impl Folder {
    fn new() -> Folder {
        Folder(scratch_dir("noter-fresh-").unwrap())
    }
    fn path(&self, name: &str) -> String {
        join(&self.0, name)
    }
    fn put(&self, name: &str, text: &str) -> String {
        std::fs::write(self.path(name), text).unwrap();
        self.path(name)
    }
    fn names(&self) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(&self.0).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        names
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn read(path: &str) -> String {
    std::fs::read_to_string(path).unwrap()
}

#[test]
fn a_second_write_to_a_name_is_refused_unless_it_may_replace() {
    let dir = Folder::new();
    let path = dir.path("a.md");
    assert_eq!(write(&path, b"one", Existing::Refuse), Ok(Written::Done));
    assert_eq!(write(&path, b"two", Existing::Refuse), Ok(Written::Taken));
    assert_eq!((read(&path).as_str(), dir.names().len()), ("one", 1));
    assert_eq!(write(&path, b"two", Existing::Replace), Ok(Written::Done));
    assert_eq!(read(&path), "two");
}

#[test]
fn a_name_taken_while_the_content_was_written_is_not_replaced() {
    // The moment between looking and moving: whichever way the disk lets it be moved.
    let dir = Folder::new();
    let ways: [(&str, fn(&Path, &Path) -> io::Result<Option<Written>>); 2] = [("rename", move_free), ("link", link_free)];
    for (way, move_it) in ways {
        let from = dir.put("new.tmp", "new");
        let to = dir.put("a.md", "other's");
        assert_eq!(move_it(Path::new(&from), Path::new(&to)).unwrap(), Some(Written::Taken), "{way}");
        assert_eq!((read(&from).as_str(), read(&to).as_str()), ("new", "other's"), "{way}");
        std::fs::remove_file(&to).unwrap();
        assert_eq!(move_it(Path::new(&from), Path::new(&to)).unwrap(), Some(Written::Done), "{way}");
        assert_eq!((dir.names(), read(&to)), (vec!["a.md".to_string()], "new".to_string()), "{way}");
    }
    // A disk without links either.
    let path = dir.path("a.md");
    assert_eq!(create_new(Path::new(&path), &|file| io::Write::write_all(file, b"x")).unwrap(), Written::Taken);
    assert_eq!(read(&path), "new");
    let failed = create_new(Path::new(&dir.path("b.md")), &|_| Err(io::ErrorKind::StorageFull.into()));
    assert!(failed.is_err() && dir.names() == ["a.md"], "half a file is not left");
    // A folder has no second name: the caller looks, then moves.
    std::fs::create_dir(dir.path("sub")).unwrap();
    assert_eq!(link_free(Path::new(&dir.path("sub")), Path::new(&dir.path("sub 2"))).unwrap(), None);
}

#[test]
fn a_link_that_leads_nowhere_has_its_name() {
    let dir = Folder::new();
    std::os::unix::fs::symlink(dir.path("gone.md"), dir.path("a.md")).unwrap();
    assert_eq!(write(&dir.path("a.md"), b"x", Existing::Refuse), Ok(Written::Taken));
    assert_eq!(free_name(&dir.0, "a", ".md"), "a 2.md");
}

#[test]
fn eight_writers_of_one_name_make_eight_files() {
    let dir = Folder::new();
    std::thread::scope(|scope| {
        for n in 0..8 {
            let dir = &dir;
            scope.spawn(move || write_free(&dir.0, "Name", ".md", format!("{n}").as_bytes()).unwrap());
        }
    });
    let mut texts: Vec<String> = dir.names().iter().map(|name| read(&dir.path(name))).collect();
    texts.sort();
    assert_eq!(texts, (0..8).map(|n| n.to_string()).collect::<Vec<_>>());
    assert_eq!(dir.names()[..2], ["Name 2.md", "Name 3.md"]);
    assert_eq!(make_new_folder(&dir.0, "Name").unwrap(), dir.path("Name"));
    assert_eq!(make_new_folder(&dir.0, "Name").unwrap(), dir.path("Name 2"));
}

#[test]
fn a_rename_never_replaces_another_file() {
    let dir = Folder::new();
    let (lower, upper) = (dir.put("note.md", "lower"), dir.path("Note.md"));
    if is_taken(&upper) {
        // The disk does not tell them apart: one file, renamed.
        assert_eq!(rename_new(&lower, &upper), Ok(Written::Done));
        return assert_eq!(dir.names(), ["Note.md"]);
    }
    dir.put("Note.md", "UPPER");
    assert_eq!(rename_new(&lower, &upper), Ok(Written::Taken));
    assert_eq!((read(&lower).as_str(), read(&upper).as_str()), ("lower", "UPPER"));
    // Two names of one file are still two names.
    std::fs::hard_link(&lower, dir.path("same.md")).unwrap();
    assert_eq!(rename_new(&lower, &dir.path("same.md")), Ok(Written::Taken));
    std::fs::create_dir(dir.path("a")).unwrap();
    std::fs::create_dir(dir.path("b")).unwrap();
    assert_eq!(rename_new(&dir.path("a"), &dir.path("b")), Ok(Written::Taken));
    assert_eq!(rename_new(&dir.path("a"), &dir.path("c")), Ok(Written::Done));
}

#[test]
fn a_file_reached_by_two_ways_is_one_file() {
    // What a change of case only is on a disk that does not tell the two apart.
    let dir = Folder::new();
    std::fs::create_dir(dir.path("a")).unwrap();
    std::os::unix::fs::symlink(dir.path("a"), dir.path("b")).unwrap();
    dir.put("a/n.md", "x");
    assert_eq!(rename_new(&dir.path("a/n.md"), &dir.path("b/n.md")), Ok(Written::Done));
    assert_eq!(read(&dir.path("a/n.md")), "x");
}
