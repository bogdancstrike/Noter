//! A person's query or pattern over the text of notes, with JavaScript's meaning
//! (`shared/search.ts` `compilePattern`, `replace.ts` `findAll`), and always with an end:
//!
//! - text, and every pattern the `regex` crate can run, take time that grows with the text;
//! - look-around and back-references run in an engine that backtracks, counted
//!   (pattern/bounded.rs): a text on which the count runs out is `GaveUp`, never "no match".
//!
//! Positions are UTF-8 byte offsets.

mod bounded;
mod class;
mod groups;
mod translate;
#[cfg(test)]
#[path = "pattern_tests.rs"]
mod tests;

pub use bounded::{GaveUp, Patience};
pub(crate) use class::JS_SPACE;

use bounded::Bounded;
use class::literal;
use regex::{Regex, RegexBuilder};
use std::sync::{Arc, OnceLock};
use translate::translate;

const TOO_BIG: usize = 64 << 20;

/// Where the character at `at` ends (one past the text's end).
fn after(text: &str, at: usize) -> usize {
    at + text[at..].chars().next().map_or(1, char::len_utf8)
}

/// The members of `\w` that only a search without case has.
fn has_folded_word(text: &str) -> bool {
    !text.is_ascii() && text.contains(['\u{17F}', '\u{212A}'])
}

/// Whether `ch` is in `[\p{L}\p{N}_]`; without case, as JavaScript's `i` reads the class (its
/// members' case foldings too: U+0345, which folds to ι, is a word character then).
fn word_char(ch: char, case_sensitive: bool) -> bool {
    static WORD: OnceLock<[Regex; 2]> = OnceLock::new();
    let [exact, folded] = WORD.get_or_init(|| [r"^[\p{L}\p{N}_]$", r"(?i)^[\p{L}\p{N}_]$"].map(|class| Regex::new(class).expect("the word class compiles")));
    (if case_sensitive { exact } else { folded }).is_match(ch.encode_utf8(&mut [0u8; 4]))
}

/// A pattern whose time grows with the text.
#[derive(Clone)]
struct Linear {
    regex: Regex,
    whole_word: bool,
    case_sensitive: bool,
}

#[derive(Clone)]
enum Engine {
    Linear(Linear),
    Bounded(Arc<Bounded>),
    /// `\b` without case: linear, but for a text that holds ſ or the Kelvin sign.
    Both(Linear, Arc<Bounded>),
}

/// A query compiled. A clone has its own cache (a thread searching with its own clone does not
/// wait on the others).
#[derive(Clone)]
pub struct Matcher(Engine);

impl Linear {
    fn new(source: &str, case_sensitive: bool, whole_word: bool) -> Result<Linear, String> {
        let core = if case_sensitive { format!("(?:{source})") } else { format!("(?i:{source})") };
        // The look-ahead `(?![\p{L}\p{N}_])` as a character taken (or the end): the same choice
        // among the pattern's alternatives as a backtracking engine makes; the match ends before it.
        // Without case the class is read as JavaScript's `i` reads it (see `word_char`).
        let next = if case_sensitive { r"[^\p{L}\p{N}_]" } else { r"(?i:[^\p{L}\p{N}_])" };
        let pattern = if whole_word { format!(r"({core})(?:{next}|\z)") } else { core };
        let regex = RegexBuilder::new(&pattern).size_limit(TOO_BIG).dfa_size_limit(TOO_BIG).build().map_err(|error| error.to_string())?;
        Ok(Linear { regex, whole_word, case_sensitive })
    }

    /// The next match at or after `at` that is a whole word where that is asked for.
    fn next(&self, text: &str, mut at: usize) -> Option<(usize, usize)> {
        if !self.whole_word {
            return (at <= text.len()).then(|| self.regex.find_at(text, at)).flatten().map(|m| (m.start(), m.end()));
        }
        while at <= text.len() {
            let whole = self.regex.find_at(text, at)?;
            // The core is the match less the character taken after it, unless the match
            // reaches the end (that character, or `\z`): only then are the groups needed.
            let core = if whole.end() < text.len() {
                let last = text[..whole.end()].chars().next_back().map_or(0, char::len_utf8);
                (whole.start(), whole.end() - last)
            } else {
                let core = self.regex.captures_at(text, at)?.get(1)?;
                (core.start(), core.end())
            };
            let before = text[..core.0].chars().next_back();
            if !before.is_some_and(|ch| word_char(ch, self.case_sensitive)) {
                return Some(core);
            }
            // The look-behind failed here: the next match starts later.
            at = after(text, core.0);
        }
        None
    }

