//! A program and what it started, as one process group (Linux, macOS).

use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::process::{Child, Command, ExitStatus};

/// The program leads a new group: its number is the program's own, never the app's.
pub fn apart(command: &mut Command) {
    command.process_group(0);
}

/// Whether the program has ended. It is not collected yet, so its number (and its group's) stays
/// its own, and a signal to it reaches nobody else.
pub fn has_exited(child: &mut Child) -> bool {
    // SAFETY: `info` is a plain structure the call fills in; the child is ours and not collected.
    unsafe {
        let mut info: libc::siginfo_t = std::mem::zeroed();
        let asked = libc::waitid(libc::P_PID, child.id() as libc::id_t, &mut info, libc::WEXITED | libc::WNOHANG | libc::WNOWAIT);
        asked != 0 || info.si_signo != 0
    }
}

/// Sends a signal to a child's group; only with a child not collected yet.
fn signal(leader: u32, signal: libc::c_int) {
    let Ok(group) = libc::pid_t::try_from(leader) else { return };
    // SAFETY: a plain call. 0 and 1 would name the app's own group and every process.
    unsafe {
        if group > 1 && group != libc::getpgrp() {
            libc::kill(-group, signal);
        }
    }
}

pub fn ask_to_stop(child: &mut Child) {
    signal(child.id(), libc::SIGTERM);
}

pub fn kill(child: &mut Child) {
    end(child.id());
}

/// Kills the group a child not collected yet leads.
pub fn end(leader: u32) {
    signal(leader, libc::SIGKILL);
}

pub fn exit_code(status: ExitStatus) -> i32 {
    status.code().unwrap_or_else(|| 128 + status.signal().unwrap_or(0))
}
