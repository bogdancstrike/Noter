//! What replacing a file, and moving one to a free name, take on Linux and macOS.

use std::ffi::CString;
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

/// The disk does not know what was asked of it (to flush, to rename only where the name is free).
pub fn not_supported(error: &io::Error) -> bool {
    matches!(error.raw_os_error(), Some(libc::EINVAL | libc::ENOSYS | libc::ENOTSUP))
}

/// Renames where `to` is free, in one step; `AlreadyExists` where it is not, `not_supported` where the disk cannot say.
#[cfg(any(target_os = "linux", target_os = "macos"))]
pub fn rename_free(from: &Path, to: &Path) -> io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    let (from, to) = (CString::new(from.as_os_str().as_bytes())?, CString::new(to.as_os_str().as_bytes())?);
    // SAFETY: two NUL-terminated paths, and no state to keep.
    #[cfg(target_os = "linux")]
    let done = unsafe { libc::renameat2(libc::AT_FDCWD, from.as_ptr(), libc::AT_FDCWD, to.as_ptr(), libc::RENAME_NOREPLACE) };
    // SAFETY: as above.
    #[cfg(target_os = "macos")]
    let done = unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) };
    if done == 0 { Ok(()) } else { Err(io::Error::last_os_error()) }
}

/// Whether two names lead to one file that has no other: a name that differs in case, on a disk that does not tell them apart.
pub fn one_file(a: &Path, b: &Path) -> bool {
    let (Ok(a), Ok(b)) = (std::fs::symlink_metadata(a), std::fs::symlink_metadata(b)) else { return false };
    (a.dev(), a.ino()) == (b.dev(), b.ino()) && (a.is_dir() || a.nlink() == 1)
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
    use std::ffi::CStr;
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
    let (Ok(from), Ok(to)) = (CString::new(from.as_os_str().as_bytes()), CString::new(to.as_os_str().as_bytes())) else { return };
    // SAFETY: two NUL-terminated paths, and no state to keep.
    unsafe {
        libc::copyfile(from.as_ptr(), to.as_ptr(), std::ptr::null_mut(), libc::COPYFILE_ACL | libc::COPYFILE_XATTR);
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn copy_attributes(_: &Path, _: &Path) {}
