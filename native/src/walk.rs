//! The folder walk behind the vault (`src/bun/vault.ts`): every folder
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

use napi::bindgen_prelude::{Float64Array, Int32Array, Uint32Array, Uint8Array};
use napi_derive::napi;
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
fn mtime_ms(meta: &fs::Metadata) -> f64 {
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

/* ------------------------------------------------------------------ *
 * Sorting names as the app's collator does
 *
 * `vault.ts` sorts names with `Intl.Collator(undefined, { numeric: true,
 * sensitivity: "base" })`. For names of printable ASCII only, in a
 * locale with no contractions there, that order is: each character's
 * primary weight in turn (upper and lower case alike), a run of digits
 * compared as the number it spells (leading zeros not counted), and the
 * shorter of two names that agree first. The weights (`ranks`, by
 * character code, 0 for one not known) are taken from the collator
 * itself in JavaScript, which also checks this order against it on probe
 * names before handing them over; a folder with any other name is
 * sorted in JavaScript.
 * ------------------------------------------------------------------ */

/** Longest run of digits compared here (the collator's own limit is far above). */
const MAX_DIGITS: usize = 30;

/** Whether every name can be compared with `ranks` alone. */
pub fn sortable(name: &str, ranks: &[u8]) -> bool {
    let mut run = 0;
    for &byte in name.as_bytes() {
        if byte >= 128 || ranks.get(byte as usize).copied().unwrap_or(0) == 0 {
            return false;
        }
        run = if byte.is_ascii_digit() { run + 1 } else { 0 };
        if run > MAX_DIGITS {
            return false;
        }
    }
    true
}

/// The collator's order of two sortable names.
pub fn compare_names(a: &str, b: &str, ranks: &[u8]) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let (a, b) = (a.as_bytes(), b.as_bytes());
    let (mut i, mut j) = (0, 0);
    loop {
        match (i < a.len(), j < b.len()) {
            (false, false) => return Ordering::Equal,
            (false, true) => return Ordering::Less,
            (true, false) => return Ordering::Greater,
            _ => {}
        }
        let (x, y) = (a[i], b[j]);
        if x.is_ascii_digit() && y.is_ascii_digit() {
            let run = |text: &[u8], mut at: usize| {
                while at < text.len() && text[at] == b'0' {
                    at += 1;
                }
                let from = at;
                while at < text.len() && text[at].is_ascii_digit() {
                    at += 1;
                }
                (from, at)
            };
            // Leading zeros skipped (a run of zeros only is the number 0, of no digits).
            let (from_a, end_a) = run(a, i);
            let (from_b, end_b) = run(b, j);
            let order = (end_a - from_a).cmp(&(end_b - from_b)).then_with(|| a[from_a..end_a].cmp(&b[from_b..end_b]));
            if order != Ordering::Equal {
                return order;
            }
            i = end_a;
            j = end_b;
            continue;
        }
        // A number stands where the digits stand: against anything else, any digit's weight will do.
        let order = ranks[x as usize].cmp(&ranks[y as usize]);
        if order != Ordering::Equal {
            return order;
        }
        i += 1;
        j += 1;
    }
}

/// A stable sort of `names` by the collator's order: the indices, in order.
pub fn sort_order(names: &[&str], ranks: &[u8]) -> Option<Vec<u32>> {
    if !names.iter().all(|name| sortable(name, ranks)) {
        return None;
    }
    let mut order: Vec<u32> = (0..names.len() as u32).collect();
    order.sort_by(|&x, &y| compare_names(names[x as usize], names[y as usize], ranks));
    Some(order)
}

/// For the tests: `names` sorted by the collator's order (indices), or null when one cannot be.
#[napi]
pub fn sort_names(names: Vec<String>, ranks: Uint8Array) -> Option<Uint32Array> {
    let names: Vec<&str> = names.iter().map(|name| name.as_str()).collect();
    sort_order(&names, &ranks).map(|order| order.into())
}

#[napi(object)]
pub struct FolderScan {
    /// Each entry's name followed by a NUL, folder by folder.
    pub names: String,
    pub types: Uint8Array,
    pub stats: Uint8Array,
    pub mtimes: Float64Array,
    pub children: Int32Array,
    /// Folder `d`'s entries are `entry_at[d]..entry_at[d + 1]`.
    pub entry_at: Uint32Array,
    /// Whether folder `d` could be read.
    pub listed: Uint8Array,
    /// With `ranks`: folder `d`'s entries in the collator's order are `order[entry_at[d]..entry_at[d + 1]]`
    /// (entry numbers), when `sorted[d]` is 1.
    pub order: Uint32Array,
    pub sorted: Uint8Array,
}

/// The folders under `root` (see the module's comment); `mode` 0 `stat`s every entry, 1 what the explorer lists.
#[napi]
pub fn scan_folder(root: String, mode: u32, ranks: Option<Uint8Array>) -> FolderScan {
    let dirs = scan(Path::new(&root), mode);
    let ranks: Option<Vec<u8>> = ranks.map(|ranks| ranks.to_vec());
    let orders: Vec<Option<Vec<u32>>> = match &ranks {
        Some(ranks) => dirs
            .par_iter()
            .map(|dir| {
                let names: Vec<&str> = dir.entries.iter().map(|entry| entry.name.as_str()).collect();
                sort_order(&names, ranks)
            })
            .collect(),
        None => vec![None; dirs.len()],
    };
    let count: usize = dirs.iter().map(|dir| dir.entries.len()).sum();
    let mut names = String::with_capacity(count * 16);
    let mut types = Vec::with_capacity(count);
    let mut stats = Vec::with_capacity(count);
    let mut mtimes = Vec::with_capacity(count);
    let mut children = Vec::with_capacity(count);
    let mut entry_at = Vec::with_capacity(dirs.len() + 1);
    let mut listed = Vec::with_capacity(dirs.len());
    let mut order = Vec::with_capacity(if ranks.is_some() { count } else { 0 });
    let mut sorted = Vec::with_capacity(dirs.len());
    entry_at.push(0u32);
    for (dir, sorted_order) in dirs.iter().zip(orders) {
        listed.push(dir.listed as u8);
        let base = types.len() as u32;
        sorted.push(sorted_order.is_some() as u8);
        if let Some(sorted_order) = sorted_order {
            order.extend(sorted_order.into_iter().map(|at| base + at));
        } else if ranks.is_some() {
            order.extend(base..base + dir.entries.len() as u32);
        }
        for entry in &dir.entries {
            names.push_str(&entry.name);
            names.push('\0');
            types.push(entry.kind);
            stats.push(entry.stat);
            mtimes.push(entry.mtime);
            children.push(entry.child);
        }
        entry_at.push(types.len() as u32);
    }
    FolderScan {
        names,
        types: types.into(),
        stats: stats.into(),
        mtimes: mtimes.into(),
        children: children.into(),
        entry_at: entry_at.into(),
        listed: listed.into(),
        order: order.into(),
        sorted: sorted.into(),
    }
}

#[cfg(test)]
#[path = "walk_tests.rs"]
mod tests;
