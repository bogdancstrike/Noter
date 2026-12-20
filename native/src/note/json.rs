//! A JSON value as `JSON.parse` leaves it in JavaScript, and back out as
//! JSON text for `JSON.parse` on the Bun side.
//!
//! - Objects keep JavaScript's key order: keys that are array indices
//!   first, ascending, then the others in the order they were first
//!   written; a key written twice keeps its first place and its last value.
//! - Numbers are doubles, parsed correctly rounded (as `JSON.parse`) and
//!   written as `String(number)` does (ryu-js).
//!
//! The parser declines ([`Bail`]) where the value would not survive the
//! trip exactly: a lone surrogate (`"\ud800"`), a number too big for a
//! double (`1e400`, Infinity in JavaScript, `null` in JSON), a key
//! `__proto__` (JavaScript gives it meaning), very deep nesting. A syntax
//! error is also a decline: the script decides what an unreadable file is.

use super::Bail;
use std::borrow::Cow;

pub type R<T> = Result<T, Bail>;

/// Text borrowed from the file where it needs no unescaping, else owned.
pub type S<'a> = Cow<'a, str>;

#[derive(Debug, Clone, PartialEq)]
pub enum J<'a> {
    Null,
    Bool(bool),
    Num(f64),
    Str(S<'a>),
    Arr(Vec<J<'a>>),
    Obj(Vec<(S<'a>, J<'a>)>),
}

/// Whether a key is an array index, which a JavaScript object lists first, ascending.
pub fn index_key(key: &str) -> Option<u32> {
    let b = key.as_bytes();
    if b.is_empty() || b.len() > 10 || !b.iter().all(u8::is_ascii_digit) || (b.len() > 1 && b[0] == b'0') {
        return None;
    }
    let n: u64 = key.parse().ok()?;
    (n < u32::MAX as u64).then_some(n as u32)
}

/// Sets `key` as a JavaScript object does: in place when it is there, else
/// in its place among the index keys, else at the end.
pub fn obj_set<'a>(fields: &mut Vec<(S<'a>, J<'a>)>, key: S<'a>, value: J<'a>) {
    if let Some(slot) = fields.iter_mut().find(|(k, _)| *k == key) {
        slot.1 = value;
        return;
    }
    match index_key(&key) {
        Some(n) => {
            let at = fields.iter().position(|(k, _)| index_key(k).map_or(true, |m| m > n)).unwrap_or(fields.len());
            fields.insert(at, (key, value));
        }
        None => fields.push((key, value)),
    }
}

impl<'a> J<'a> {
    pub fn get(&self, key: &str) -> Option<&J<'a>> {
        match self {
            J::Obj(fields) => fields.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }
    pub fn as_str(&self) -> Option<&str> {
        match self {
            J::Str(s) => Some(s),
            _ => None,
        }
    }
    pub fn as_arr(&self) -> Option<&[J<'a>]> {
        match self {
            J::Arr(items) => Some(items),
            _ => None,
        }
    }
    /// `!!value` for a value that is there.
    pub fn truthy(&self) -> bool {
        match self {
            J::Null => false,
            J::Bool(b) => *b,
            J::Num(n) => *n != 0.0 && !n.is_nan(),
            J::Str(s) => !s.is_empty(),
            _ => true,
        }
    }
    /// `typeof value === "object"` and not null (arrays included).
    pub fn is_object(&self) -> bool {
        matches!(self, J::Arr(_) | J::Obj(_))
    }
    pub fn s(text: impl Into<S<'a>>) -> J<'a> {
        J::Str(text.into())
    }
    pub fn obj<const N: usize>(fields: [(&'static str, J<'a>); N]) -> J<'a> {
        let mut out = Vec::with_capacity(N);
        out.extend(fields.into_iter().map(|(k, v)| (Cow::Borrowed(k), v)));
        J::Obj(out)
    }
    pub fn obj_vec(fields: Vec<(&'static str, J<'a>)>) -> J<'a> {
        J::Obj(fields.into_iter().map(|(k, v)| (Cow::Borrowed(k), v)).collect())
    }
}

/* ------------------------------ parsing ------------------------------ */

const MAX_DEPTH: usize = 400;

struct Parser<'a> {
    b: &'a [u8],
    s: &'a str,
    i: usize,
}

/// `JSON.parse(text)`, or a decline (see the module's header).
pub fn parse(text: &str) -> R<J<'_>> {
    let mut p = Parser { b: text.as_bytes(), s: text, i: 0 };
    p.ws();
    let value = p.value(0)?;
    p.ws();
    if p.i != p.b.len() {
        return Err(Bail);
    }
    Ok(value)
}

impl<'a> Parser<'a> {
    #[inline]
    fn ws(&mut self) {
        while self.i < self.b.len() && matches!(self.b[self.i], b' ' | b'\t' | b'\n' | b'\r') {
            self.i += 1;
        }
    }

