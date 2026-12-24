//! Writing and renaming to a name nothing has (docs/adr/0003-writing-files.md).
//! Whether the name is free is never decided by looking: the last step is
//! one that fails when something has it, so what another program made in
//! between is not lost.

use super::super::jsfs::{fs_error, join};
use super::{flushed, no_room, order, system, temporary_beside, write, Existing, Fill, Written};
use std::fs::OpenOptions;
use std::io;
use std::path::Path;

/// Writes the content to a temporary file and moves that to `path`, if nothing is there.
pub(super) fn put_new(path: &Path, fill: Fill) -> io::Result<Written> {
    let asked = order::number();
    // Only spares writing what would be refused at the end.
    if there(path) {
        return Ok(Written::Taken);
    }
    let (mut file, mut temporary) = match temporary_beside(path, 0o666) {
        Ok(made) => made,
        Err(e) if no_room(&e) => return Err(e),
        Err(_) => return asked.land_free(path, || create_new(path, fill)),
    };
    fill(&mut file)?;
    flushed(&file)?;
    drop(file);
    asked.land_free(path, || match move_free(&temporary.path, path)? {
        Some(written) => {
            temporary.done = written == Written::Done;
            Ok(written)
        }
        None => create_new(path, fill),
    })
}

/// Moves to a free name; None where this disk has no way to do it in one step.
fn move_free(from: &Path, to: &Path) -> io::Result<Option<Written>> {
    match system::rename_free(from, to) {
        Ok(()) => Ok(Some(Written::Done)),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Ok(Some(Written::Taken)),
        Err(e) if system::not_supported(&e) => link_free(from, to),
        Err(e) => Err(e),
    }
}

/// `move_free` by a second name, which is refused where there is something, and taking the first away.
fn link_free(from: &Path, to: &Path) -> io::Result<Option<Written>> {
    match std::fs::hard_link(from, to) {
        Ok(()) => match std::fs::remove_file(from) {
            Ok(()) => Ok(Some(Written::Done)),
            Err(e) => {
                let _ = std::fs::remove_file(to);
                Err(e)
            }
        },
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Ok(Some(Written::Taken)),
        Err(_) => Ok(None), // a folder, or a disk without links
    }
}

/// Writes the file itself, made only where there is none; gone again when it could not be written whole.
fn create_new(path: &Path, fill: Fill) -> io::Result<Written> {
    let mut file = match OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => return Ok(Written::Taken),
        Err(e) => return Err(e),
    };
    let written = fill(&mut file).and_then(|()| flushed(&file));
    if written.is_err() {
        let _ = std::fs::remove_file(path);
    }
    written.map(|()| Written::Done)
}

/// Renames or moves a file or folder. `Taken` when something else has the name; a name that differs
/// only in case is the file's own on a disk that does not tell them apart.
pub fn rename_new(from: &str, to: &str) -> Result<Written, String> {
    let (old, new) = (Path::new(from), Path::new(to));
    let moved = move_free(old, new).and_then(|moved| match moved {
        Some(Written::Done) => Ok(Written::Done),
        _ if system::one_file(old, new) => std::fs::rename(old, new).map(|()| Written::Done),
        // No one-step way (a folder on some network mounts): looked for, then moved.
        None if !there(new) => std::fs::rename(old, new).map(|()| Written::Done),
        _ => Ok(Written::Taken),
    });
    moved.map_err(|e| fs_error(&e, "rename", &format!("{from}' -> '{to}")))
}

/// Something has this name, if only a link that leads nowhere.
fn there(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok()
}

/// `there`, to say early or to suggest: what is written is decided by the write.
pub fn is_taken(path: &str) -> bool {
    there(Path::new(path))
}

/// "Name.md", "Name 2.md", "Name 3.md"…
fn names<'a>(name: &'a str, ending: &'a str) -> impl Iterator<Item = String> + 'a {
    std::iter::once(format!("{name}{ending}")).chain((2u64..).map(move |n| format!("{name} {n}{ending}")))
}

/// The first of the names in `folder` that is free now, to suggest to a person.
pub fn free_name(folder: &str, name: &str, ending: &str) -> String {
    names(name, ending).find(|one| !is_taken(&join(folder, one))).unwrap_or_default()
}

/// Does `make` for "Name.md", "Name 2.md"… until one is not taken: that path.
pub fn first_free(folder: &str, name: &str, ending: &str, mut make: impl FnMut(&str) -> Result<Written, String>) -> Result<String, String> {
    for one in names(name, ending) {
        let path = join(folder, &one);
        if make(&path)? == Written::Done {
            return Ok(path);
        }
    }
    unreachable!("names never end")
}

/// Writes under the first free name; the path it got.
pub fn write_free(folder: &str, name: &str, ending: &str, data: &[u8]) -> Result<String, String> {
    first_free(folder, name, ending, |path| write(path, data, Existing::Refuse))
}

/// Makes a folder under the first free name; its path.
pub fn make_new_folder(parent: &str, name: &str) -> Result<String, String> {
    first_free(parent, name, "", |path| match std::fs::create_dir(path) {
        Ok(()) => Ok(Written::Done),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Ok(Written::Taken),
        Err(e) => Err(fs_error(&e, "mkdir", path)),
    })
}

#[cfg(all(test, unix))]
#[path = "fresh_tests.rs"]
mod tests;
