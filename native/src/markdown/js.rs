//! JavaScript's string semantics, where they differ from Rust's: what
//! `\s`, `trim()`, `.`, `\d`, `\w` and `\b` mean, UTF-16 lengths, the
//! URI functions, `Number` to string, and JavaScript regular expressions
//! translated into the `regex` crate's syntax (`js_re!`).

use regex::Regex;
use std::sync::OnceLock;

/// A file the port does not read exactly as TypeScript would (TypeScript
/// throws on it, or it needs a part not ported): the caller reads it in
/// script instead.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Bail;
pub type R<T> = Result<T, Bail>;

/// JavaScript's `\s` (WhiteSpace and LineTerminator), as a class body.
pub const WSC: &str = r"\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";

/// JavaScript's `\s`.
pub fn is_ws(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}')
}

/// The characters JavaScript's `.` does not match.
pub fn is_lt(c: char) -> bool {
    matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')
}

pub fn trim(s: &str) -> &str {
    s.trim_matches(is_ws)
}
pub fn trim_start(s: &str) -> &str {
    s.trim_start_matches(is_ws)
}

/// `String.length`: UTF-16 code units.
pub fn utf16_len(s: &str) -> usize {
    if s.is_ascii() {
        return s.len();
    }
    s.chars().map(char::len_utf16).sum()
}

/// The character starting at byte `i` (None past the end).
pub fn char_at(s: &str, i: usize) -> Option<char> {
    s.get(i..).and_then(|rest| rest.chars().next())
}

/// The character ending at byte `i` (None at the start).
pub fn char_before(s: &str, i: usize) -> Option<char> {
    s.get(..i).and_then(|head| head.chars().next_back())
}

/// `[\p{L}\p{N}]`, from the same Unicode tables the `regex` crate uses.
pub fn is_alnum(c: char) -> bool {
    if c.is_ascii() {
        return c.is_ascii_alphanumeric();
    }
    static TABLE: OnceLock<Vec<(u32, u32)>> = OnceLock::new();
    let ranges = TABLE.get_or_init(|| {
        use regex_syntax::hir::{Class, HirKind};
        let hir = regex_syntax::Parser::new().parse(r"[\p{L}\p{N}]").expect("the class parses");
        match hir.kind() {
            HirKind::Class(Class::Unicode(class)) => class.ranges().iter().map(|r| (r.start() as u32, r.end() as u32)).collect(),
            _ => unreachable!("a Unicode class"),
        }
    });
    let code = c as u32;
    let at = ranges.partition_point(|&(_, end)| end < code);
    at < ranges.len() && ranges[at].0 <= code
}

/// `ALNUM.test(src[k])` on one UTF-16 unit: a character outside the BMP
/// is a surrogate half there, never a letter.
pub fn is_alnum_unit(c: Option<char>) -> bool {
    matches!(c, Some(c) if (c as u32) <= 0xFFFF && is_alnum(c))
}

pub fn is_ascii_punct(b: u8) -> bool {
    b.is_ascii_punctuation()
}

/* ------------------------------- URIs ------------------------------- */

fn hex(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// `decodeURIComponent` (`reserved` empty) or `decodeURI` (`;/?:@&=+$,#`);
/// None where JavaScript throws.
fn decode_uri_with(s: &str, reserved: &[u8]) -> Option<String> {
    if !s.contains('%') {
        return Some(s.to_owned());
    }
    let b = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(b.len());
    let mut k = 0;
    let byte_at = |k: usize| -> Option<u8> {
        if k + 2 < b.len() && b[k] == b'%' {
            Some(hex(b[k + 1])? * 16 + hex(b[k + 2])?)
        } else {
            None
        }
    };
    while k < b.len() {
        if b[k] != b'%' {
            out.push(b[k]);
            k += 1;
            continue;
        }
        if k + 2 >= b.len() {
            return None;
        }
        let first = byte_at(k)?;
        if first < 0x80 {
            if reserved.contains(&first) {
                out.extend_from_slice(&b[k..k + 3]);
            } else {
                out.push(first);
            }
            k += 3;
            continue;
        }
        let n = if first & 0xE0 == 0xC0 {
            2
        } else if first & 0xF0 == 0xE0 {
            3
        } else if first & 0xF8 == 0xF0 {
            4
        } else {
            return None;
        };
        let mut seq = vec![first];
        let mut at = k + 3;
        for _ in 1..n {
            if at + 2 >= b.len() || b[at] != b'%' {
                return None;
            }
            let next = byte_at(at)?;
            if next & 0xC0 != 0x80 {
                return None;
            }
            seq.push(next);
            at += 3;
        }
        // Overlong forms, surrogates and code points past U+10FFFF throw.
        let text = std::str::from_utf8(&seq).ok()?;
        out.extend_from_slice(text.as_bytes());
        k = at;
    }
    String::from_utf8(out).ok()
}

/// `decodeURIComponent`, the value itself where it throws.
pub fn decode_component(s: &str) -> String {
    decode_uri_with(s, b"").unwrap_or_else(|| s.to_owned())
}

/// `decodeURI`, the value itself where it throws (`safeDecode`).
pub fn decode_uri(s: &str) -> String {
    decode_uri_with(s, b";/?:@&=+$,#").unwrap_or_else(|| s.to_owned())
}

/// `encodeURIComponent`.
pub fn encode_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for &b in s.as_bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push('%');
            out.push(char::from_digit((b >> 4) as u32, 16).unwrap().to_ascii_uppercase());
            out.push(char::from_digit((b & 15) as u32, 16).unwrap().to_ascii_uppercase());
        }
    }
    out
}

