//! The folder walk behind the vault (rpc/vault.rs, rpc/wp3vault.rs): every folder
//! under a root read and its entries `stat`ed on every core, each real
//! folder once.
//!
//! It only gathers; the walks in `vault.ts` replay the result in their
//! own order (sorted with the app's collator, depth first), so what they
//! return is what the script walks return. What it does as they do:
//!
//! - entries whose name starts with `.`, `node_modules` and
//!   `__pycache__` are left out;
//! - a link is followed (`stat`, not `lstat`) to what it points at;
//! - a folder is keyed by its real path (`realpath`), so a link back up
//!   the tree names a folder already read and the walk ends. Whether a
//!   folder is the first visit is decided by the replay, in its order.
//!
//! The result is a few flat arrays (cheap to hand to JavaScript): folder
//! `d`'s entries are `entry_at[d]..entry_at[d + 1]`; per entry its name
//! (in `names`, each followed by a NUL), its type as `readdir` gives it,
//! its `stat` (when taken), its modification time and, for a folder, the
//! index of the folder it really is (-1 when its real path is unknown).

use rayon::prelude::*;
use rustc_hash::FxHashMap as HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// `readdir`'s type of an entry.
pub const TYPE_OTHER: u8 = 0;
pub const TYPE_DIR: u8 = 1;
pub const TYPE_FILE: u8 = 2;
pub const TYPE_LINK: u8 = 3;

/// An entry's `stat` (links followed).
pub const STAT_NONE: u8 = 0; // not taken, or it failed
pub const STAT_DIR: u8 = 1;
pub const STAT_FILE: u8 = 2;
pub const STAT_OTHER: u8 = 3;

/// Which entries are `stat`ed.
#[allow(dead_code)] // the default: anything but MODE_LIST
pub const MODE_ALL: u32 = 0; // every entry
pub const MODE_LIST: u32 = 1; // folders, links, and files the explorer lists (notes, Markdown, canvases)

#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub name: String,
    pub kind: u8,
    pub stat: u8,
    pub mtime: f64,
    pub child: i32,
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Dir {
    pub listed: bool,
    pub entries: Vec<Entry>,
}

/// Entries no walk goes into (`vault.ts` `skipped`).
pub fn skipped(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules" || name == "__pycache__"
}

fn ends_with_ignore_case(name: &str, suffix: &str) -> bool {
    name.len() >= suffix.len() && name.as_bytes()[name.len() - suffix.len()..].eq_ignore_ascii_case(suffix.as_bytes())
}

/// Whether the explorer lists a file of this name (`vault.ts` `kindOfFile` is not null).
pub fn listed_file(name: &str) -> bool {
    [".noter.html", ".noter.json", ".md", ".markdown", ".canvas"].iter().any(|suffix| ends_with_ignore_case(name, suffix))
}

/// Milliseconds since the epoch, as Bun's `mtimeMs` gives them.
pub(crate) fn mtime_ms(meta: &fs::Metadata) -> f64 {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        meta.mtime() as f64 * 1000.0 + meta.mtime_nsec() as f64 / 1e6
    }
    #[cfg(not(unix))]
    {
        match meta.modified().ok().and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok()) {
            Some(since) => since.as_secs() as f64 * 1000.0 + since.subsec_nanos() as f64 / 1e6,
            None => 0.0,
        }
    }
}

struct Shared {
    mode: u32,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    by_real: HashMap<PathBuf, usize>,
    dirs: Vec<Option<Dir>>,
}

impl Shared {
    /// The index of the folder `path` really is, and whether it is new (to be read).
    fn claim(&self, path: &Path) -> Option<(usize, bool)> {
        let real = fs::canonicalize(path).ok()?;
        let mut state = self.state.lock().expect("walk state");
        if let Some(&index) = state.by_real.get(&real) {
            return Some((index, false));
        }
        let index = state.dirs.len();
        state.dirs.push(None);
        state.by_real.insert(real, index);
        Some((index, true))
    }
}

/// How many entries of one folder are `stat`ed on one core before the rest are shared out.
const PARALLEL_STATS: usize = 64;

fn read(shared: &Shared, path: &Path) -> (Dir, Vec<(usize, PathBuf)>) {
    let reader = match fs::read_dir(path) {
        Ok(reader) => reader,
        Err(_) => return (Dir { listed: false, entries: Vec::new() }, Vec::new()),
    };
    let mut entries: Vec<Entry> = Vec::new();
    for item in reader {
        let Ok(item) = item else { continue };
        let name = item.file_name().to_string_lossy().into_owned();
        if skipped(&name) {
            continue;
        }
        let kind = match item.file_type() {
            Ok(kind) if kind.is_dir() => TYPE_DIR,
            Ok(kind) if kind.is_file() => TYPE_FILE,
            Ok(kind) if kind.is_symlink() => TYPE_LINK,
            _ => TYPE_OTHER,
        };
        entries.push(Entry { name, kind, stat: STAT_NONE, mtime: 0.0, child: -1 });
    }
    let stat_one = |entry: &mut Entry| {
        let wanted = shared.mode != MODE_LIST || entry.kind == TYPE_DIR || entry.kind == TYPE_LINK || (entry.kind == TYPE_FILE && listed_file(&entry.name));
        if !wanted {
            return None;
        }
        let full = path.join(&entry.name);
        let Ok(meta) = fs::metadata(&full) else { return None };
        entry.mtime = mtime_ms(&meta);
        entry.stat = if meta.is_dir() {
            STAT_DIR
        } else if meta.is_file() {
            STAT_FILE
        } else {
            STAT_OTHER
        };
        if entry.stat != STAT_DIR {
            return None;
        }
        let (index, new) = shared.claim(&full)?;
        entry.child = index as i32;
        new.then_some((index, full))
    };
    let next: Vec<(usize, PathBuf)> = if entries.len() > PARALLEL_STATS {
        entries.par_iter_mut().filter_map(stat_one).collect()
    } else {
        entries.iter_mut().filter_map(stat_one).collect()
    };
    (Dir { listed: true, entries }, next)
}

fn visit<'s>(scope: &rayon::Scope<'s>, shared: &'s Shared, index: usize, path: PathBuf) {
    let (dir, next) = read(shared, &path);
    shared.state.lock().expect("walk state").dirs[index] = Some(dir);
    for (child, child_path) in next {
        scope.spawn(move |scope| visit(scope, shared, child, child_path));
    }
}

/// Every folder under `root` (the root is folder 0), or nothing when the root's real path is unknown.
pub fn scan(root: &Path, mode: u32) -> Vec<Dir> {
    let shared = Shared { mode, state: Mutex::new(State::default()) };
    let Some((index, _)) = shared.claim(root) else { return Vec::new() };
    rayon::scope(|scope| visit(scope, &shared, index, root.to_path_buf()));
    shared.state.into_inner().expect("walk state").dirs.into_iter().map(|dir| dir.unwrap_or_default()).collect()
}

#[cfg(test)]
#[path = "walk_tests.rs"]
mod tests;
