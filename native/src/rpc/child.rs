//! Running another program to its end, or to a deadline: nothing here waits for ever
//! (docs/adr/0002-low-resource-use.md, rule 4).
//!
//! The program leads a process group of its own, so that what it started ends with it. At the
//! deadline the group is asked to stop, and `CHILD_GRACE` later it is killed. Pipes are read no
//! longer than that either: a program left running in the background may hold one open.

use crate::limits::CHILD_GRACE;
use std::collections::BTreeSet;
use std::io::{Read, Write};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

#[cfg(unix)]
#[path = "child/unix.rs"]
mod system;
#[cfg(windows)]
#[path = "child/windows.rs"]
mod system;
#[cfg(all(test, unix))]
#[path = "child_tests.rs"]
mod tests;

/// How a program went.
pub struct Ended {
    /// Its exit code; 128 + the signal when it was killed; -1 when that is not known.
    pub code: i32,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
    /// It took longer than allowed and was stopped.
    pub timed_out: bool,
}

/// A pipe being read on a thread; what has come is there before it closes.
#[derive(Clone, Default)]
struct Reading(Arc<Mutex<(Vec<u8>, bool)>>);

impl Reading {
    fn of(pipe: Option<impl Read + Send + 'static>) -> Reading {
        let reading = Reading::default();
        let Some(mut pipe) = pipe else {
            reading.with(|(_, closed)| *closed = true);
            return reading;
        };
        let shared = reading.clone();
        std::thread::spawn(move || {
            let mut piece = [0u8; 16 << 10];
            loop {
                match pipe.read(&mut piece) {
                    Ok(read @ 1..) => shared.with(|(bytes, _)| bytes.extend_from_slice(&piece[..read])),
                    Err(error) if error.kind() == std::io::ErrorKind::Interrupted => {}
                    _ => return shared.with(|(_, closed)| *closed = true),
                }
            }
        });
        reading
    }

    fn with<T>(&self, use_it: impl FnOnce(&mut (Vec<u8>, bool)) -> T) -> T {
        use_it(&mut self.0.lock().unwrap_or_else(PoisonError::into_inner))
    }

    fn closed(&self) -> bool {
        self.with(|(_, closed)| *closed)
    }

    fn taken(&self) -> Vec<u8> {
        self.with(|(bytes, _)| std::mem::take(bytes))
    }
}

/// The programs under way (their groups), for `end_all`.
#[derive(Default)]
struct Running {
    groups: BTreeSet<u32>,
    /// The app is quitting: nothing is started any more.
    over: bool,
}

static RUNNING: Mutex<Running> = Mutex::new(Running { groups: BTreeSet::new(), over: false });

fn running() -> MutexGuard<'static, Running> {
    RUNNING.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A program on that list, taken off before it is collected: its number may be another's from then on.
struct Listed(u32);

impl Listed {
    fn new(child: &Child) -> Option<Listed> {
        let mut running = running();
        if running.over {
            return None;
        }
        running.groups.insert(child.id());
        Some(Listed(child.id()))
    }
}

impl Drop for Listed {
    fn drop(&mut self) {
        running().groups.remove(&self.0);
    }
}

/// Ends every program still running, with what it started, and lets none start: the app is quitting,
/// and a group of its own would outlive it.
pub fn end_all() {
    let mut running = running();
    running.over = true;
    for group in &running.groups {
        system::end(*group);
    }
}

/// Waits until `done` answers true, or until the deadline; whether it did.
fn wait_until(deadline: Instant, mut done: impl FnMut() -> bool) -> bool {
    let mut pause = Duration::from_millis(1);
    loop {
        if done() {
            return true;
        }
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return false;
        }
        std::thread::sleep(pause.min(left));
        pause = (pause * 2).min(Duration::from_millis(50));
    }
}

/// The exit status of a child that was told to end. One the system cannot end yet (a disk that
/// does not answer) is waited for on a thread of its own.
fn collect(mut child: Child) -> Option<ExitStatus> {
    let mut status = None;
    wait_until(Instant::now() + CHILD_GRACE, || {
        status = child.try_wait().ok().flatten();
        status.is_some()
    });
    if status.is_none() {
        std::thread::spawn(move || child.wait());
    }
    status
}

/// Runs `command` for `limit` at most, `stdin` written to it; its stdout and stderr are kept where
/// they are `Stdio::piped()`. `Err` when it cannot be started.
pub fn run(mut command: Command, stdin: Option<Vec<u8>>, limit: Duration) -> std::io::Result<Ended> {
    command.stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() });
    system::apart(&mut command);
    let mut child = command.spawn()?;
    let Some(listed) = Listed::new(&child) else {
        system::kill(&mut child);
        collect(child);
        return Err(std::io::Error::other("Noter is quitting"));
    };
    if let (Some(bytes), Some(mut pipe)) = (stdin, child.stdin.take()) {
        std::thread::spawn(move || pipe.write_all(&bytes));
    }
    let (stdout, stderr) = (Reading::of(child.stdout.take()), Reading::of(child.stderr.take()));
    let deadline = Instant::now() + limit;
    let exited = wait_until(deadline, || system::has_exited(&mut child));
    let over = |child: &mut Child| system::has_exited(child) && stdout.closed() && stderr.closed();
    if !(exited && wait_until(deadline, || over(&mut child))) {
        system::ask_to_stop(&mut child);
        wait_until(Instant::now() + CHILD_GRACE, || over(&mut child));
        system::kill(&mut child);
    }
    drop(listed);
    let code = collect(child).map_or(-1, system::exit_code);
    Ok(Ended { code, stdout: stdout.taken(), stderr: stderr.taken(), timed_out: !exited })
}
