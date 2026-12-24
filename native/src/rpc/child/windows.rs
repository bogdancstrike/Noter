//! A program on Windows. It has no signals: at the deadline the program is ended at once, and
//! what it started is left to end by itself.

use std::os::windows::process::CommandExt;
use std::process::{Child, Command, ExitStatus};

/// No console window of its own flashing up over the app.
pub fn apart(command: &mut Command) {
    command.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
}

pub fn has_exited(child: &mut Child) -> bool {
    !matches!(child.try_wait(), Ok(None))
}

pub fn ask_to_stop(child: &mut Child) {
    kill(child);
}

pub fn kill(child: &mut Child) {
    let _ = child.kill();
}

/// Ends a child by its number, which stays its own while its `Child` is held.
pub fn end(id: u32) {
    use windows_sys::Win32::{Foundation::CloseHandle, System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE}};
    // SAFETY: plain calls; the handle is checked, and closed here.
    unsafe {
        let process = OpenProcess(PROCESS_TERMINATE, 0, id);
        if !process.is_null() {
            TerminateProcess(process, 1);
            CloseHandle(process);
        }
    }
}

pub fn exit_code(status: ExitStatus) -> i32 {
    status.code().unwrap_or(-1)
}
