//! Replace across notes, the search half: how many matches each note
//! file holds, read and searched on every core (`src/bun/replacerpc.ts`).
//!
//! The planner in script (`shared/replaceplan.ts`) stays the one that
//! says what each match becomes, with its context: it now runs only on
//! the files this finds a match in, so the files with none (nearly all,
//! in a big library) are never parsed in script. For that the count must
//! never be 0 where the planner would find a match. Where this cannot be
//! sure it says "undecided" and the planner reads the file:
//!
//! - a regular expression is translated from JavaScript's syntax (the
//!   `u` flag, as `shared/search.ts` `compilePattern` compiles it) only
//!   where the `regex` crate means the same: no lookaround, no
//!   backreferences, `\b` only when case matters (with `i` JavaScript's
//!   word characters gain `ſ` and the Kelvin sign). Any other pattern is
//!   not supported and the whole search is done in script;
//! - rich text is read as `shared/replace.ts` `htmlText` reads it (the
//!   runs between tags, entities decoded), but only where the app's
//!   `sanitizeHtml` (which runs when a note is read) cannot change that
//!   text: every tag one it keeps, no comments, no stray `<`, no `>`
//!   inside a quoted attribute, no long numeric entity. Other rich text
//!   leaves the file undecided;
//! - review comments are all counted, also those reading the note would
//!   drop (an empty one, a thread without an id): more, never fewer;
//! - a note that is not JSON `serde_json` reads (a lone surrogate
//!   escape), or an old single-canvas note, is undecided.
//!
//! Positions are UTF-8 byte offsets inside; `find_matches_utf16` gives
//! JavaScript's UTF-16 ones for the differential tests
//! (`src/bun/replace.native.test.ts`).

use napi::bindgen_prelude::{Uint32Array, Uint8Array};
use napi_derive::napi;
use rayon::prelude::*;
use regex::{Regex, RegexBuilder};
use serde_json::Value;
use std::collections::HashSet;
use std::sync::OnceLock;

/// A file the planner must read itself.
pub const UNDECIDED: u32 = u32::MAX;
/// Matches found in one field at most (`replace.ts` `findAll`).
const MAX_FOUND: usize = 100_000;

/// JavaScript's `\s` (and what `trim` removes).
const JS_SPACE: &str = r"\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";

pub fn is_js_space(ch: char) -> bool {
    matches!(ch, '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}')
}

/* ------------------------------------------------------------------ *
 * JavaScript patterns
 * ------------------------------------------------------------------ */

/// A literal character in `regex` syntax, inside or outside a class.
fn literal(ch: char, out: &mut String) {
    if ch.is_ascii_alphanumeric() {
        out.push(ch);
    } else {
        out.push_str(&format!("\\x{{{:X}}}", ch as u32));
    }
}

/// General categories a `\p{…}` may name (JavaScript and `regex` agree on them).
const CATEGORIES: &[&str] = &[
    "L", "Lu", "Ll", "Lt", "Lm", "Lo", "M", "Mn", "Mc", "Me", "N", "Nd", "Nl", "No", "P", "Pc", "Pd", "Ps", "Pe", "Pi", "Pf", "Po", "S", "Sm", "Sc", "Sk", "So", "Z", "Zs", "Zl", "Zp",
];
/// Those whose members do not change with case folding (allowed when case does not matter).
const FOLD_SAFE: &[&str] = &["L", "N", "Nd", "Nl", "No", "P", "S", "Z", "Zs", "Zl", "Zp"];

struct Translator<'a> {
    chars: Vec<char>,
    at: usize,
    case_sensitive: bool,
    _src: &'a str,
}

/// One class atom: a character, or a class of its own (`\d`, `\p{L}`).
enum Atom {
    Char(char),
    Set(String),
}

impl<'a> Translator<'a> {
    fn peek(&self) -> Option<char> {
        self.chars.get(self.at).copied()
    }

    fn next(&mut self) -> Option<char> {
        let ch = self.peek()?;
        self.at += 1;
        Some(ch)
    }

    fn hex(&mut self, digits: usize) -> Option<u32> {
        let mut value = 0u32;
        for _ in 0..digits {
            value = value * 16 + self.next()?.to_digit(16)?;
        }
        Some(value)
    }

    /// `\u` and what follows: a code point, a surrogate pair joined; a lone surrogate is not supported.
    fn unicode_escape(&mut self) -> Option<char> {
        if self.peek() == Some('{') {
            self.at += 1;
            let mut value = 0u32;
            let mut count = 0;
            while let Some(ch) = self.next() {
                if ch == '}' {
                    break;
                }
                value = value.checked_mul(16)?.checked_add(ch.to_digit(16)?)?;
                count += 1;
            }
            if count == 0 {
                return None;
            }
            return char::from_u32(value);
        }
        let high = self.hex(4)?;
        if (0xD800..0xDC00).contains(&high) {
            if self.chars.get(self.at) == Some(&'\\') && self.chars.get(self.at + 1) == Some(&'u') {
                let save = self.at;
                self.at += 2;
                if let Some(low) = self.hex(4) {
                    if (0xDC00..0xE000).contains(&low) {
                        return char::from_u32(0x10000 + ((high - 0xD800) << 10) + (low - 0xDC00));
                    }
                }
                self.at = save;
            }
            return None;
        }
        char::from_u32(high)
    }

