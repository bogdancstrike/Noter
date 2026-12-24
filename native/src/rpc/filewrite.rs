//! Writing a file: a person's note or export, and what Noter keeps for
//! itself in ~/Noter and its cache. Every such write goes through here.
//!
//! The new content goes to a temporary file beside the old one, which it
//! then takes the place of in one step (a rename), so a failed write, a
//! full disk or a crash leaves the file as it was. The file keeps its
//! permissions, owner and extended attributes, and a new one gets the
//! usual ones (the umask's). A symbolic link stays a link: the file it
//! leads to is replaced.
//!
//! Where that cannot be done but the file itself can be written (a folder
//! that is not writable, some mounts, a file of another owner or with
//! other hard links), it is written in place, and its old content put back
//! if that fails halfway.
//!
//! A file under a name a person or plugin chose is written with
//! `Existing::Refuse` unless they said to replace what is there; refusing
//! and writing are one step (fresh.rs).
//!
//! Of two writes to one file the one asked for last stays, whichever ends
//! last: an older one that hung is refused with `OVERTAKEN` (order.rs).
//!
//! The temporary name starts with a dot and ends in `.tmp`, which the
//! explorer (vault.rs), the walk behind the index (walk.rs) and the
//! watchers (watch.rs, `ignored_name`) all pass over. Errors are worded as
//! `jsfs` words them, and name the file asked for, never the temporary one.

use super::jsfs::{dirname, fs_error};
use std::fs::{File, Metadata, OpenOptions};
use std::io::{self, Seek, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// Writes over `path`, its folder made first: a note's own file, and what Noter keeps for itself.
pub fn save(path: &str, data: &[u8]) -> Result<(), String> {
    make_folder(&dirname(path))?;
    write(path, data, Existing::Replace).map(drop)
}

/// What a write does about a file that has the name already (docs/adr/0003-writing-files.md).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Existing {
    Refuse,
    Replace,
}

/// Whether it was done, or nothing was as the name is taken.
#[derive(Clone, Copy, Debug, PartialEq)]
#[must_use]
pub enum Written {
    Done,
    Taken,
}

/// Writes a file in a folder that must be there already, and waits until it is on the disk.
pub fn write(path: &str, data: &[u8], existing: Existing) -> Result<Written, String> {
    let fill: Fill = &|file| file.write_all(data);
    match existing {
        Existing::Replace => put(Path::new(path), true, fill).map(|()| Written::Done),
        Existing::Refuse => fresh::put_new(Path::new(path), fill),
    }
    .map_err(|e| told(&e, path))
}

fn told(error: &io::Error, path: &str) -> String {
    if order::is_overtaken(error) { OVERTAKEN.to_string() } else { fs_error(error, "open", path) }
}

/// `save` without waiting for the disk, for what can be made again (the index, the window's place).
pub fn save_cache(path: &str, data: &[u8]) -> Result<(), String> {
    make_folder(&dirname(path))?;
    put(Path::new(path), false, &|file| file.write_all(data)).map_err(|e| told(&e, path))
}

/// Names a file's content in a few characters: the same content, the same stamp. A note open in the
/// window keeps the one it was read with, so a save can tell that another program wrote the file since.
pub fn stamp(content: &[u8]) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in content {
        hash = (hash ^ *byte as u64).wrapping_mul(0x100000001b3);
    }
    format!("{hash:x}:{}", content.len())
}

/// The stamp of a file as it is now; None when it is not there (or is no file that can be read).
pub fn stamp_file(path: &str) -> Option<String> {
    std::fs::read(path).ok().map(|content| stamp(&content))
}

/// Makes a folder and those above it; one that is there is fine.
pub fn make_folder(path: &str) -> Result<(), String> {
    std::fs::create_dir_all(path).map_err(|e| fs_error(&e, "mkdir", path))
}

/// What puts the new content into an open, empty file (a test's may fail halfway).
type Fill<'a> = &'a dyn Fn(&mut File) -> io::Result<()>;

fn put(path: &Path, flush: bool, fill: Fill) -> io::Result<()> {
    let asked = order::number();
    let target = behind_links(path)?;
    let old = match std::fs::metadata(&target) {
        Ok(meta) => {
            // A file that may not be written is not replaced either; a folder says it is one.
            let mut file = OpenOptions::new().write(true).open(&target)?;
            if !meta.is_file() {
                // A device or a pipe: there is nothing to keep.
                return fill(&mut file);
            }
            Some(meta)
        }
        Err(_) => None,
    };
    if old.as_ref().is_some_and(|meta| system::has_other_names(&target, meta)) || !replace(&asked, &target, old.as_ref(), flush, fill)? {
        return asked.land(&target, || in_place(&target, old.is_some(), flush, fill));
    }
    Ok(())
}

/// The file a symbolic link leads to, there or not; `path` itself when it is no link.
fn behind_links(path: &Path) -> io::Result<PathBuf> {
    let mut at = path.to_path_buf();
    for _ in 0..40 {
        let Ok(next) = std::fs::read_link(&at) else { return Ok(at) };
        at = at.parent().unwrap_or(Path::new("")).join(next);
    }
    Err(system::circle_of_links())
}

/// A temporary file that is gone again unless it took its place.
struct Temporary {
    path: PathBuf,
    done: bool,
}

