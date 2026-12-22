//! Every request, replayed: the calls go through `Backend::dispatch` with
//! the RecordingHost on a fresh home, and each answer, each call to the
//! host and each file written or removed must be the stated one.
//!
//! - `cases/<group>/<name>.json` (case.rs): one scenario each, in text; how
//!   to write one is in tests/cases/README.md. This is where a new request goes.
//! - `fixtures/rpc/*.json.gz` (recorded.rs): the large sessions recorded
//!   from the former TypeScript back end that are still kept whole.
//!
//! `cargo test --test rpc_replay -- vault/` runs the cases whose name has that text.
//!
//! - `NOTER_RPC_BLESS=1` writes what this run gave into the cases and
//!   sessions, new and changed, and prints what changed.
//! - `NOTER_RPC_NO_SKIPS=1` makes a case that cannot run here (a program it
//!   needs is not installed) a failure; without it, it is reported as ignored.

mod case;
mod compare;
mod files;
mod recorded;

use libtest_mimic::{Arguments, Completion, Failed, Trial};

pub fn blessing() -> bool {
    std::env::var_os("NOTER_RPC_BLESS").is_some()
}

/// The programs of `needs` that are not on the PATH.
pub fn missing<'a>(needs: &[&'a str]) -> Vec<&'a str> {
    let there = |program: &str| std::env::var_os("PATH").is_some_and(|paths| std::env::split_paths(&paths).any(|dir| dir.join(program).is_file()));
    needs.iter().copied().filter(|program| !there(program)).collect()
}

/// A test that cannot run here: ignored with its reason, or failed where skips are not allowed.
pub fn skipped(why: String) -> Result<Completion, Failed> {
    if std::env::var_os("NOTER_RPC_NO_SKIPS").is_some() {
        return Err(format!("{why} (NOTER_RPC_NO_SKIPS is set)").into());
    }
    eprintln!("rpc replay: skipped: {why}");
    Ok(Completion::ignored_with(why))
}

/// Every request the back end answers is in a case or a recorded session.
fn every_request_is_replayed() -> Result<(), Failed> {
    let mut seen = case::methods();
    seen.extend(recorded::methods());
    let missing: Vec<&str> = noter_native::rpc::ported().into_iter().filter(|name| !seen.contains(*name)).collect();
    if missing.is_empty() {
        return Ok(());
    }
    Err(format!("requests no case sends: {missing:?}. Add one under tests/cases (see its README.md).").into())
}

fn main() {
    // One process, before any thread starts: dates in UTC, and new files with the permissions the
    // recordings were made with (664, folders 775), whatever this person's umask is.
    std::env::set_var("TZ", "UTC");
    // SAFETY: umask only sets this process's mask.
    unsafe { libc::umask(0o002) };
    let args = Arguments::from_args();
    let mut trials = case::trials();
    trials.extend(recorded::trials());
    trials.push(Trial::test("every_request_is_replayed", every_request_is_replayed));
    trials.push(Trial::test("compare::printing_and_differences", || {
        compare::check();
        Ok(())
    }));
    libtest_mimic::run(&args, trials).exit();
}