    fn property(&mut self, negated: bool) -> Option<String> {
        if self.next()? != '{' {
            return None;
        }
        let mut name = String::new();
        loop {
            let ch = self.next()?;
            if ch == '}' {
                break;
            }
            name.push(ch);
        }
        let name = name.strip_prefix("General_Category=").or_else(|| name.strip_prefix("gc=")).unwrap_or(&name).to_owned();
        if !CATEGORIES.contains(&name.as_str()) {
            return None;
        }
        if !self.case_sensitive && !FOLD_SAFE.contains(&name.as_str()) {
            return None;
        }
        // Without case JavaScript folds `\P{…}`'s own set (U+0345, not a letter, folds to ι, so `\P{L}`
        // takes ι too), the `regex` crate negates the folded class: alike only for sets no folding leaves.
        if negated && !self.case_sensitive && name.starts_with('L') {
            return None;
        }
        Some(format!("\\{}{{{}}}", if negated { 'P' } else { 'p' }, name))
    }

    /// An escape after `\`; `in_class` for one inside `[…]`.
    fn escape(&mut self, in_class: bool) -> Option<Atom> {
        let ch = self.next()?;
        Some(match ch {
            'd' => Atom::Set("0-9".into()),
            'w' => Atom::Set("A-Za-z0-9_".into()),
            's' => Atom::Set(JS_SPACE.into()),
            'D' | 'W' | 'S' if !in_class => Atom::Set(format!(
                "^{}",
                match ch {
                    'D' => "0-9",
                    'W' => "A-Za-z0-9_",
                    _ => JS_SPACE,
                }
            )),
            'p' | 'P' => Atom::Set(self.property(ch == 'P')?),
            't' => Atom::Char('\t'),
            'n' => Atom::Char('\n'),
            'v' => Atom::Char('\u{0B}'),
            'f' => Atom::Char('\u{0C}'),
            'r' => Atom::Char('\r'),
            'b' if in_class => Atom::Char('\u{08}'),
            '-' if in_class => Atom::Char('-'),
            '0' if !self.peek().is_some_and(|next| next.is_ascii_digit()) => Atom::Char('\0'),
            'x' => Atom::Char(char::from_u32(self.hex(2)?)?),
            'u' => Atom::Char(self.unicode_escape()?),
            'c' => {
                let letter = self.next()?;
                if !letter.is_ascii_alphabetic() {
                    return None;
                }
                Atom::Char(char::from_u32(letter as u32 % 32)?)
            }
            '^' | '$' | '\\' | '.' | '*' | '+' | '?' | '(' | ')' | '[' | ']' | '{' | '}' | '|' | '/' => Atom::Char(ch),
            // Backreferences, \k<name>, \B and \b outside (handled by the caller), and anything else.
            _ => return None,
        })
    }

    fn class(&mut self, out: &mut String) -> Option<()> {
        // After the `[`.
        let negated = self.peek() == Some('^');
        if negated {
            self.at += 1;
        }
        if self.peek() == Some(']') {
            self.at += 1;
            // `[]` matches nothing; `[^]` anything.
            if negated {
                out.push_str("(?s:.)");
                return Some(());
            }
            return None;
        }
        let mut body = String::new();
        loop {
            let ch = self.next()?;
            if ch == ']' {
                break;
            }
            let first = if ch == '\\' { self.escape(true)? } else { Atom::Char(ch) };
            let is_range = self.peek() == Some('-') && self.chars.get(self.at + 1).is_some_and(|&next| next != ']');
            if is_range {
                self.at += 1;
                let ch = self.next()?;
                let last = if ch == '\\' { self.escape(true)? } else { Atom::Char(ch) };
                match (first, last) {
                    (Atom::Char(from), Atom::Char(to)) if from <= to => {
                        literal(from, &mut body);
                        body.push('-');
                        literal(to, &mut body);
                    }
                    _ => return None,
                }
                continue;
            }
            match first {
                Atom::Char(ch) => literal(ch, &mut body),
                Atom::Set(set) if set.starts_with('^') => return None,
                Atom::Set(set) => body.push_str(&set),
            }
        }
        out.push('[');
        if negated {
            out.push('^');
        }
        out.push_str(&body);
        out.push(']');
        Some(())
    }

    fn quantifier(&mut self, out: &mut String) -> Option<()> {
        // After the `{`: digits, optionally a comma and digits, then `}`.
        let digits = |this: &mut Self| {
            let mut text = String::new();
            while let Some(ch) = this.peek().filter(|ch| ch.is_ascii_digit()) {
                text.push(ch);
                this.at += 1;
            }
            text
        };
        let low = digits(self);
        if low.is_empty() {
            return None;
        }
        let mut text = low;
        if self.peek() == Some(',') {
            self.at += 1;
            text.push(',');
            text.push_str(&digits(self));
        }
        if self.next()? != '}' {
            return None;
        }
        out.push('{');
        out.push_str(&text);
        out.push('}');
        Some(())
    }

