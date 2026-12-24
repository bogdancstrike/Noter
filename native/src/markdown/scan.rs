//! `src/shared/mdscan.ts`: looking ahead in a line or paragraph of
//! Markdown, each answer kept until the reader has passed it, so a text of
//! nothing but openings is not scanned once for each.

use rustc_hash::FxHashMap;

struct Runs {
    starts: Vec<usize>,
    passed: usize,
}

pub struct Ahead<'a> {
    src: &'a str,
    /// needle, asked from, found at
    seen: Vec<(&'static str, usize, Option<usize>)>,
    /// Where each run of backticks starts, by its length.
    ticks: Option<FxHashMap<usize, Runs>>,
}

impl<'a> Ahead<'a> {
    pub fn new(src: &'a str) -> Self {
        Ahead { src, seen: Vec::new(), ticks: None }
    }

    /// The first `needle` at or after `from`.
    pub fn next(&mut self, needle: &'static str, from: usize) -> Option<usize> {
        let slot = self.seen.iter().position(|(word, _, _)| *word == needle);
        if let Some((_, asked, at)) = slot.map(|slot| self.seen[slot]) {
            if asked <= from && at.map_or(true, |at| at >= from) {
                return at;
            }
        }
        let at = self.src.as_bytes().get(from..).and_then(|rest| memchr::memmem::find(rest, needle.as_bytes())).map(|at| at + from);
        match slot {
            Some(slot) => self.seen[slot] = (needle, from, at),
            None => self.seen.push((needle, from, at)),
        }
        at
    }

    /// The run of exactly `length` backticks that closes a code span whose text starts at `from`.
    pub fn closing_ticks(&mut self, length: usize, from: usize) -> Option<usize> {
        let src = self.src;
        let runs = self.ticks.get_or_insert_with(|| tick_runs(src)).get_mut(&length)?;
        while runs.starts.get(runs.passed).is_some_and(|&start| start < from) {
            runs.passed += 1;
        }
        runs.starts.get(runs.passed).copied()
    }
}

fn tick_runs(src: &str) -> FxHashMap<usize, Runs> {
    let b = src.as_bytes();
    let mut out: FxHashMap<usize, Runs> = FxHashMap::default();
    let mut from = 0;
    while let Some(at) = memchr::memchr(b'`', &b[from..]).map(|at| at + from) {
        let length = run_length(b, at);
        out.entry(length).or_insert_with(|| Runs { starts: Vec::new(), passed: 0 }).starts.push(at);
        from = at + length;
    }
    out
}

/// How many times the byte at `at` stands there in a row.
pub fn run_length(b: &[u8], at: usize) -> usize {
    b[at..].iter().take_while(|&&c| c == b[at]).count()
}
