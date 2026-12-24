//! A JavaScript pattern (`u` flag, as `shared/search.ts` `compilePattern` compiles it) written in
//! the syntax the `regex` and `fancy-regex` crates share, with JavaScript's meaning: `\d`, `\w`
//! and `\b` are ASCII, `.` stops at four line ends, `\s` holds the BOM, `\P{…}` without case is
//! folded after it is negated.

use super::class::{literal, Atom, ANY, JS_WORD, NOTHING, NOT_LINE_END};
use super::groups::{Flags, Groups};

/// A pattern as the crates read it.
#[derive(Default)]
pub struct Translated {
    pub source: String,
    /// It holds look-around or a back-reference: only an engine that backtracks can run it.
    pub backtracks: bool,
    /// It holds `\b` where case does not matter: JavaScript's word characters then gain ſ and the
    /// Kelvin sign, which the linear engine's `\b` does not know.
    pub folded_boundary: bool,
}

pub(super) struct Translator {
    pub(super) chars: Vec<char>,
    pub(super) at: usize,
    groups: Groups,
    pub(super) flags: Flags,
    /// The flags to go back to and the number of each open group (0: it does not capture).
    open: Vec<(Flags, usize)>,
    /// Written for the engine that backtracks (`\b` then as look-around).
    bounded: bool,
    out: Translated,
}

impl Translator {
    pub(super) fn peek(&self) -> Option<char> {
        self.chars.get(self.at).copied()
    }

    pub(super) fn next(&mut self) -> Option<char> {
        let ch = self.peek()?;
        self.at += 1;
        Some(ch)
    }

    pub(super) fn take(&mut self, ch: char) -> bool {
        let found = self.peek() == Some(ch);
        self.at += found as usize;
        found
    }

    /// What stands before `close`, which is passed.
    pub(super) fn until(&mut self, close: char) -> Option<String> {
        let length = self.chars[self.at..].iter().position(|&ch| ch == close)?;
        let found = self.chars[self.at..self.at + length].iter().collect();
        self.at += length + 1;
        Some(found)
    }

    /// `{2}`, `{2,}` or `{2,5}`, after its `{`.
    fn quantifier(&mut self) -> Option<String> {
        let text = self.until('}')?;
        let (low, high) = text.split_once(',').unwrap_or((&text, ""));
        let digits = |part: &str| part.bytes().all(|byte| byte.is_ascii_digit());
        (!low.is_empty() && digits(low) && digits(high)).then(|| format!("{{{text}}}"))
    }

    /// `\b` or `\B`.
    fn boundary(&mut self, at_edge: bool) -> String {
        let folded = self.flags.ignore_case;
        self.out.folded_boundary |= folded;
        if !self.bounded {
            return if at_edge { r"(?-u:\b)" } else { r"(?-u:\B)" }.into();
        }
        let word = format!("[{JS_WORD}{}]", if folded { r"\x{17F}\x{212A}" } else { "" });
        let (first, second) = if at_edge { ("!", "=") } else { ("=", "!") };
        format!("(?:(?<={word})(?{first}{word})|(?<!{word})(?{second}{word}))")
    }

    /// What a back-reference to these groups (one name may be several) is. In JavaScript a group
    /// that took no part, or is still open, is empty text.
    fn back_reference(&mut self, numbers: &[usize]) -> String {
        self.out.backtracks = true;
        let mut out = String::from("(?:");
        for number in numbers.iter().filter(|&&number| !self.open.iter().any(|open| open.1 == number)) {
            out.push_str(&format!(r"(?({number})\{number})"));
        }
        out + ")"
    }

    /// An escape outside a class.
    fn outer_escape(&mut self) -> Option<String> {
        match self.peek()? {
            edge @ ('b' | 'B') => {
                self.at += 1;
                return Some(self.boundary(edge == 'b'));
            }
            'k' => {
                self.at += 1;
                let name = self.take('<').then(|| self.until('>')).flatten()?;
                let numbers = self.groups.named(&name)?;
                return Some(self.back_reference(&numbers));
            }
            '1'..='9' => {
                let mut number = 0usize;
                while let Some(digit) = self.peek().and_then(|ch| ch.to_digit(10)) {
                    number = number.checked_mul(10)?.checked_add(digit as usize)?;
                    self.at += 1;
                }
                return (number <= self.groups.count()).then(|| self.back_reference(&[number]));
            }
            _ => {}
        }
        Some(match self.escape(false)? {
            Atom::Char(ch) => {
                let mut out = String::new();
                literal(ch, &mut out);
                out
            }
            Atom::Set(set) if set.is_empty() => NOTHING.into(),
            Atom::Set(set) => format!("[{set}]"),
        })
    }

    /// What opens a group, after its `(`.
    fn group(&mut self) -> Option<String> {
        let before = self.flags;
        let mut number = 0;
        let opening = if !self.take('?') {
            number = self.groups.enter();
            "(".to_owned()
        } else if self.take('=') {
            self.look_around("(?=")
        } else if self.take('!') {
            self.look_around("(?!")
        } else if self.take('<') {
            if self.take('=') {
                self.look_around("(?<=")
            } else if self.take('!') {
                self.look_around("(?<!")
            } else {
                self.until('>').filter(|name| !name.is_empty())?;
                number = self.groups.enter();
                "(".to_owned()
            }
        } else {
            self.modifiers()?
        };
        self.open.push((before, number));
        Some(opening)
    }

    fn look_around(&mut self, opening: &str) -> String {
        self.out.backtracks = true;
        opening.to_owned()
    }

    /// `(?:`, `(?i:`, `(?s-i:`, after the `?`.
    fn modifiers(&mut self) -> Option<String> {
        let changes = self.until(':')?;
        self.flags = self.flags.changed(&changes)?;
        Some(if self.flags.ignore_case { "(?i:" } else { "(?-i:" }.into())
    }

    fn translate(mut self) -> Option<Translated> {
        while let Some(ch) = self.next() {
            let piece = match ch {
                '\\' => self.outer_escape()?,
                '.' => if self.flags.dot_all { ANY } else { NOT_LINE_END }.into(),
                '^' if self.flags.multiline => self.look_around("(?<!") + NOT_LINE_END + ")",
                '$' if self.flags.multiline => self.look_around("(?!") + NOT_LINE_END + ")",
                '$' => r"\z".into(),
                '^' | '|' | '*' | '+' | '?' => ch.into(),
                '(' => self.group()?,
                ')' => {
                    self.flags = self.open.pop()?.0;
                    ")".into()
                }
                '{' => self.quantifier()?,
                '}' | ']' => return None,
                '[' => self.class()?,
                _ => {
                    let mut out = String::new();
                    literal(ch, &mut out);
                    out
                }
            };
            self.out.source.push_str(&piece);
        }
        self.open.is_empty().then_some(self.out)
    }
}

/// `pattern` for the linear engine, or (`bounded`) for the one that backtracks. None for what
/// neither reads (a lone surrogate) and for what JavaScript would not compile.
pub fn translate(pattern: &str, case_sensitive: bool, bounded: bool) -> Option<Translated> {
    let chars: Vec<char> = pattern.chars().collect();
    let flags = Flags { ignore_case: !case_sensitive, dot_all: false, multiline: false };
    Translator { groups: Groups::of(&chars), chars, at: 0, flags, open: Vec::new(), bounded, out: Translated::default() }.translate()
}
