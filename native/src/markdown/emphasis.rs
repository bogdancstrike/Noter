//! `src/shared/mdemphasis.ts`: which `*`, `_`, `~~` and `==` open and
//! close what. Runs are paired from the inside out, as CommonMark does,
//! and a run that finds nothing to close is remembered: no later one of its
//! sort looks that far back again, so the cost follows the number of runs.

use super::js::{char_at, char_before, is_alnum_unit, is_ws, trim};
use rustc_hash::FxHashMap;

/// A run of one delimiter character.
pub struct Run {
    mark: u8,
    /// How long it is, and how much of it has no partner.
    length: usize,
    left: usize,
    pub can_open: bool,
    can_close: bool,
    /// The same on both sides, a word or punctuation: nothing says whether it opens or closes.
    even: bool,
    /// Punctuation before and a word after: it looks like an opening, so it closes only what is as long as itself.
    late: bool,
    /// How many of its characters each pair took, the innermost first.
    pub opens: Vec<u8>,
    pub closes: Vec<u8>,
}

/// The run of `length` bytes at `at`, in the text `src`.
pub fn run_at(src: &str, at: usize, length: usize) -> Run {
    let mark = src.as_bytes()[at];
    let before = char_before(src, at);
    let after = char_at(src, at + length);
    let (word_before, word_after) = (is_alnum_unit(before), is_alnum_unit(after));
    let solid = |c: Option<char>| c.is_some_and(|c| !is_ws(c));
    let word = mark == b'_';
    // `(**x`: the bracket has just opened, so the run opens too. Before a space it can only close (`**max(** a`).
    let bracketed = matches!(before, Some('(' | '[' | '{')) && solid(after);
    Run {
        mark,
        length,
        left: length,
        can_open: solid(after) && !(word && word_before),
        can_close: solid(before) && !bracketed && !(word && word_after),
        even: solid(before) && solid(after) && word_before == word_after,
        late: !word_before && word_after,
        opens: Vec::new(),
        closes: Vec::new(),
    }
}

impl Run {
    /// `~` and `=` mean something only in twos.
    fn least(&self) -> usize {
        if matches!(self.mark, b'~' | b'=') { 2 } else { 1 }
    }

    /// Whether it may close `opener`. It asks for nothing that pairing changes, so a "no" stays one.
    fn closes_run(&self, opener: &Run) -> bool {
        if self.mark != opener.mark || (self.late && self.length != opener.length && !(opener.length == 3 && self.length == 2)) {
            return false;
        }
        // CommonMark's rule of three: `*a**b c*` is one emphasis, its `**` text.
        if opener.least() == 2 || !(opener.even || self.even) {
            return true;
        }
        (opener.length + self.length) % 3 != 0 || (opener.length % 3 == 0 && self.length % 3 == 0)
    }
}

/// Pairs the runs of one text, given in its order.
pub fn pair_runs(runs: &mut [Run]) {
    let mut open: Vec<usize> = Vec::new();
    // For each sort of closer, the run before which nothing it could close is left.
    let mut floor: FxHashMap<(u8, bool, bool, usize), usize> = FxHashMap::default();
    for index in 0..runs.len() {
        let (before, rest) = runs.split_at_mut(index);
        let run = &mut rest[0];
        if run.can_close {
            let sort = (run.mark, run.even, run.late, if run.late { run.length } else { run.length % 3 });
            while run.left >= run.least() {
                let stop = floor.get(&sort).copied().unwrap_or(0);
                let found = open.iter().enumerate().rev().take_while(|(_, &at)| at >= stop).find(|(_, &at)| run.closes_run(&before[at]));
                let Some((slot, &at)) = found else {
                    floor.insert(sort, index);
                    break;
                };
                let opener = &mut before[at];
                let size = if opener.left >= 2 && run.left >= 2 { 2 } else { 1 };
                opener.opens.push(size);
                run.closes.push(size);
                opener.left -= size as usize;
                run.left -= size as usize;
                // What opened in between closes nowhere.
                open.truncate(if opener.left >= opener.least() { slot + 1 } else { slot });
            }
        }
        if run.can_open && run.left >= run.least() {
            open.push(index);
        }
    }
}

/// Emphasis nested deeper than this is left as it was typed.
const DEEPEST: usize = 100;

/// Writes paired runs as tags, in the order of the text.
#[derive(Default)]
pub struct RunWriter {
    depth: usize,
}

impl RunWriter {
    pub fn write(&mut self, run: &Run, out: &mut String) {
        let typed = |out: &mut String, size: usize| out.extend(std::iter::repeat(run.mark as char).take(size));
        let tag = |out: &mut String, depth: usize, start: &str, size: u8| {
            if depth > DEEPEST {
                return typed(out, size as usize);
            }
            out.push_str(start);
            out.push_str(match (run.mark, size) {
                (b'~', _) => "s>",
                (b'=', _) => "mark>",
                (_, 2) => "b>",
                _ => "i>",
            });
        };
        for &size in &run.closes {
            tag(out, self.depth, "</", size);
            self.depth -= 1;
        }
        typed(out, run.left);
        for &size in run.opens.iter().rev() {
            self.depth += 1;
            tag(out, self.depth, "<", size);
        }
    }
}

/// `wrapped`: text inside a pair of marks, the spaces at its edges kept outside them.
pub fn wrapped(text: &str, mark: &str) -> String {
    let inner = trim(text);
    if inner.is_empty() {
        return text.to_owned();
    }
    let start = inner.as_ptr() as usize - text.as_ptr() as usize;
    format!("{}{mark}{inner}{mark}{}", &text[..start], &text[start + inner.len()..])
}
