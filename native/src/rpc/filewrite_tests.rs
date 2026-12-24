//! What a write keeps, what a failed one leaves, and what nobody sees of it.

use super::*;
use std::fs::Permissions;
use std::os::unix::fs::{symlink, MetadataExt, PermissionsExt};

struct Folder(PathBuf);

impl Folder {
    fn new(tag: &str) -> Folder {
        let dir = std::env::temp_dir().join(format!("noter-write-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Folder(dir)
    }
    fn path(&self, name: &str) -> String {
        self.0.join(name).to_string_lossy().into_owned()
    }
    fn put(&self, name: &str, text: &str) -> String {
        std::fs::write(self.0.join(name), text).unwrap();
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
        let _ = std::fs::set_permissions(&self.0, Permissions::from_mode(0o755));
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn read(path: &str) -> String {
    std::fs::read_to_string(path).unwrap()
}

fn mode(path: &str) -> u32 {
    std::fs::metadata(path).unwrap().mode() & 0o7777
}

fn inode(path: &str) -> u64 {
    std::fs::metadata(path).unwrap().ino()
}

/// Some of the content written, then the disk is full.
fn half(file: &mut File) -> io::Result<()> {
    file.write_all(b"half of the new")?;
    Err(io::Error::from_raw_os_error(libc::ENOSPC))
}

/// Root may write anywhere, so what depends on a refusal cannot be shown.
fn is_root() -> bool {
    // SAFETY: only asks.
    unsafe { libc::geteuid() == 0 }
}

#[test]
fn a_file_is_written_with_its_folder_and_nothing_else_is_left() {
    let dir = Folder::new("new");
    let path = dir.path("a/b/note.noter.html");
    save(&path, b"one").unwrap();
    save(&path, b"three").unwrap();
    save_cache(&path, b"4").unwrap();
    assert_eq!(read(&path), "4");
    assert_eq!(std::fs::read_dir(dir.0.join("a/b")).unwrap().count(), 1);
    // As any program's new file here.
    assert_eq!(mode(&path), mode(&dir.put("plain", "x")));
    assert_eq!(write(&dir.path("no/note.md"), b"x", Existing::Replace).unwrap_err(), format!("ENOENT: no such file or directory, open '{}'", dir.path("no/note.md")));
}

#[test]
fn a_failed_write_leaves_the_old_content() {
    let dir = Folder::new("failed");
    let path = dir.put("note.md", "the old text, longer than half of the new");
    assert_eq!(put(Path::new(&path), true, &half).unwrap_err().raw_os_error(), Some(libc::ENOSPC));
    assert_eq!(read(&path), "the old text, longer than half of the new");
    // Written in place: put back.
    assert!(in_place(Path::new(&path), true, true, &half).is_err());
    assert_eq!(read(&path), "the old text, longer than half of the new");
    // A new file is not left half written, by either way.
    assert!(put(&dir.0.join("new.md"), true, &half).is_err());
    assert!(in_place(&dir.0.join("new.md"), false, true, &half).is_err());
    assert_eq!(dir.names(), ["note.md"]);
}

#[test]
fn permissions_and_attributes_are_kept() {
    let dir = Folder::new("mode");
    let path = dir.put("note.md", "old");
    for bits in [0o600, 0o640, 0o755] {
        std::fs::set_permissions(&path, Permissions::from_mode(bits)).unwrap();
        let before = inode(&path);
        save(&path, b"new").unwrap();
        assert_eq!(mode(&path), bits);
        assert_ne!(inode(&path), before, "replaced, not written over");
    }
    #[cfg(target_os = "linux")]
    {
        let name = c"user.xdg.tags";
        let file = std::ffi::CString::new(path.as_str()).unwrap();
        // SAFETY: the buffers' own lengths are given.
        let set = unsafe { libc::setxattr(file.as_ptr(), name.as_ptr(), b"work".as_ptr().cast(), 4, 0) };
        if set == 0 {
            save(&path, b"newer").unwrap();
            let mut value = [0u8; 8];
            // SAFETY: as above.
            let size = unsafe { libc::getxattr(file.as_ptr(), name.as_ptr(), value.as_mut_ptr().cast(), value.len()) };
            assert_eq!((size, &value[..4]), (4, &b"work"[..]));
        }
    }
}

#[test]
fn a_link_is_written_through() {
    let dir = Folder::new("link");
    std::fs::create_dir(dir.0.join("real")).unwrap();
    let real = dir.put("real/note.md", "old");
    symlink("real/note.md", dir.0.join("near.md")).unwrap();
    symlink("near.md", dir.0.join("link.md")).unwrap();
    save(&dir.path("link.md"), b"new").unwrap();
    assert_eq!(read(&real), "new");
    assert_eq!(std::fs::read_link(dir.0.join("link.md")).unwrap(), Path::new("near.md"));
    assert_eq!(std::fs::read_link(dir.0.join("near.md")).unwrap(), Path::new("real/note.md"));
    // One that leads to no file yet makes it.
    symlink("real/later.md", dir.0.join("later.md")).unwrap();
    save(&dir.path("later.md"), b"made").unwrap();
    assert_eq!(read(&dir.path("real/later.md")), "made");
    assert!(std::fs::symlink_metadata(dir.0.join("later.md")).unwrap().is_symlink());
    // A circle is an error, not a wait.
    symlink("loop.md", dir.0.join("loop.md")).unwrap();
    assert!(save(&dir.path("loop.md"), b"x").unwrap_err().starts_with("ELOOP: too many symbolic links encountered, open '"));
}

#[test]
fn a_file_in_a_folder_that_is_not_writable_is_still_saved() {
    let dir = Folder::new("closed");
    let path = dir.put("note.md", "the old, longer text");
    std::fs::set_permissions(&dir.0, Permissions::from_mode(0o555)).unwrap();
    let before = inode(&path);
    save(&path, b"new").unwrap();
    assert_eq!(read(&path), "new");
    if !is_root() {
        assert_eq!(inode(&path), before, "written in place");
        assert_eq!(save(&dir.path("other.md"), b"x").unwrap_err(), format!("EACCES: permission denied, open '{}'", dir.path("other.md")));
        assert_eq!(save(&dir.path("in/other.md"), b"x").unwrap_err(), format!("EACCES: permission denied, mkdir '{}'", dir.path("in")));
    }
}

#[test]
fn a_file_that_may_not_be_written_is_refused_though_its_folder_may() {
    let dir = Folder::new("readonly");
    let path = dir.put("note.md", "old");
    std::fs::set_permissions(&path, Permissions::from_mode(0o444)).unwrap();
    if !is_root() {
        assert_eq!(save(&path, b"new").unwrap_err(), format!("EACCES: permission denied, open '{path}'"));
        assert_eq!(read(&path), "old");
    }
    std::fs::create_dir(dir.0.join("folder.md")).unwrap();
    assert_eq!(save(&dir.path("folder.md"), b"x").unwrap_err(), format!("EISDIR: illegal operation on a directory, open '{}'", dir.path("folder.md")));
}

#[test]
fn other_names_of_the_file_see_the_new_content() {
    let dir = Folder::new("hard");
    let path = dir.put("note.md", "the old, longer text");
    std::fs::hard_link(&path, dir.0.join("same.md")).unwrap();
    save(&path, b"new").unwrap();
    assert_eq!(read(&dir.path("same.md")), "new");
}

#[test]
fn the_longest_name_a_file_can_have_is_saved() {
    let dir = Folder::new("long");
    let path = dir.path(&format!("{}.md", "n".repeat(252)));
    save(&path, b"one").unwrap();
    let before = inode(&path);
    save(&path, b"two").unwrap();
    assert_eq!(read(&path), "two");
    assert_ne!(inode(&path), before, "replaced, not written over");
}

#[test]
fn a_temporary_file_is_seen_by_no_listing_and_no_watcher() {
    let dir = Folder::new("unseen");
    let path = dir.put("note.md", "old");
    let root = dir.0.to_string_lossy().into_owned();
    // While the content goes in, the temporary file is there.
    let looked = std::cell::Cell::new(false);
    put(Path::new(&path), true, &|file| {
        file.write_all(b"new")?;
        let names = dir.names();
        assert_eq!(names.len(), 2, "{names:?}");
        let temporary = names.iter().find(|name| *name != "note.md").unwrap();
        assert!(crate::rpc::watch::ignored_name(temporary));
        assert!(!crate::rpc::watch::listable(&root, Some(temporary), None));
        assert!(crate::walk::skipped(temporary));
        let (_, _, tree) = crate::rpc::vault::list("/", "/none", &root);
        assert_eq!(tree.iter().map(|node| node.name.as_str()).collect::<Vec<_>>(), ["note.md"]);
        let walked = crate::walk::scan(&dir.0, crate::walk::MODE_ALL);
        assert_eq!(walked[0].entries.iter().map(|entry| entry.name.as_str()).collect::<Vec<_>>(), ["note.md"]);
        looked.set(true);
        Ok(())
    })
    .unwrap();
    assert!(looked.get());
}

#[test]
fn a_free_name_counts_up() {
    let dir = Folder::new("free");
    let root = dir.0.to_string_lossy().into_owned();
    assert_eq!(write_free(&root, "Note", ".md", b"").unwrap(), dir.path("Note.md"));
    assert_eq!(free_name(&root, "Note", ".md"), "Note 2.md");
    dir.put("Note 2.md", "");
    assert_eq!(write_free(&root, "Note", ".md", b"").unwrap(), dir.path("Note 3.md"));
}

#[test]
fn a_queue_is_emptied_in_place() {
    let dir = Folder::new("queue");
    let path = dir.put("open.queue", "/a.md\n");
    let mut writer = OpenOptions::new().append(true).open(&path).unwrap();
    empty(&path).unwrap();
    assert_eq!(read(&path), "");
    writer.write_all(b"/b.md\n").unwrap();
    assert_eq!(read(&path), "/b.md\n");
}
