//! What replacing a file, and moving one to a free name, take on Windows.

use std::fs::{File, Metadata, OpenOptions};
use std::io;
use std::os::windows::ffi::OsStrExt;
use std::os::windows::io::AsRawHandle;
use std::path::Path;
use windows_sys::Win32::Storage::FileSystem::{GetFileInformationByHandle, MoveFileExW, ReplaceFileW, BY_HANDLE_FILE_INFORMATION, REPLACEFILE_IGNORE_MERGE_ERRORS};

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

/// A path as the system takes it.
fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str().encode_wide().map(|unit| if unit == u16::from(b'/') { u16::from(b'\\') } else { unit }).chain([0]).collect()
}

/// Renames where `to` is free, in one step; a change of case only is done too.
pub fn rename_free(from: &Path, to: &Path) -> io::Result<()> {
    let (from, to) = (wide(from), wide(to));
    // SAFETY: two NUL-terminated paths. Without its replace flag the call fails where `to` is there.
    let done = unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0) };
    if done == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
}

/// Never asked for: `MoveFileEx` changes a name's case itself.
pub fn one_file(_: &Path, _: &Path) -> bool {
    false
}

/// `ReplaceFile` keeps the old file's permissions, attributes and creation time.
pub fn put_in_place(from: &Path, to: &Path, there: bool) -> io::Result<()> {
    if !there {
        return std::fs::rename(from, to);
    }
    let (from, to) = (wide(from), wide(to));
    // SAFETY: two NUL-terminated paths; the other pointers may be null.
    let done = unsafe { ReplaceFileW(to.as_ptr(), from.as_ptr(), std::ptr::null(), REPLACEFILE_IGNORE_MERGE_ERRORS, std::ptr::null(), std::ptr::null()) };
    if done == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
}

/// The disk does not know what was asked of it.
pub fn not_supported(error: &io::Error) -> bool {
    matches!(error.raw_os_error(), Some(1 | 50)) // not a function there, not supported
}

/// `ReplaceFile` does it.
pub fn take_after(_: &File, _: &Path, _: &Path, old: &Metadata) -> bool {
    !old.permissions().readonly()
}