    /// Every match that holds text, each after the last, until `found` answers false.
    fn each(&self, text: &str, mut found: impl FnMut(usize, usize) -> bool) {
        let mut at = 0;
        while let Some((start, end)) = self.next(text, at) {
            if start == end {
                at = after(text, start);
                continue;
            }
            if !found(start, end) {
                break;
            }
            at = end;
        }
    }
}

fn bounded(query: &str, case_sensitive: bool, whole_word: bool) -> Result<Arc<Bounded>, String> {
    let source = translate(query, case_sensitive, true).ok_or("it holds something only the page's own Find can read")?.source;
    let source = if whole_word { format!(r"(?<![\p{{L}}\p{{N}}_])(?:{source})(?![\p{{L}}\p{{N}}_])") } else { source };
    let source = if case_sensitive { source } else { format!("(?i:{source})") };
    Bounded::new(source).map(Arc::new)
}

impl Matcher {
    /// `Err` says why a pattern cannot be searched for; `Ok(None)` for an empty query (it matches nothing).
    pub fn new(query: &str, case_sensitive: bool, whole_word: bool, regex: bool) -> Result<Option<Matcher>, String> {
        if query.is_empty() {
            return Ok(None);
        }
        Matcher::compile(query, case_sensitive, whole_word, regex).map(Some).map_err(|error| format!("This pattern cannot be searched for across notes: {error}."))
    }

    fn compile(query: &str, case_sensitive: bool, whole_word: bool, regex: bool) -> Result<Matcher, String> {
        if !regex {
            let mut source = String::new();
            query.chars().for_each(|ch| literal(ch, &mut source));
            return Ok(Matcher(Engine::Linear(Linear::new(&source, case_sensitive, whole_word)?)));
        }
        let read = translate(query, case_sensitive, false).ok_or("it holds something only the page's own Find can read")?;
        if read.backtracks {
            return Ok(Matcher(Engine::Bounded(bounded(query, case_sensitive, whole_word)?)));
        }
        let linear = Linear::new(&read.source, case_sensitive, whole_word)?;
        Ok(Matcher(if read.folded_boundary { Engine::Both(linear, bounded(query, case_sensitive, whole_word)?) } else { Engine::Linear(linear) }))
    }

    /// Whether a text may be given up on: such a search can take long (`apart`).
    pub fn may_give_up(&self) -> bool {
        matches!(self.0, Engine::Bounded(_))
    }

    /// Runs parallel work with this matcher: on threads of its own (half of them) when it may be
    /// slow, so that the requests that need the shared ones are still answered.
    pub fn apart<T: Send>(&self, work: impl FnOnce() -> T + Send) -> T {
        let threads = (rayon::current_num_threads() / 2).max(1);
        match self.may_give_up().then(|| rayon::ThreadPoolBuilder::new().num_threads(threads).build()) {
            Some(Ok(own)) => own.install(work),
            _ => work(),
        }
    }

    /// The first `limit` matches in `text`, handed to `found` one by one, as `replace.ts` `findAll`
    /// finds them: from the start, each after the last, empty ones skipped. How many there were.
    pub fn find_each(&self, text: &str, limit: usize, patience: Patience, mut found: impl FnMut(usize, usize)) -> Result<usize, GaveUp> {
        let mut count = 0;
        if limit == 0 {
            return Ok(0);
        }
        let take = |start, end| {
            found(start, end);
            count += 1;
            count < limit
        };
        match &self.0 {
            Engine::Linear(linear) => linear.each(text, take),
            Engine::Both(linear, _) if !has_folded_word(text) => linear.each(text, take),
            Engine::Bounded(bounded) | Engine::Both(_, bounded) => bounded.each(text, patience, take)?,
        }
        Ok(count)
    }
}

/// A pattern without look-around tested on one line of text, case ignored (the File mask's globs).
pub fn compile_simple(pattern: &str) -> Option<Regex> {
    let read = translate(pattern, false, false).filter(|read| !read.backtracks)?;
    Regex::new(&format!("(?i:{})", read.source)).ok()
}