/* ------------------------------ numbers ----------------------------- */

/// `String(number)` (Number::toString) for a finite or infinite double.
pub fn number_to_string(x: f64) -> String {
    if x.is_nan() {
        return "NaN".into();
    }
    if x == 0.0 {
        return "0".into();
    }
    if x.is_infinite() {
        return if x > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    let sign = if x < 0.0 { "-" } else { "" };
    // Shortest round-trip digits, as `{:e}` gives them: d.ddde±x.
    let sci = format!("{:e}", x.abs());
    let (mantissa, exp) = sci.split_once('e').expect("an exponent");
    let digits: String = mantissa.chars().filter(|c| *c != '.').collect();
    let k = digits.len() as i32;
    let n = exp.parse::<i32>().expect("an exponent") + 1;
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", "0".repeat((-n) as usize))
    } else {
        let e = n - 1;
        let e = if e >= 0 { format!("+{e}") } else { e.to_string() };
        if k == 1 {
            format!("{digits}e{e}")
        } else {
            format!("{}.{}e{e}", &digits[..1], &digits[1..])
        }
    };
    format!("{sign}{body}")
}

/// A number as JSON that `JSON.parse` reads back as the same value (-0 kept).
pub fn number_json(x: f64) -> String {
    if x == 0.0 && x.is_sign_negative() {
        return "-0".into();
    }
    number_to_string(x)
}

/* ------------------------- regular expressions ------------------------ */

/// A JavaScript regular expression's source in the `regex` crate's
/// syntax, with JavaScript's meanings: `\s`, `\d`, `\w`, `\b` (ASCII),
/// `.` (no line terminators) and, with `ci`, the `i` flag (ASCII letters,
/// the only ones these patterns hold).
pub fn translate(js: &str, ci: bool) -> String {
    let chars: Vec<char> = js.chars().collect();
    let mut out = String::new();
    let mut in_class = false;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '\\' {
            let e = chars[i + 1];
            i += 2;
            match e {
                's' => out.push_str(&if in_class { WSC.to_string() } else { format!("[{WSC}]") }),
                'S' => out.push_str(&format!("[^{WSC}]")),
                'd' => out.push_str(if in_class { "0-9" } else { "[0-9]" }),
                'w' => out.push_str(if in_class { "0-9A-Za-z_" } else { "[0-9A-Za-z_]" }),
                'b' => out.push_str(r"(?-u:\b)"),
                'p' => {
                    out.push_str("\\p");
                    while chars[i] != '}' {
                        out.push(chars[i]);
                        i += 1;
                    }
                    out.push('}');
                    i += 1;
                }
                '1'..='9' => panic!("backreferences are not supported: {js}"),
                '/' => out.push('/'),
                _ => {
                    out.push('\\');
                    out.push(e);
                }
            }
            continue;
        }
        if in_class {
            if c == ']' {
                in_class = false;
                out.push(c);
            } else if ci && c.is_ascii_alphabetic() {
                if i + 2 < chars.len() && chars[i + 1] == '-' && chars[i + 2].is_ascii_alphabetic() {
                    let (a, b) = (c, chars[i + 2]);
                    out.push_str(&format!("{a}-{b}{}-{}", flip(a), flip(b)));
                    i += 3;
                    continue;
                }
                out.push(c);
                out.push(flip(c));
            } else {
                out.push(c);
            }
            i += 1;
            continue;
        }
        match c {
            '[' => {
                in_class = true;
                out.push('[');
                if chars.get(i + 1) == Some(&'^') {
                    out.push('^');
                    i += 1;
                }
            }
            '.' => out.push_str(r"[^\n\r\x{2028}\x{2029}]"),
            _ if ci && c.is_ascii_alphabetic() => {
                out.push('[');
                out.push(c);
                out.push(flip(c));
                out.push(']');
            }
            '{' if !chars.get(i + 1).is_some_and(|d| d.is_ascii_digit()) => out.push_str(r"\{"),
            '}' if !out.ends_with(|d: char| d.is_ascii_digit() || d == ',') => out.push_str(r"\}"),
            _ => out.push(c),
        }
        i += 1;
    }
    out
}

fn flip(c: char) -> char {
    if c.is_ascii_lowercase() {
        c.to_ascii_uppercase()
    } else {
        c.to_ascii_lowercase()
    }
}

pub fn compile(js: &str, ci: bool) -> Regex {
    let pattern = translate(js, ci);
    Regex::new(&pattern).unwrap_or_else(|error| panic!("{js} -> {pattern}: {error}"))
}

/// A JavaScript regular expression, compiled once: `js_re!(r"…")`, or
/// `js_re!(r"…", i)` for the `i` flag.
macro_rules! js_re {
    ($pattern:expr) => {{
        static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
        RE.get_or_init(|| $crate::markdown::js::compile($pattern, false))
    }};
    ($pattern:expr, i) => {{
        static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
        RE.get_or_init(|| $crate::markdown::js::compile($pattern, true))
    }};
}
pub(crate) use js_re;