    fn value(&mut self, depth: usize) -> R<J<'a>> {
        if depth > MAX_DEPTH {
            return Err(Bail);
        }
        match self.b.get(self.i).copied().ok_or(Bail)? {
            b'{' => {
                self.i += 1;
                let mut fields: Vec<(S<'a>, J<'a>)> = Vec::with_capacity(8);
                let mut seen: Option<rustc_hash::FxHashSet<S<'a>>> = None;
                self.ws();
                if self.b.get(self.i) == Some(&b'}') {
                    self.i += 1;
                    return Ok(J::Obj(fields));
                }
                loop {
                    self.ws();
                    if self.b.get(self.i) != Some(&b'"') {
                        return Err(Bail);
                    }
                    let key = self.string()?;
                    if key == "__proto__" {
                        return Err(Bail);
                    }
                    self.ws();
                    if self.b.get(self.i) != Some(&b':') {
                        return Err(Bail);
                    }
                    self.i += 1;
                    self.ws();
                    let value = self.value(depth + 1)?;
                    // A big object keeps a set of its keys, so a fresh key is pushed without a search.
                    if fields.len() >= 32 && seen.is_none() {
                        seen = Some(fields.iter().map(|(k, _)| k.clone()).collect());
                    }
                    match seen.as_mut() {
                        Some(set) if index_key(&key).is_none() && !set.contains(&key) => {
                            set.insert(key.clone());
                            fields.push((key, value));
                        }
                        Some(set) => {
                            set.insert(key.clone());
                            obj_set(&mut fields, key, value);
                        }
                        None => obj_set(&mut fields, key, value),
                    }
                    self.ws();
                    match self.b.get(self.i) {
                        Some(b',') => self.i += 1,
                        Some(b'}') => {
                            self.i += 1;
                            return Ok(J::Obj(fields));
                        }
                        _ => return Err(Bail),
                    }
                }
            }
            b'[' => {
                self.i += 1;
                let mut items = Vec::with_capacity(4);
                self.ws();
                if self.b.get(self.i) == Some(&b']') {
                    self.i += 1;
                    return Ok(J::Arr(items));
                }
                loop {
                    self.ws();
                    items.push(self.value(depth + 1)?);
                    self.ws();
                    match self.b.get(self.i) {
                        Some(b',') => self.i += 1,
                        Some(b']') => {
                            self.i += 1;
                            return Ok(J::Arr(items));
                        }
                        _ => return Err(Bail),
                    }
                }
            }
            b'"' => Ok(J::Str(self.string()?)),
            b't' => self.word("true", J::Bool(true)),
            b'f' => self.word("false", J::Bool(false)),
            b'n' => self.word("null", J::Null),
            b'-' | b'0'..=b'9' => self.number(),
            _ => Err(Bail),
        }
    }

    fn word(&mut self, word: &str, value: J<'a>) -> R<J<'a>> {
        if self.b[self.i..].starts_with(word.as_bytes()) {
            self.i += word.len();
            Ok(value)
        } else {
            Err(Bail)
        }
    }

    fn number(&mut self) -> R<J<'a>> {
        let start = self.i;
        let b = self.b;
        if b.get(self.i) == Some(&b'-') {
            self.i += 1;
        }
        match b.get(self.i) {
            Some(b'0') => self.i += 1,
            Some(b'1'..=b'9') => {
                while b.get(self.i).is_some_and(u8::is_ascii_digit) {
                    self.i += 1;
                }
            }
            _ => return Err(Bail),
        }
        if b.get(self.i) == Some(&b'.') {
            self.i += 1;
            let from = self.i;
            while b.get(self.i).is_some_and(u8::is_ascii_digit) {
                self.i += 1;
            }
            if self.i == from {
                return Err(Bail);
            }
        }
        if matches!(b.get(self.i), Some(b'e' | b'E')) {
            self.i += 1;
            if matches!(b.get(self.i), Some(b'+' | b'-')) {
                self.i += 1;
            }
            let from = self.i;
            while b.get(self.i).is_some_and(u8::is_ascii_digit) {
                self.i += 1;
            }
            if self.i == from {
                return Err(Bail);
            }
        }
        let text = &self.s[start..self.i];
        // Small integers, most numbers in a note, are read exactly without the float parser.
        if text.len() <= 15 && !text.bytes().any(|c| matches!(c, b'.' | b'e' | b'E')) {
            if let Ok(i) = text.parse::<i64>() {
                // `-0` is a float.
                return Ok(J::Num(if i == 0 && text.starts_with('-') { -0.0 } else { i as f64 }));
            }
        }
        let n: f64 = text.parse().map_err(|_| Bail)?;
        if !n.is_finite() {
            return Err(Bail);
        }
        Ok(J::Num(n))
    }

    fn hex4(&mut self) -> R<u32> {
        let digits = self.b.get(self.i..self.i + 4).ok_or(Bail)?;
        let mut n = 0u32;
        for &d in digits {
            n = n * 16 + (d as char).to_digit(16).ok_or(Bail)?;
        }
        self.i += 4;
        Ok(n)
    }

    /// A string, the opening quote at `i`.
    fn string(&mut self) -> R<S<'a>> {
        self.i += 1;
        let b = self.b;
        let start = self.i;
        // The common case: no escapes, borrowed from the text.
        let k = memchr::memchr2(b'"', b'\\', &b[start..]).ok_or(Bail)?;
        if has_control(&b[start..start + k]) {
            return Err(Bail);
        }
        self.i = start + k;
        if b[self.i] == b'"' {
            self.i += 1;
            return Ok(Cow::Borrowed(&self.s[start..start + k]));
        }
        let mut out = String::with_capacity(self.i - start + 16);
        out.push_str(&self.s[start..self.i]);
        loop {
            let from = self.i;
            self.i += memchr::memchr2(b'"', b'\\', &b[from..]).ok_or(Bail)?;
            if has_control(&b[from..self.i]) {
                return Err(Bail);
            }
            out.push_str(&self.s[from..self.i]);
            match b.get(self.i) {
                Some(b'"') => {
                    self.i += 1;
                    return Ok(Cow::Owned(out));
                }
                Some(b'\\') => {
                    self.i += 1;
                    let e = *b.get(self.i).ok_or(Bail)?;
                    self.i += 1;
                    match e {
                        b'"' => out.push('"'),
                        b'\\' => out.push('\\'),
                        b'/' => out.push('/'),
                        b'b' => out.push('\u{8}'),
                        b'f' => out.push('\u{c}'),
                        b'n' => out.push('\n'),
                        b'r' => out.push('\r'),
                        b't' => out.push('\t'),
                        b'u' => {
                            let unit = self.hex4()?;
                            let c = if (0xD800..0xDC00).contains(&unit) {
                                // A pair, or a lone surrogate (declined).
                                if b.get(self.i..self.i + 2) != Some(b"\\u") {
                                    return Err(Bail);
                                }
                                self.i += 2;
                                let low = self.hex4()?;
                                if !(0xDC00..0xE000).contains(&low) {
                                    return Err(Bail);
                                }
                                char::from_u32(0x10000 + ((unit - 0xD800) << 10) + (low - 0xDC00)).ok_or(Bail)?
                            } else {
                                char::from_u32(unit).ok_or(Bail)?
                            };
                            out.push(c);
                        }
                        _ => return Err(Bail),
                    }
                }
                _ => return Err(Bail),
            }
        }
    }
}