    fn translate(&mut self) -> Option<String> {
        let mut out = String::new();
        while let Some(ch) = self.next() {
            match ch {
                '\\' => {
                    if matches!(self.peek(), Some('b' | 'B')) {
                        let word = self.next()?;
                        if !self.case_sensitive {
                            return None;
                        }
                        out.push_str(if word == 'b' { r"(?-u:\b)" } else { r"(?-u:\B)" });
                        continue;
                    }
                    match self.escape(false)? {
                        Atom::Char(ch) => literal(ch, &mut out),
                        Atom::Set(set) => {
                            out.push('[');
                            out.push_str(&set);
                            out.push(']');
                        }
                    }
                }
                '.' => out.push_str(r"[^\n\r\x{2028}\x{2029}]"),
                '^' | '$' | '|' | '*' | '+' | '?' | ')' => out.push(ch),
                '(' => {
                    if self.peek() == Some('?') {
                        self.at += 1;
                        match self.next()? {
                            ':' => out.push_str("(?:"),
                            '<' if !matches!(self.peek(), Some('=' | '!')) => {
                                // A named group: a plain one here (nothing reads names).
                                let mut name = 0;
                                loop {
                                    let ch = self.next()?;
                                    if ch == '>' {
                                        break;
                                    }
                                    name += 1;
                                }
                                if name == 0 {
                                    return None;
                                }
                                out.push('(');
                            }
                            _ => return None, // lookaround, modifiers
                        }
                    } else {
                        out.push('(');
                    }
                }
                '{' => self.quantifier(&mut out)?,
                '}' | ']' => return None,
                '[' => self.class(&mut out)?,
                _ => literal(ch, &mut out),
            }
        }
        Some(out)
    }
}

/// A JavaScript pattern (`u` flag) in `regex` syntax, or None where the two would not match alike.
pub fn translate_js(pattern: &str, case_sensitive: bool) -> Option<String> {
    Translator { chars: pattern.chars().collect(), at: 0, case_sensitive, _src: pattern }.translate()
}

/// A query compiled as `shared/search.ts` `compilePattern` compiles it. A clone has its own
/// cache (a thread searching with its own clone does not wait on the others).
#[derive(Clone)]
pub struct Matcher {
    regex: Regex,
    whole_word: bool,
    case_sensitive: bool,
    /// The whole pattern in an ECMAScript engine (`regress`), for the patterns `regex` cannot
    /// read as JavaScript does (lookaround, backreferences, …): `Matcher::with_js`. The Rust back
    /// end (no script to fall back on) searches with it; `regex` above is then unused.
    js: Option<std::sync::Arc<regress::Regex>>,
}

