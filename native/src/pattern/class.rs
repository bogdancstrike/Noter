//! The characters a JavaScript pattern names, in classes and escapes (translate.rs).

use super::translate::Translator;
use regex_syntax::hir::{Class, HirKind};

/// JavaScript's `\s` (and what `trim` removes).
pub(crate) const JS_SPACE: &str = r"\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";
pub(super) const JS_WORD: &str = "A-Za-z0-9_";
const DIGIT: &str = "0-9";
pub(super) const NOT_LINE_END: &str = r"[^\n\r\x{2028}\x{2029}]";
pub(super) const ANY: &str = "(?s:.)";
pub(super) const NOTHING: &str = r"[^\x{0}-\x{10FFFF}]";

/// A literal character, inside or outside a class.
pub(super) fn literal(ch: char, out: &mut String) {
    if ch.is_ascii_alphanumeric() {
        out.push(ch);
    } else {
        out.push_str(&format!("\\x{{{:X}}}", ch as u32));
    }
}

/// One class atom: a character, or the inside of a class of its own (`0-9`, `^0-9`).
pub(super) enum Atom {
    Char(char),
    Set(String),
}

/// The members of a `\p{…}` as ranges; folded, without case, after a `\P` is negated.
fn property_ranges(name: &str, negated: bool, ignore_case: bool) -> Option<String> {
    let hir = regex_syntax::Parser::new().parse(&format!(r"\{}{{{name}}}", if negated { 'P' } else { 'p' })).ok()?;
    let mut out = String::new();
    match hir.kind() {
        HirKind::Class(Class::Unicode(class)) => {
            let mut class = class.clone();
            if ignore_case {
                class.case_fold_simple();
            }
            for range in class.ranges() {
                out.push_str(&format!("\\x{{{:X}}}-\\x{{{:X}}}", range.start() as u32, range.end() as u32));
            }
        }
        // A property of one character.
        HirKind::Literal(one) => std::str::from_utf8(&one.0).ok()?.chars().for_each(|ch| literal(ch, &mut out)),
        _ => return None,
    }
    Some(out)
}

impl Translator {
    fn hex(&mut self, digits: usize) -> Option<u32> {
        (0..digits).try_fold(0, |value, _| Some(value * 16 + self.next()?.to_digit(16)?))
    }

    /// `\u` and what follows: a code point, a surrogate pair joined; a lone surrogate is not supported.
    fn unicode_escape(&mut self) -> Option<char> {
        if self.take('{') {
            return char::from_u32(u32::from_str_radix(&self.until('}')?, 16).ok()?);
        }
        let high = self.hex(4)?;
        if !(0xD800..0xDC00).contains(&high) {
            return char::from_u32(high);
        }
        let low = (self.take('\\') && self.take('u')).then(|| self.hex(4)).flatten()?;
        (0xDC00..0xE000).contains(&low).then(|| char::from_u32(0x10000 + ((high - 0xD800) << 10) + (low - 0xDC00))).flatten()
    }

    /// An escape after `\`, inside or outside a class.
    pub(super) fn escape(&mut self, in_class: bool) -> Option<Atom> {
        let ch = self.next()?;
        Some(match ch {
            'd' => Atom::Set(DIGIT.into()),
            'w' => Atom::Set(JS_WORD.into()),
            's' => Atom::Set(JS_SPACE.into()),
            'D' => Atom::Set(format!("^{DIGIT}")),
            'W' => Atom::Set(format!("^{JS_WORD}")),
            'S' => Atom::Set(format!("^{JS_SPACE}")),
            'p' | 'P' => {
                let name = self.take('{').then(|| self.until('}')).flatten()?;
                Atom::Set(property_ranges(&name, ch == 'P', self.flags.ignore_case)?)
            }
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
            'c' => Atom::Char(self.next().filter(char::is_ascii_alphabetic).and_then(|letter| char::from_u32(letter as u32 % 32))?),
            '^' | '$' | '\\' | '.' | '*' | '+' | '?' | '(' | ')' | '[' | ']' | '{' | '}' | '|' | '/' => Atom::Char(ch),
            _ => return None,
        })
    }

    fn class_atom(&mut self) -> Option<Atom> {
        match self.next()? {
            '\\' => self.escape(true),
            ch => Some(Atom::Char(ch)),
        }
    }

    /// A class, after its `[`.
    pub(super) fn class(&mut self) -> Option<String> {
        let negated = self.take('^');
        let mut body = String::new();
        while !self.take(']') {
            let first = self.class_atom()?;
            let is_range = self.peek() == Some('-') && self.chars.get(self.at + 1).is_some_and(|&next| next != ']');
            match first {
                Atom::Char(from) if is_range => {
                    self.at += 1;
                    let Atom::Char(to) = self.class_atom()? else { return None };
                    if from > to {
                        return None;
                    }
                    literal(from, &mut body);
                    body.push('-');
                    literal(to, &mut body);
                }
                Atom::Set(_) if is_range => return None,
                Atom::Char(ch) => literal(ch, &mut body),
                Atom::Set(set) if set.starts_with('^') => body.push_str(&format!("[{set}]")),
                Atom::Set(set) => body.push_str(&set),
            }
        }
        Some(match (body.is_empty(), negated) {
            (true, true) => ANY.into(),
            (true, false) => NOTHING.into(),
            (false, true) => format!("[^{body}]"),
            (false, false) => format!("[{body}]"),
        })
    }
}
