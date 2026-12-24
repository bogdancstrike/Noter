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

pub fn exit_code(status: ExitStatus) -> i32 {
    status.code().unwrap_or(-1)
}
