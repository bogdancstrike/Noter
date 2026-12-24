//! Which of two writes to one file is the newer: the one asked for last,
//! not the one that ends last. A disk that hangs can hold a save for
//! minutes, while the person saves the note again over the same file; when
//! the first one wakes up, its older text must not land last.
//!
//! Every write has a number from when it was asked for (`asked`, or the
//! write itself). A file is put in place by one write at a time (`land`),
//! and only when none asked for later has landed there. One that may not
//! replace anything is never refused for its age: the disk says whether the
//! name is free, and a name that is taken is a question to the person. What
//! landed is remembered only while an older write is still under way.

use super::Written;
use std::cell::Cell;
use std::collections::{BTreeSet, HashMap};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

/// Why nothing was written: a later write is in the file already.
pub const OVERTAKEN: &str = "A newer version was written to this file meanwhile.";

#[derive(Debug)]
struct Overtaken;

impl std::fmt::Display for Overtaken {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(OVERTAKEN)
    }
}

impl std::error::Error for Overtaken {}

pub(super) fn is_overtaken(error: &io::Error) -> bool {
    error.get_ref().is_some_and(|inner| inner.is::<Overtaken>())
}

struct Writes {
    last: u64,
    under_way: BTreeSet<u64>,
    /// For a file: the number of the last write that landed, held by the one that is landing.
    landed: Option<HashMap<PathBuf, Arc<Mutex<u64>>>>,
}

/// Held for a moment only, and never while the disk is asked anything: every write of every file needs it.
static WRITES: Mutex<Writes> = Mutex::new(Writes { last: 0, under_way: BTreeSet::new(), landed: None });

thread_local! {
    /// The number of the request this thread answers; 0 for none.
    static ASKED: Cell<u64> = const { Cell::new(0) };
}

fn held<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A write that is under way, until this is dropped.
pub struct Asked {
    number: u64,
    /// False for a write that is part of a request, which ends it.
    begun: bool,
    /// It is the request this thread answers.
    of_request: bool,
}

/// The writes this thread makes until the answer is dropped were asked for now. Called first thing
/// in a request: reading the file it is about may hang too.
pub fn asked() -> Asked {
    let mut asked = number();
    if asked.begun {
        asked.of_request = true;
        ASKED.set(asked.number);
    }
    asked
}

/// The number of the write that begins here: its request's, or a new one.
pub(super) fn number() -> Asked {
    let request = ASKED.get();
    if request != 0 {
        return Asked { number: request, begun: false, of_request: false };
    }
    let mut writes = held(&WRITES);
    writes.last += 1;
    let number = writes.last;
    writes.under_way.insert(number);
    Asked { number, begun: true, of_request: false }
}

impl Asked {
    /// Does `put`, which puts the content in `target`'s place, unless a later write is there.
    pub(super) fn land<T>(&self, target: &Path, put: impl FnOnce() -> io::Result<T>) -> io::Result<T> {
        let file = last_landed(one_name(target));
        let mut last = held(&file);
        if *last > self.number {
            return Err(io::Error::other(Overtaken));
        }
        let done = put()?;
        *last = self.number;
        Ok(done)
    }

    /// The same for a `put` that takes only a free name: the disk decides, and what was written counts.
    pub(super) fn land_free(&self, target: &Path, put: impl FnOnce() -> io::Result<Written>) -> io::Result<Written> {
        let file = last_landed(one_name(target));
        let mut last = held(&file);
        let written = put()?;
        if written == Written::Done {
            *last = self.number.max(*last);
        }
        Ok(written)
    }
}

impl Drop for Asked {
    fn drop(&mut self) {
        if !self.begun {
            return;
        }
        if self.of_request {
            ASKED.set(0);
        }
        let mut writes = held(&WRITES);
        writes.under_way.remove(&self.number);
        let oldest = writes.under_way.first().copied().unwrap_or(u64::MAX);
        // One being landed on now is in use (its count is above one), and is looked at when that write ends.
        writes.landed.get_or_insert_default().retain(|_, last| Arc::strong_count(last) > 1 || *held(last) > oldest);
    }
}

/// The number of the last write to the file with this name (`one_name`).
fn last_landed(name: PathBuf) -> Arc<Mutex<u64>> {
    held(&WRITES).landed.get_or_insert_default().entry(name).or_default().clone()
}

/// The same name for a file however its folder was reached.
fn one_name(target: &Path) -> PathBuf {
    match (target.parent().and_then(|folder| folder.canonicalize().ok()), target.file_name()) {
        (Some(folder), Some(name)) => folder.join(name),
        _ => target.to_path_buf(),
    }
}

#[cfg(test)]
#[path = "order_tests.rs"]
mod tests;
