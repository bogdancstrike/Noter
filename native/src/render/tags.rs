//! The tags of a piece of HTML, found in one pass: a port of
//! `src/shared/htmltags.ts`, which says what a tag is.

use super::js::is_js_ws;
use crate::encode::decode_entities;
use rustc_hash::FxHashSet;
use std::borrow::Cow;

pub struct Tag<'a> {
    pub start: usize,
    pub end: usize,
    /// As written; "" for a comment.
    pub name: &'a str,
    pub closing: bool,
    pub self_closing: bool,
    /// What stands between the name and the `>`.
    pub attrs: &'a str,
}

/// Walks through the tags. What was looked for and not found is remembered,
/// so the time grows with the text whatever is in it.
pub struct TagScanner<'a> {
    input: &'a str,
    from: usize,
    /// No comment ends after here.
    comments_over: bool,
    /// No `>` comes after here.
    marks_over: bool,
    /// The first `>` or quote after the last `<` looked at.
    special: usize,
    /// Quotes from which no tag ends.
    dead: FxHashSet<usize>,
}

impl<'a> TagScanner<'a> {
    pub fn new(input: &'a str) -> Self {
        TagScanner { input, from: 0, comments_over: false, marks_over: false, special: 0, dead: FxHashSet::default() }
    }

    fn special_from(&self, at: usize) -> usize {
        let b = self.input.as_bytes();
        b.get(at..).and_then(|rest| memchr::memchr3(b'>', b'"', b'\'', rest)).map_or(b.len(), |k| at + k)
    }

    /// Where the tag whose name ends at `from` closes.
    fn tag_end(&mut self, from: usize) -> Option<usize> {
        let b = self.input.as_bytes();
        if self.special < from {
            self.special = self.special_from(from);
        }
        let mut passed = Vec::new();
        let mut at = self.special;
        while at < b.len() && !self.dead.contains(&at) {
            if b[at] == b'>' {
                return Some(at);
            }
            passed.push(at);
            let Some(partner) = memchr::memchr(b[at], &b[at + 1..]) else { break };
            at = self.special_from(at + partner + 2);
        }
        self.dead.extend(passed);
        None
    }
}

impl<'a> Iterator for TagScanner<'a> {
    type Item = Tag<'a>;

    fn next(&mut self) -> Option<Tag<'a>> {
        let input = self.input;
        let b = input.as_bytes();
        while let Some(start) = b.get(self.from..).and_then(|rest| memchr::memchr(b'<', rest)).map(|k| self.from + k) {
            self.from = start + 1;
            if b[start + 1..].starts_with(b"!--") {
                let close = if self.comments_over { None } else { memchr::memmem::find(&b[start + 4..], b"-->") };
                self.comments_over = close.is_none();
                let Some(close) = close else { continue };
                self.from = start + 4 + close + 3;
                return Some(Tag { start, end: self.from, name: "", closing: false, self_closing: false, attrs: "" });
            }
            if matches!(b.get(start + 1), Some(b'!' | b'?')) {
                let close = if self.marks_over { None } else { memchr::memchr(b'>', &b[start + 2..]) };
                self.marks_over = close.is_none();
                let Some(close) = close else { continue };
                self.from = start + 2 + close + 1;
                return Some(Tag { start, end: self.from, name: "", closing: false, self_closing: false, attrs: "" });
            }
            let closing = b.get(start + 1) == Some(&b'/');
            let name_at = start + 1 + usize::from(closing);
            if !b.get(name_at).is_some_and(u8::is_ascii_alphabetic) {
                continue;
            }
            let name_end = name_at + b[name_at..].iter().take_while(|c| c.is_ascii_alphanumeric() || **c == b'-').count();
            let Some(close) = self.tag_end(name_end) else { continue };
            self.from = close + 1;
            return Some(Tag { start, end: close + 1, name: &input[name_at..name_end], closing, self_closing: b[close - 1] == b'/', attrs: &input[name_end..close] });
        }
        self.from = b.len();
        None
    }
}

/// The value of one attribute (`name` in lower case) of a tag, its entities decoded.
pub fn attribute<'a>(attrs: &'a str, name: &str) -> Option<Cow<'a, str>> {
    let mut rest = attrs;
    loop {
        rest = rest.trim_start_matches(|c| is_js_ws(c) || matches!(c, '"' | '\'' | '>' | '/' | '='));
        if rest.is_empty() {
            return None;
        }
        let end = rest.find(|c| is_js_ws(c) || matches!(c, '"' | '\'' | '>' | '/' | '=')).unwrap_or(rest.len());
        let (here, after) = rest.split_at(end);
        let mut value = None;
        rest = after;
        if let Some(from) = after.trim_start_matches(is_js_ws).strip_prefix('=').map(|text| text.trim_start_matches(is_js_ws)) {
            let quoted = from.chars().next().filter(|c| matches!(c, '"' | '\'')).and_then(|quote| from[1..].find(quote).map(|close| (&from[1..1 + close], &from[close + 2..])));
            let bare = || {
                let end = from.find(|c| is_js_ws(c) || c == '>').unwrap_or(from.len());
                (end > 0).then(|| from.split_at(end))
            };
            if let Some((text, after)) = quoted.or_else(bare) {
                value = Some(text);
                rest = after;
            }
        }
        if here.eq_ignore_ascii_case(name) {
            return value.map(decode_entities);
        }
    }
}