/// `search.ts` `escapeRegex`: `.*+?^${}()|[]\\` escaped.
pub fn escape_js(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 8);
    for ch in value.chars() {
        if ".*+?^${}()|[]\\".contains(ch) {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

/// Whether `ch` is in `[\p{L}\p{N}_]`; without case, as JavaScript's `i` reads the class (its
/// members' case foldings too: U+0345, which folds to ι, is a word character then).
fn word_char(ch: char, case_sensitive: bool) -> bool {
    static WORD: OnceLock<[Regex; 2]> = OnceLock::new();
    let [exact, folded] = WORD.get_or_init(|| [Regex::new(r"^[\p{L}\p{N}_]$").expect("the word class compiles"), Regex::new(r"(?i)^[\p{L}\p{N}_]$").expect("the word class compiles")]);
    let mut buffer = [0u8; 4];
    (if case_sensitive { exact } else { folded }).is_match(ch.encode_utf8(&mut buffer))
}

impl Matcher {
    pub fn new(query: &str, case_sensitive: bool, whole_word: bool, regex: bool) -> Option<Matcher> {
        if query.is_empty() {
            return None;
        }
        let source = if regex { translate_js(query, case_sensitive)? } else { query.chars().fold(String::new(), |mut out, ch| {
            literal(ch, &mut out);
            out
        }) };
        let core = if case_sensitive { format!("(?:{source})") } else { format!("(?i:{source})") };
        // The look-ahead `(?![\p{L}\p{N}_])` as a character taken (or the end): the same choice
        // among the pattern's alternatives as a backtracking engine makes; the match ends before it.
        // Without case the class is read as JavaScript's `i` reads it (see `word_char`).
        let after = if case_sensitive { r"[^\p{L}\p{N}_]" } else { r"(?i:[^\p{L}\p{N}_])" };
        let pattern = if whole_word { format!(r"({core})(?:{after}|\z)") } else { core };
        let regex = RegexBuilder::new(&pattern).size_limit(64 << 20).dfa_size_limit(64 << 20).build().ok()?;
        Some(Matcher { regex, whole_word, case_sensitive, js: None })
    }

    /// `compilePattern`'s pattern as JavaScript reads it: `new` where the `regex` crate reads it
    /// alike, else the pattern in `regress` (an ECMAScript engine: lookaround, backreferences,
    /// named groups). `Err` with the engine's message for a pattern that does not compile;
    /// `Ok(None)` for an empty query (it matches nothing).
    pub fn with_js(query: &str, case_sensitive: bool, whole_word: bool, regex: bool) -> Result<Option<Matcher>, String> {
        if query.is_empty() {
            return Ok(None);
        }
        if let Some(fast) = Matcher::new(query, case_sensitive, whole_word, regex) {
            return Ok(Some(fast));
        }
        let mut source = if regex { query.to_owned() } else { escape_js(query) };
        if whole_word {
            source = format!(r"(?<![\p{{L}}\p{{N}}_])(?:{source})(?![\p{{L}}\p{{N}}_])");
        }
        let flags = if case_sensitive { "u" } else { "ui" };
        let js = regress::Regex::with_flags(&source, flags).map_err(|e| format!("Invalid regular expression: /{source}/{flags}: {e}"))?;
        static UNUSED: OnceLock<Regex> = OnceLock::new();
        let regex = UNUSED.get_or_init(|| Regex::new("x").expect("compiles")).clone();
        Ok(Some(Matcher { regex, whole_word, case_sensitive, js: Some(std::sync::Arc::new(js)) }))
    }

    /// Whether case matters.
    pub fn case_sensitive(&self) -> bool {
        self.case_sensitive
    }

    /// Whether this matcher runs in the ECMAScript engine (`with_js`).
    pub fn is_js(&self) -> bool {
        self.js.is_some()
    }

    /// Every match in `text` (byte offsets) as `replace.ts` `findAll` finds them: from the
    /// start, each after the last, empty ones skipped (the search goes on one character later).
    pub fn find_all(&self, text: &str) -> Vec<(usize, usize)> {
        let mut found = Vec::new();
        self.find_each(text, MAX_FOUND, |start, end| found.push((start, end)));
        found
    }

    /// The same, the first `limit` matches handed to `found` one by one; how many there were.
    pub fn find_each(&self, text: &str, limit: usize, mut found: impl FnMut(usize, usize)) -> usize {
        let mut count = 0;
        let mut at = 0;
        let step = |at: usize| at + text[at..].chars().next().map_or(1, char::len_utf8);
        if let Some(js) = &self.js {
            // As `exec` with the `g` flag: each match after the last; an empty one is passed by a whole character.
            while at <= text.len() && count < limit {
                let Some(m) = js.find_from(text, at).next() else { break };
                let (start, end) = (m.start(), m.end());
                if start == end {
                    if start >= text.len() {
                        break;
                    }
                    at = step(start);
                    continue;
                }
                found(start, end);
                count += 1;
                at = end;
            }
            return count;
        }
        while at <= text.len() && count < limit {
            let (start, end) = if self.whole_word {
                let Some(whole) = self.regex.find_at(text, at) else { break };
                // The core is the match less the character taken after it, unless the match
                // reaches the end (that character, or `\z`): only then are the groups needed.
                let core = if whole.end() < text.len() {
                    let last = text[..whole.end()].chars().next_back().map_or(0, char::len_utf8);
                    (whole.start(), whole.end() - last)
                } else {
                    let Some(caps) = self.regex.captures_at(text, at) else { break };
                    let core = caps.get(1).expect("the core group");
                    (core.start(), core.end())
                };
                let before = text[..core.0].chars().next_back();
                if before.is_some_and(|ch| word_char(ch, self.case_sensitive)) {
                    // The look-behind failed here: the next match starts later.
                    at = step(core.0);
                    continue;
                }
                core
            } else {
                let Some(found) = self.regex.find_at(text, at) else { break };
                (found.start(), found.end())
            };
            if start == end {
                at = step(start);
                continue;
            }
            found(start, end);
            count += 1;
            at = end;
        }
        count
    }
}

/* ------------------------------------------------------------------ *
 * Link targets (`replaceplan.ts` `wikiTargets`, `markdownLinkRanges`)
 * ------------------------------------------------------------------ */

fn wiki_pattern() -> &'static Regex {
    static WIKI: OnceLock<Regex> = OnceLock::new();
    WIKI.get_or_init(|| Regex::new(r"\[\[([^\[\]|\n]+)(\|[^\[\]\n]*)?\]\]").expect("wiki"))
}

pub fn wiki_targets(text: &str) -> Vec<(usize, usize)> {
    wiki_pattern().captures_iter(text).map(|caps| caps.get(1).map(|target| (target.start(), target.end())).expect("target")).collect()
}

struct MarkdownPatterns {
    destination: Regex,
    autolink: Regex,
    reference: Regex,
    bare_url: Regex,
}

fn markdown_patterns() -> &'static MarkdownPatterns {
    static PATTERNS: OnceLock<MarkdownPatterns> = OnceLock::new();
    PATTERNS.get_or_init(|| MarkdownPatterns {
        destination: Regex::new(&format!(r"\]\([{JS_SPACE}]*(<[^>\n]*>|[^){JS_SPACE}]+)")).expect("destination"),
        autolink: Regex::new(&format!(r"<([a-zA-Z][A-Za-z0-9_+.\-]*:[^>{JS_SPACE}]*)>")).expect("autolink"),
        reference: Regex::new(&format!(r"^ {{0,3}}\[[^\]\n]+\]:[ \t]*([^{JS_SPACE}]+)")).expect("reference"),
        bare_url: Regex::new(&format!(r#"(?-u:\b)(?:[hH][tT][tT][pP][sS]?|[fF][tT][pP]|[fF][iI][lL][eE]|[mM][aA][iI][lL][tT][oO]):[^{JS_SPACE}<>()\[\]"']+"#)).expect("bare url"),
    })
}

/// Where JavaScript's `^` with the `m` flag stands: the start and after every line end.
fn line_starts(text: &str) -> Vec<usize> {
    let mut out = vec![0];
    for (at, ch) in text.char_indices() {
        if matches!(ch, '\n' | '\r' | '\u{2028}' | '\u{2029}') {
            out.push(at + ch.len_utf8());
        }
    }
    out
}

pub fn markdown_link_ranges(text: &str) -> Vec<(usize, usize)> {
    let patterns = markdown_patterns();
    let mut out = wiki_targets(text);
    for caps in patterns.destination.captures_iter(text) {
        let target = caps.get(1).expect("destination");
        out.push((target.start(), target.end()));
    }
    for found in patterns.autolink.find_iter(text) {
        out.push((found.start(), found.end()));
    }
    // `[ref]: destination`, at the start of a line; a match ends the search for the lines it covers.
    let mut done = 0;
    for start in line_starts(text) {
        if start < done || start > text.len() {
            continue;
        }
        if let Some(caps) = patterns.reference.captures(&text[start..]) {
            let target = caps.get(1).expect("reference");
            out.push((start + target.start(), start + target.end()));
            done = start + caps.get(0).expect("whole").end();
        }
    }
    for found in patterns.bare_url.find_iter(text) {
        out.push((found.start(), found.end()));
    }
    out
}

fn overlaps(start: usize, end: usize, ranges: &[(usize, usize)]) -> bool {
    ranges.iter().any(|&(from, to)| start < to && end > from)
}

/// Matches in `text` not inside `skip`.
fn count_in(text: &str, matcher: &Matcher, skip: Option<&[(usize, usize)]>) -> u32 {
    let found = matcher.find_all(text);
    match skip {
        Some(ranges) if !ranges.is_empty() => found.iter().filter(|&&(start, end)| !overlaps(start, end, ranges)).count() as u32,
        _ => found.len() as u32,
    }
}

/* ------------------------------------------------------------------ *
 * Rich text, as the screen shows it
 * ------------------------------------------------------------------ */

/// Tags `sanitizeHtml` keeps (or renames to one it keeps).
const KEPT_TAGS: &[&str] = &["b", "i", "u", "s", "code", "a", "br", "mark", "sub", "sup", "span", "strong", "em", "strike", "del", "ins", "var", "samp", "kbd"];

/// The end of a tag `sanitizeHtml` reads (`<` then a name, then attributes, quoted ones whole, then `>`), or None.
fn sanitizer_tag(bytes: &[u8], at: usize) -> Option<(usize, &[u8])> {
    let mut i = at + 1;
    if bytes.get(i) == Some(&b'/') {
        i += 1;
    }
    let name_start = i;
    if !bytes.get(i)?.is_ascii_alphabetic() {
        return None;
    }
    while bytes.get(i).is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'-') {
        i += 1;
    }
    let name = &bytes[name_start..i];
    loop {
        match *bytes.get(i)? {
            b'>' => return Some((i + 1, name)),
            quote @ (b'"' | b'\'') => {
                let close = bytes[i + 1..].iter().position(|&b| b == quote)?;
                i += close + 2;
            }
            _ => i += 1,
        }
    }
}

/// Decodes one run of text between tags into `out` (`replace.ts` `decodePiece`);
/// None where the sanitizer would read the run otherwise, or a lone surrogate comes out.
fn decode_run(raw: &str, out: &mut String) -> Option<()> {
    let bytes = raw.as_bytes();
    let mut i = 0;
    let mut plain = 0;
    while i < bytes.len() {
        if bytes[i] != b'&' {
            i += 1;
            continue;
        }
        // `&(#x[0-9a-f]+|#\d+|[a-z]+);` (any case) within 12 characters.
        let window = &bytes[i..(i + 12).min(bytes.len())];
        let mut j = 1;
        let kind = if window.get(1) == Some(&b'#') {
            if matches!(window.get(2), Some(b'x' | b'X')) && window.get(3).is_some_and(u8::is_ascii_hexdigit) {
                j = 3;
                16
            } else if window.get(2).is_some_and(u8::is_ascii_digit) {
                j = 2;
                10
            } else {
                0
            }
        } else if window.get(1).is_some_and(u8::is_ascii_alphabetic) {
            1
        } else {
            0
        };
        let decoded: Option<(usize, char)> = if kind == 0 {
            None
        } else {
            let body_start = j;
            while window.get(j).is_some_and(|b| match kind {
                16 => b.is_ascii_hexdigit(),
                10 => b.is_ascii_digit(),
                _ => b.is_ascii_alphabetic(),
            }) {
                j += 1;
            }
            if window.get(j) != Some(&b';') {
                None
            } else {
                let body = std::str::from_utf8(&window[body_start..j]).expect("ascii");
                let value = if kind == 1 {
                    match body.to_ascii_lowercase().as_str() {
                        "amp" => Some('&'),
                        "lt" => Some('<'),
                        "gt" => Some('>'),
                        "quot" => Some('"'),
                        "apos" => Some('\''),
                        "nbsp" => Some('\u{A0}'),
                        _ => None,
                    }
                } else {
                    match u32::from_str_radix(body, kind) {
                        Ok(code) if (0xD800..0xE000).contains(&code) => return None, // a lone surrogate
                        Ok(code) => char::from_u32(code),
                        Err(_) => None, // too big for a code point
                    }
                };
                if kind != 1 && value.is_some() && j - 2 > 8 {
                    // `&#…;` longer than the sanitizer keeps: it escapes the `&`, and the entity is text.
                    return None;
                }
                value.map(|ch| (j + 1, ch))
            }
        };
        if let Some((length, ch)) = decoded {
            out.push_str(&raw[plain..i]);
            out.push(ch);
            i += length;
            plain = i;
        } else {
            i += 1;
        }
    }
    out.push_str(&raw[plain..]);
    Some(())
}

/// The text of rich text as the screen shows it, when reading the note cannot change it; None otherwise.
pub fn visible_text(html: &str, include_links: bool) -> Option<String> {
    let bytes = html.as_bytes();
    let mut out = String::with_capacity(html.len());
    let mut run = 0;
    let mut i = 0;
    while let Some(offset) = bytes[i..].iter().position(|&b| b == b'<') {
        let at = i + offset;
        let (end, name) = sanitizer_tag(bytes, at)?; // a comment, or a stray `<`
        // `htmlText` ends a tag at its first `>`: so must the sanitizer.
        if bytes[at..end - 1].contains(&b'>') {
            return None;
        }
        let name = std::str::from_utf8(name).expect("ascii").to_ascii_lowercase();
        if !KEPT_TAGS.contains(&name.as_str()) || (include_links && name == "a") {
            return None;
        }
        decode_run(&html[run..at], &mut out)?;
        run = end;
        i = end;
    }
    decode_run(&html[run..], &mut out)?;
    Some(out)
}

/* ------------------------------------------------------------------ *
 * Notes
 * ------------------------------------------------------------------ */

fn script_pattern() -> &'static Regex {
    static SCRIPT: OnceLock<Regex> = OnceLock::new();
    SCRIPT.get_or_init(|| Regex::new(r#"<[sS][cC][rR][iI][pP][tT][^>]*[iI][dD]=["'][nN][oO][tT][eE][rR]-[dD][oO][cC][uU][mM][eE][nN][tT]["'][^>]*>((?s:.)*?)</[sS][cC][rR][iI][pP][tT]>"#).expect("script"))
}

/// The document JSON of a `.noter.html` file, as `serialize.ts` `fromHtml` finds it.
pub fn document_json(source: &str) -> Option<&str> {
    let trimmed = source.trim_matches(is_js_space);
    if trimmed.starts_with('{') {
        return Some(trimmed);
    }
    script_pattern().captures(source).and_then(|caps| caps.get(1)).map(|json| json.as_str())
}

pub struct Query<'a> {
    pub matcher: &'a Matcher,
    pub include_links: bool,
}

fn text_field(value: &str, query: &Query, links: bool) -> u32 {
    if value.is_empty() {
        return 0;
    }
    if query.include_links || !links {
        return count_in(value, query.matcher, None);
    }
    count_in(value, query.matcher, Some(&wiki_targets(value)))
}

fn html_field(value: Option<&Value>, query: &Query) -> Option<u32> {
    let Some(Value::String(html)) = value else { return Some(0) };
    if html.is_empty() {
        return Some(0);
    }
    let text = visible_text(html, query.include_links)?;
    Some(text_field(&text, query, true))
}

fn string_of(value: Option<&Value>) -> &str {
    match value {
        Some(Value::String(text)) => text,
        _ => "",
    }
}

fn array_of(value: Option<&Value>) -> &[Value] {
    match value {
        Some(Value::Array(items)) => items,
        _ => &[],
    }
}

/// Matches in one page's replaceable fields (`replaceplan.ts` `replaceableFields`), or None when undecided.
fn count_page(page: &Value, index: usize, query: &Query) -> Option<u32> {
    let fallback = format!("Page {}", index + 1);
    let title = match page.get("title") {
        Some(Value::String(title)) if !title.is_empty() => title.as_str(),
        _ => fallback.as_str(),
    };
    let mut count = text_field(title, query, true);
    for block in array_of(page.get("blocks")) {
        if !block.is_object() {
            continue;
        }
        match block.get("kind").and_then(Value::as_str) {
            Some("heading" | "paragraph") => count += html_field(block.get("html"), query)?,
            Some("quote") => {
                count += html_field(block.get("html"), query)?;
                count += text_field(string_of(block.get("cite")), query, true);
            }
            Some("list") => {
                for item in array_of(block.get("items")) {
                    count += html_field(item.get("html"), query)?;
                }
            }
            Some("table") => {
                for row in array_of(block.get("rows")) {
                    for cell in array_of(row.get("cells")) {
                        count += html_field(cell.get("html"), query)?;
                    }
                }
            }
            Some("code") => count += text_field(string_of(block.get("text")), query, false),
            _ => {}
        }
    }
    // Review remarks: every one (reading the note drops some: more here, never fewer).
    for thread in array_of(page.get("threads")) {
        for comment in array_of(thread.get("comments")) {
            count += text_field(string_of(comment.get("text")), query, true);
        }
    }
    for comment in array_of(page.get("comments")) {
        count += text_field(string_of(comment.get("text")), query, true);
    }
    Some(count)
}

/// Matches in a note's source: a Markdown file's text, or a `.noter.html` (or JSON) note;
/// `pages` limits a note to those page ids. `UNDECIDED` where the planner must look.
pub fn count_in_source(source: &str, markdown: bool, pages: Option<&HashSet<String>>, query: &Query) -> u32 {
    if markdown {
        if query.include_links {
            return count_in(source, query.matcher, None);
        }
        return count_in(source, query.matcher, Some(&markdown_link_ranges(source)));
    }
    let Some(json) = document_json(source) else { return 0 };
    let doc: Value = match serde_json::from_str(json) {
        Ok(doc) => doc,
        Err(_) => return UNDECIDED, // not JSON (no note), or JSON JavaScript reads and this does not
    };
    if !doc.is_object() {
        return 0;
    }
    let Some(Value::Array(pages_in)) = doc.get("pages") else {
        // An old single-canvas note becomes a page titled after the note: the planner reads it.
        return if doc.get("elements").is_some_and(Value::is_array) { UNDECIDED } else { 0 };
    };
    if pages_in.is_empty() {
        // Read as one empty page, "Page 1" (with a new id: never in a scope).
        return if pages.is_some() { 0 } else { text_field("Page 1", query, true) };
    }
    let mut count = 0u32;
    for (index, page) in pages_in.iter().enumerate() {
        if let Some(wanted) = pages {
            let id = string_of(page.get("id"));
            if id.is_empty() || !wanted.contains(id) {
                continue;
            }
        }
        // A page that is not an object reads as an empty one with the fallback title.
        let empty = Value::Object(Default::default());
        let page = if page.is_object() { page } else { &empty };
        match count_page(page, index, query) {
            Some(found) => count = count.saturating_add(found).min(UNDECIDED - 1),
            None => return UNDECIDED,
        }
    }
    count
}

/* ------------------------------------------------------------------ *
 * Node-API
 * ------------------------------------------------------------------ */

#[napi(object)]
pub struct ReplaceQuery {
    pub query: String,
    pub case_sensitive: bool,
    pub whole_word: bool,
    pub regex: bool,
    pub include_links: bool,
}

/// A note file to count matches in.
pub struct ReplaceFile {
    pub path: String,
    pub markdown: bool,
    /// Only these pages of the note (none: every page).
    pub page_ids: Option<HashSet<String>>,
}

fn matcher_of(query: &ReplaceQuery) -> Option<Matcher> {
    Matcher::new(&query.query, query.case_sensitive, query.whole_word, query.regex)
}

/// Whether the query is searched here (a pattern the `regex` crate reads as JavaScript does).
#[napi]
pub fn replace_supported(query: ReplaceQuery) -> bool {
    matcher_of(&query).is_some()
}

/// Files counted at once at first, and at most; between two batches the search may stop (see `count_files`).
const FIRST_BATCH: usize = 64;
const MAX_BATCH: usize = 8192;

fn count_file(file: &ReplaceFile, query: &Query) -> u32 {
    let Ok(bytes) = std::fs::read(&file.path) else { return UNDECIDED };
    let source = String::from_utf8_lossy(&bytes);
    count_in_source(&source, file.markdown, file.page_ids.as_ref(), query)
}

/// Each file's count, in order. With a `limit`, files are counted a batch at a time and, once the
/// files before hold that many matches (the planner stops there), the rest are left `UNDECIDED`.
pub fn count_files(query: &Query, files: &[ReplaceFile], limit: Option<u32>) -> Vec<u32> {
    let mut out: Vec<u32> = Vec::with_capacity(files.len());
    let mut total: u64 = 0;
    let mut size = if limit.is_some() { FIRST_BATCH } else { files.len() };
    let mut at = 0;
    while at < files.len() {
        let batch = &files[at..(at + size).min(files.len())];
        at += batch.len();
        if limit.is_some_and(|limit| total >= limit as u64) {
            out.extend(std::iter::repeat(UNDECIDED).take(batch.len()));
            continue;
        }
        let counts: Vec<u32> = batch.par_iter().map(|file| count_file(file, query)).collect();
        total += counts.iter().filter(|&&count| count != UNDECIDED).map(|&count| count as u64).sum::<u64>();
        out.extend(counts);
        size = (size * 2).min(MAX_BATCH);
    }
    out
}

/// How many matches each file holds (`UNDECIDED`: the planner must read it), read on every core;
/// null when the query is not supported here. The files: `paths`, each followed by a NUL;
/// `markdown[i]` 1 for a Markdown file; `pages[i]`, when given, the page ids file `i` is limited
/// to, each followed by a NUL (empty: every page). (Flat, so 100,000 files cross over at once.)
/// `limit`: the planner's cap on matches (see `count_files`).
#[napi]
pub fn replace_count_files(query: ReplaceQuery, paths: String, markdown: Uint8Array, pages: Option<Vec<String>>, limit: Option<u32>) -> Option<Uint32Array> {
    let matcher = matcher_of(&query)?;
    let shared = Query { matcher: &matcher, include_links: query.include_links };
    let files: Vec<ReplaceFile> = paths
        .split_terminator('\0')
        .enumerate()
        .map(|(at, path)| ReplaceFile {
            path: path.to_owned(),
            markdown: markdown.get(at).is_some_and(|&flag| flag != 0),
            page_ids: pages.as_ref().and_then(|pages| pages.get(at)).filter(|ids| !ids.is_empty()).map(|ids| ids.split_terminator('\0').map(str::to_owned).collect()),
        })
        .collect();
    Some(count_files(&shared, &files, limit).into())
}

/// The same for sources in memory (tests): `markdown[i]` says how `sources[i]` is read.
#[napi]
pub fn replace_count_sources(query: ReplaceQuery, sources: Vec<String>, markdown: Vec<bool>) -> Option<Uint32Array> {
    let matcher = matcher_of(&query)?;
    let shared = Query { matcher: &matcher, include_links: query.include_links };
    let counts: Vec<u32> = sources.par_iter().zip(markdown.par_iter()).map(|(source, &md)| count_in_source(source, md, None, &shared)).collect();
    Some(counts.into())
}

/// UTF-16 offset of every byte offset in `offsets` (ascending) into `text`.
fn utf16_offsets(text: &str, offsets: &[usize]) -> Vec<u32> {
    let mut out = Vec::with_capacity(offsets.len());
    let mut units = 0u32;
    let mut byte = 0usize;
    let mut chars = text.char_indices().peekable();
    for &target in offsets {
        while byte < target {
            let Some((at, ch)) = chars.next() else { break };
            byte = at + ch.len_utf8();
            units += ch.len_utf16() as u32;
        }
        out.push(units);
    }
    out
}

fn pairs_utf16(text: &str, ranges: &[(usize, usize)]) -> Vec<u32> {
    let mut points: Vec<usize> = ranges.iter().flat_map(|&(start, end)| [start, end]).collect();
    let order: Vec<usize> = {
        let mut order: Vec<usize> = (0..points.len()).collect();
        order.sort_by_key(|&at| points[at]);
        order
    };
    let sorted: Vec<usize> = order.iter().map(|&at| points[at]).collect();
    let converted = utf16_offsets(text, &sorted);
    for (rank, &at) in order.iter().enumerate() {
        points[at] = converted[rank] as usize;
    }
    points.into_iter().map(|point| point as u32).collect()
}

/// Every match of the query in `text` as [start, end] pairs in UTF-16 units (as JavaScript counts), or null when not supported.
#[napi]
pub fn find_matches_utf16(text: String, query: ReplaceQuery) -> Option<Uint32Array> {
    let matcher = matcher_of(&query)?;
    Some(pairs_utf16(&text, &matcher.find_all(&text)).into())
}

/// Link target ranges in UTF-16 units: a Markdown file's (`markdown`), else wikilink targets only.
#[napi]
pub fn link_ranges_utf16(text: String, markdown: bool) -> Uint32Array {
    let ranges = if markdown { markdown_link_ranges(&text) } else { wiki_targets(&text) };
    pairs_utf16(&text, &ranges).into()
}

/// Rich text as the screen shows it, or null where reading the note could change it.
#[napi]
pub fn html_visible_text(html: String, include_links: bool) -> Option<String> {
    visible_text(&html, include_links)
}

#[cfg(test)]
#[path = "replace_tests.rs"]
mod tests;