impl Drop for Temporary {
    fn drop(&mut self) {
        if !self.done {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

/// Short whatever the file is called, so a long name leaves room for it.
fn temporary_beside(target: &Path, mode: u32) -> io::Result<(File, Temporary)> {
    static COUNT: AtomicU64 = AtomicU64::new(0);
    loop {
        let name = format!(".noter-{}-{}.tmp", std::process::id(), COUNT.fetch_add(1, Ordering::Relaxed));
        let path = target.with_file_name(name);
        match system::with_mode(OpenOptions::new().write(true).create_new(true), mode).open(&path) {
            Ok(file) => return Ok((file, Temporary { path, done: false })),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue, // left by a crash
            Err(e) => return Err(e),
        }
    }
}

/// Puts a new file in `target`'s place. False where that cannot be done here, with nothing changed;
/// an error where the content could not be written, which writing in place would not survive either.
fn replace(asked: &order::Asked, target: &Path, old: Option<&Metadata>, flush: bool, fill: Fill) -> io::Result<bool> {
    let (mut file, mut temporary) = match temporary_beside(target, if old.is_some() { 0o600 } else { 0o666 }) {
        Ok(made) => made,
        Err(e) if no_room(&e) => return Err(e),
        Err(_) => return Ok(false),
    };
    fill(&mut file)?;
    if let Some(old) = old {
        if !system::take_after(&file, &temporary.path, target, old) {
            return Ok(false);
        }
    }
    if flush {
        flushed(&file)?;
    }
    drop(file);
    let placed = asked.land(target, || system::put_in_place(&temporary.path, target, old.is_some()));
    if let Err(error) = placed {
        return if order::is_overtaken(&error) { Err(error) } else { Ok(false) };
    }
    temporary.done = true;
    Ok(true)
}

/// Writes over the file itself. The old content is read first and put back when the new cannot be written.
fn in_place(target: &Path, there: bool, flush: bool, fill: Fill) -> io::Result<()> {
    let old = if there { std::fs::read(target).ok() } else { None };
    let mut file = OpenOptions::new().write(true).create(true).truncate(false).open(target)?;
    let written = fill(&mut file).and_then(|()| {
        let end = file.stream_position()?;
        file.set_len(end)?;
        if flush { flushed(&file) } else { Ok(()) }
    });
    if written.is_err() {
        if let Some(old) = old {
            let _ = file.rewind().and_then(|()| file.write_all(&old)).and_then(|()| file.set_len(old.len() as u64)).and_then(|()| file.sync_all());
        } else if !there {
            let _ = std::fs::remove_file(target);
        }
    }
    written
}

/// Waits for the disk, where the file system can say (some mounts cannot).
fn flushed(file: &File) -> io::Result<()> {
    match file.sync_all() {
        Err(e) if system::not_supported(&e) => Ok(()),
        other => other,
    }
}

fn no_room(error: &io::Error) -> bool {
    matches!(error.kind(), io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded)
}

/// What replacing a file and moving one to a free name take on each system.
#[cfg_attr(unix, path = "filewrite/unix.rs")]
#[cfg_attr(windows, path = "filewrite/windows.rs")]
mod system;

/// Files that did not exist before, and renames: never over anything.
#[path = "filewrite/fresh.rs"]
mod fresh;
pub use fresh::{first_free, free_name, is_taken, make_new_folder, rename_new, write_free};

/// Of two writes to one file, the one asked for last.
#[path = "filewrite/order.rs"]
mod order;
pub use order::{asked, OVERTAKEN};

/// What holds on every system; permissions, owners and links are filewrite_tests.rs', on Unix.
#[cfg(test)]
mod every_system {
    use super::super::jsfs;

    #[test]
    fn a_save_replaces_the_file_and_leaves_nothing_beside_it() {
        let dir = jsfs::join(&jsfs::temp_dir(), &format!("noter-save-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = jsfs::join(&dir, "sub/a note é.md");
        super::save(&path, b"one").unwrap();
        super::save(&path, b"two, longer").unwrap();
        super::save(&path, b"3").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"3");
        assert_eq!(std::fs::read_dir(jsfs::dirname(&path)).unwrap().count(), 1);
        // A file with a second name keeps both.
        let other = jsfs::join(&dir, "sub/other.md");
        std::fs::hard_link(&path, &other).unwrap();
        super::save(&path, b"both").unwrap();
        assert_eq!(std::fs::read(&other).unwrap(), b"both");
        // A read-only file is refused, with its content as it was.
        #[cfg(windows)]
        {
            let mut rights = std::fs::metadata(&path).unwrap().permissions();
            rights.set_readonly(true);
            std::fs::set_permissions(&path, rights.clone()).unwrap();
            assert!(super::save(&path, b"no").unwrap_err().starts_with("EACCES"));
            assert_eq!(std::fs::read(&path).unwrap(), b"both");
            rights.set_readonly(false);
            std::fs::set_permissions(&path, rights).unwrap();
        }
        let missing = jsfs::read(&jsfs::join(&dir, "none/x.md")).unwrap_err();
        assert!(missing.starts_with("ENOENT: no such file or directory, open '"), "{missing}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(all(test, unix))]
#[path = "filewrite_tests.rs"]
mod tests;
