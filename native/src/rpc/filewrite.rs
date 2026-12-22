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
//! The temporary name starts with a dot and ends in `.tmp`, which the
//! explorer (vault.rs), the walk behind the index (walk.rs) and the
//! watchers (watch.rs, `ignored_name`) all pass over. Errors are worded as
//! `jsfs` words them, and name the file asked for, never the temporary one.

use super::jsfs::{dirname, exists, fs_error, join, resolve};
use std::fs::{File, Metadata, OpenOptions};
use std::io::{self, Seek, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// Writes `path`, its folder made first, and waits until it is on the disk.
pub fn save(path: &str, data: &[u8]) -> Result<(), String> {
    make_folder(&dirname(path))?;
    write(path, data)
}

/// `save` in a folder that must be there already.
pub fn write(path: &str, data: &[u8]) -> Result<(), String> {
    put(Path::new(path), true, &|file| file.write_all(data)).map_err(|e| fs_error(&e, "open", path))
}

/// `save` without waiting for the disk, for what can be made again (the index, the window's place).
pub fn save_cache(path: &str, data: &[u8]) -> Result<(), String> {
    make_folder(&dirname(path))?;
    put(Path::new(path), false, &|file| file.write_all(data)).map_err(|e| fs_error(&e, "open", path))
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

/// Leaves nothing in a file others append to (open.queue): in place, as they may hold it open.
pub fn empty(path: &str) -> Result<(), String> {
    OpenOptions::new().write(true).truncate(true).open(path).map(drop).map_err(|e| fs_error(&e, "open", path))
}

/// Makes a folder and those above it; one that is there is fine.
pub fn make_folder(path: &str) -> Result<(), String> {
    std::fs::create_dir_all(path).map_err(|e| fs_error(&e, "mkdir", path))
}

/// `Name`, `Name 2`, `Name 3`… in `parent` with `extension` after it, whichever is not there yet
/// (a relative `parent` is `cwd`'s, and the path given back is still relative).
pub fn free_path(cwd: &str, parent: &str, name: &str, extension: &str) -> String {
    let mut candidate = join(parent, &format!("{name}{extension}"));
    let mut n = 2;
    while exists(&resolve(cwd, &candidate)) {
        candidate = join(parent, &format!("{name} {n}{extension}"));
        n += 1;
    }
    candidate
}

/// What puts the new content into an open, empty file (a test's may fail halfway).
type Fill<'a> = &'a dyn Fn(&mut File) -> io::Result<()>;

fn put(path: &Path, flush: bool, fill: Fill) -> io::Result<()> {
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
    if old.as_ref().is_some_and(|meta| system::has_other_names(&target, meta)) || !replace(&target, old.as_ref(), flush, fill)? {
        return in_place(&target, old.is_some(), flush, fill);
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
fn replace(target: &Path, old: Option<&Metadata>, flush: bool, fill: Fill) -> io::Result<bool> {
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
    if system::put_in_place(&temporary.path, target, old.is_some()).is_err() {
        return Ok(false);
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
        Err(e) if system::cannot_flush(&e) => Ok(()),
        other => other,
    }
}

fn no_room(error: &io::Error) -> bool {
    matches!(error.kind(), io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded)
}

/// What replacing a file takes on each system.
#[cfg(unix)]
mod system {
    use std::fs::{File, Metadata, OpenOptions, Permissions};
    use std::io;
    use std::os::unix::fs::{fchown, MetadataExt, OpenOptionsExt, PermissionsExt};
    use std::path::Path;

    /// The file has other names (hard links), which a new file in its place would leave behind.
    pub fn has_other_names(_: &Path, meta: &Metadata) -> bool {
        meta.nlink() > 1
    }

    pub fn circle_of_links() -> io::Error {
        io::Error::from_raw_os_error(libc::ELOOP)
    }

    pub fn with_mode(options: &mut OpenOptions, mode: u32) -> &mut OpenOptions {
        options.mode(mode)
    }

    pub fn put_in_place(from: &Path, to: &Path, _: bool) -> io::Result<()> {
        std::fs::rename(from, to)
    }

    pub fn cannot_flush(error: &io::Error) -> bool {
        matches!(error.raw_os_error(), Some(libc::EINVAL | libc::ENOSYS | libc::ENOTSUP))
    }

    /// Gives the new file the old one's owner, permissions and attributes; false when it may not have them.
    pub fn take_after(file: &File, path: &Path, target: &Path, old: &Metadata) -> bool {
        let Ok(new) = file.metadata() else { return false };
        if (new.uid(), new.gid()) != (old.uid(), old.gid()) && fchown(file, Some(old.uid()), Some(old.gid())).is_err() {
            return false;
        }
        let mode = old.mode() & 0o7777;
        if new.mode() & 0o7777 != mode && file.set_permissions(Permissions::from_mode(mode)).is_err() {
            return false;
        }
        copy_attributes(target, path);
        true
    }

    /// Extended attributes (a file manager's tags, access control lists), as far as they can be copied.
    #[cfg(target_os = "linux")]
    fn copy_attributes(from: &Path, to: &Path) {
        use std::ffi::{CStr, CString};
        use std::os::unix::ffi::OsStrExt;
        let (Ok(from), Ok(to)) = (CString::new(from.as_os_str().as_bytes()), CString::new(to.as_os_str().as_bytes())) else { return };
        // SAFETY: each call gets the buffer's own length, and only what it says it filled is read.
        unsafe {
            let size = libc::listxattr(from.as_ptr(), std::ptr::null_mut(), 0);
            if size <= 0 {
                return;
            }
            let mut names = vec![0u8; size as usize];
            let size = libc::listxattr(from.as_ptr(), names.as_mut_ptr().cast(), names.len());
            names.truncate(size.max(0) as usize);
            for name in names.split_inclusive(|byte| *byte == 0).filter_map(|name| CStr::from_bytes_with_nul(name).ok()) {
                let size = libc::getxattr(from.as_ptr(), name.as_ptr(), std::ptr::null_mut(), 0);
                if size < 0 {
                    continue;
                }
                let mut value = vec![0u8; size as usize];
                let size = libc::getxattr(from.as_ptr(), name.as_ptr(), value.as_mut_ptr().cast(), value.len());
                if size >= 0 {
                    libc::setxattr(to.as_ptr(), name.as_ptr(), value.as_ptr().cast(), size as usize, 0);
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    fn copy_attributes(from: &Path, to: &Path) {
        use std::os::unix::ffi::OsStrExt;
        let (Ok(from), Ok(to)) = (std::ffi::CString::new(from.as_os_str().as_bytes()), std::ffi::CString::new(to.as_os_str().as_bytes())) else { return };
        // SAFETY: two NUL-terminated paths, and no state to keep.
        unsafe {
            libc::copyfile(from.as_ptr(), to.as_ptr(), std::ptr::null_mut(), libc::COPYFILE_ACL | libc::COPYFILE_XATTR);
        }
    }

    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    fn copy_attributes(_: &Path, _: &Path) {}
}

#[cfg(windows)]
mod system {
    use std::fs::{File, Metadata, OpenOptions};
    use std::io;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::AsRawHandle;
    use std::path::Path;
    use windows_sys::Win32::Storage::FileSystem::{GetFileInformationByHandle, ReplaceFileW, BY_HANDLE_FILE_INFORMATION, REPLACEFILE_IGNORE_MERGE_ERRORS};

    /// The file has other names (hard links), which a new file in its place would leave behind.
    pub fn has_other_names(path: &Path, _: &Metadata) -> bool {
        let Ok(file) = File::open(path) else { return false };
        // SAFETY: an open file's handle, and a struct for the call to fill.
        unsafe {
            let mut about: BY_HANDLE_FILE_INFORMATION = std::mem::zeroed();
            GetFileInformationByHandle(file.as_raw_handle() as _, &mut about) != 0 && about.nNumberOfLinks > 1
        }
    }

    pub fn circle_of_links() -> io::Error {
        io::Error::from_raw_os_error(1921) // ERROR_CANT_RESOLVE_FILENAME
    }

    pub fn with_mode(options: &mut OpenOptions, _: u32) -> &mut OpenOptions {
        options
    }

    /// `ReplaceFile` keeps the old file's permissions, attributes and creation time.
    pub fn put_in_place(from: &Path, to: &Path, there: bool) -> io::Result<()> {
        if !there {
            return std::fs::rename(from, to);
        }
        let wide = |path: &Path| path.as_os_str().encode_wide().map(|unit| if unit == u16::from(b'/') { u16::from(b'\\') } else { unit }).chain([0]).collect::<Vec<u16>>();
        let (from, to) = (wide(from), wide(to));
        // SAFETY: two NUL-terminated paths; the other pointers may be null.
        let done = unsafe { ReplaceFileW(to.as_ptr(), from.as_ptr(), std::ptr::null(), REPLACEFILE_IGNORE_MERGE_ERRORS, std::ptr::null(), std::ptr::null()) };
        if done == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
    }

    pub fn cannot_flush(error: &io::Error) -> bool {
        matches!(error.raw_os_error(), Some(1 | 50)) // not a function there, not supported
    }

    /// `ReplaceFile` does it.
    pub fn take_after(_: &File, _: &Path, _: &Path, old: &Metadata) -> bool {
        !old.permissions().readonly()
    }
}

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
