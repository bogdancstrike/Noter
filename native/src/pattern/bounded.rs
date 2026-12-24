//! Patterns that need backtracking (look-around, back-references), in `fancy-regex`: it counts
//! its steps and gives up at a limit, so every search ends (docs/adr/0004-patterns-across-notes.md).

use crate::limits::{PATTERN_NOTE, PATTERN_STEPS};
use fancy_regex::{Regex, RegexBuilder};
use std::time::Instant;

/// The text was not searched to its end: the pattern is too slow for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GaveUp;

/// How long the search of one note may go on.
#[derive(Clone, Copy)]
pub struct Patience(Instant);

impl Patience {
    pub fn for_note() -> Patience {
        Patience(Instant::now() + PATTERN_NOTE)
    }

    pub(super) fn is_over(self) -> bool {
        Instant::now() > self.0
    }
}

/// Looking for a start costs a step for each character: a long text gets more of them.
const STEPS_A_BYTE: usize = 4;

#[derive(Clone)]
pub(super) struct Bounded {
    source: String,
    regex: Regex,
}

fn build(source: &str, steps: usize) -> Result<Regex, String> {
    RegexBuilder::new(source).backtrack_limit(steps).build().map_err(|error| error.to_string())
}

impl Bounded {
    pub(super) fn new(source: String) -> Result<Bounded, String> {
        Ok(Bounded { regex: build(&source, PATTERN_STEPS)?, source })
    }

    /// The next match from `at` on, each found until `found` answers false.
    pub(super) fn each(&self, text: &str, patience: Patience, mut found: impl FnMut(usize, usize) -> bool) -> Result<(), GaveUp> {
        let steps = text.len().saturating_mul(STEPS_A_BYTE);
        let longer = if steps > PATTERN_STEPS { Some(build(&self.source, steps).map_err(|_| GaveUp)?) } else { None };
        let regex = longer.as_ref().unwrap_or(&self.regex);
        let mut at = 0;
        while at <= text.len() {
            if patience.is_over() {
                return Err(GaveUp);
            }
            let Some(m) = regex.find_from_pos(text, at).map_err(|_| GaveUp)? else { break };
            if m.start() == m.end() {
                at = super::after(text, m.start());
                continue;
            }
            if !found(m.start(), m.end()) {
                break;
            }
            at = m.end();
        }
        Ok(())
    }
}