/* ------------------------------ writing ------------------------------ */

/// Whether any byte is a control character (below 0x20); in blocks, so it vectorises.
fn has_control(bytes: &[u8]) -> bool {
    let mut chunks = bytes.chunks_exact(64);
    for chunk in &mut chunks {
        if chunk.iter().fold(0xFFu8, |low, &b| low.min(b)) < 0x20 {
            return true;
        }
    }
    chunks.remainder().iter().any(|&b| b < 0x20)
}

/// A string as `JSON.stringify` writes it.
pub fn write_str(out: &mut String, s: &str) {
    out.push('"');
    // Most text needs no escape: two quick scans rather than a byte-by-byte one.
    if memchr::memchr2(b'"', b'\\', s.as_bytes()).is_none() && !has_control(s.as_bytes()) {
        out.push_str(s);
        out.push('"');
        return;
    }
    let bytes = s.as_bytes();
    let mut from = 0;
    for (i, &b) in bytes.iter().enumerate() {
        let rep: &str = match b {
            b'"' => "\\\"",
            b'\\' => "\\\\",
            b'\n' => "\\n",
            b'\r' => "\\r",
            b'\t' => "\\t",
            0x08 => "\\b",
            0x0C => "\\f",
            0..=0x1F => {
                out.push_str(&s[from..i]);
                out.push_str(&format!("\\u{:04x}", b));
                from = i + 1;
                continue;
            }
            _ => continue,
        };
        out.push_str(&s[from..i]);
        out.push_str(rep);
        from = i + 1;
    }
    out.push_str(&s[from..]);
    out.push('"');
}

/// `String(number)`, which is also what `JSON.stringify` writes for a finite number.
pub fn write_num(out: &mut String, n: f64) {
    if n.is_finite() {
        let mut buffer = ryu_js::Buffer::new();
        out.push_str(buffer.format(n));
    } else {
        out.push_str("null");
    }
}

/// `JSON.stringify(value)`.
pub fn write(out: &mut String, v: &J<'_>) {
    match v {
        J::Null => out.push_str("null"),
        J::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        J::Num(n) => write_num(out, *n),
        J::Str(s) => write_str(out, s),
        J::Arr(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write(out, item);
            }
            out.push(']');
        }
        J::Obj(fields) => {
            out.push('{');
            for (i, (k, item)) in fields.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_str(out, k);
                out.push(':');
                write(out, item);
            }
            out.push('}');
        }
    }
}

pub fn to_string(v: &J<'_>) -> String {
    let mut out = String::new();
    write(&mut out, v);
    out
}
