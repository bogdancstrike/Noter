//! JavaScript's string semantics, where the TypeScript renderer leans on
//! them and the output must come out byte for byte the same:
//!
//! - `\s` in a JavaScript pattern (and `trim()`) is WhiteSpace plus
//!   LineTerminator, which is not Unicode's White_Space (it has U+FEFF and
//!   lacks U+0085);
//! - lengths and `slice` count UTF-16 code units;
//! - `String(number)` and `Math.round`;
//! - `decodeURIComponent` / `decodeURI`, which refuse malformed input;
//! - `JSON.stringify` of a string (lone surrogates come out as `\udxxx`).

use std::fmt::Write as _;

/// Whether `c` is in JavaScript's `\s`.
#[inline]
pub fn is_js_ws(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}'
    )
}

/// JavaScript's `\s` as the inside of a `regex` character class.
pub const JS_WS: &str = r"\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}";

/// `value.trim()`.
#[inline]
pub fn js_trim(value: &str) -> &str {
    value.trim_matches(is_js_ws)
}

/// `value.replace(/\s+/g, " ")`.
pub fn collapse_ws(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut in_ws = false;
    for c in value.chars() {
        if is_js_ws(c) {
            if !in_ws {
                out.push(' ');
                in_ws = true;
            }
        } else {
            out.push(c);
            in_ws = false;
        }
    }
    out
}

/// A pattern matching `word` ASCII-case-insensitively, as JavaScript's
/// `i` flag does for ASCII (the `regex` crate's `(?i)` would also let
/// `s` match `ſ` and `k` the Kelvin sign).
pub fn ci(word: &str) -> String {
    let mut out = String::new();
    for c in word.chars() {
        if c.is_ascii_alphabetic() {
            out.push('[');
            out.push(c.to_ascii_lowercase());
            out.push(c.to_ascii_uppercase());
            out.push(']');
        } else {
            out.push_str(&regex::escape(&c.to_string()));
        }
    }
    out
}

/// `escapeHtml` (richtext.ts): `& < > "`.
pub fn push_escaped(out: &mut String, value: &str) {
    let bytes = value.as_bytes();
    let mut from = 0;
    for (i, &b) in bytes.iter().enumerate() {
        let rep = match b {
            b'&' => "&amp;",
            b'<' => "&lt;",
            b'>' => "&gt;",
            b'"' => "&quot;",
            _ => continue,
        };
        out.push_str(&value[from..i]);
        out.push_str(rep);
        from = i + 1;
    }
    out.push_str(&value[from..]);
}

pub fn escape_html(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 8);
    push_escaped(&mut out, value);
    out
}

/// The length in UTF-16 code units.
#[inline]
pub fn utf16_len(value: &str) -> usize {
    if value.is_ascii() {
        value.len()
    } else {
        value.chars().map(char::len_utf16).sum()
    }
}

/// `value.slice(0, units)`: the whole characters that fit, and the high
/// surrogate of a pair the cut went through (JavaScript keeps it alone).
pub fn utf16_prefix(value: &str, units: usize) -> (&str, Option<u16>) {
    if value.len() <= units && value.is_ascii() {
        return (value, None);
    }
    let mut count = 0;
    for (at, c) in value.char_indices() {
        let width = c.len_utf16();
        if count + width > units {
            if count < units {
                let mut pair = [0u16; 2];
                c.encode_utf16(&mut pair);
                return (&value[..at], Some(pair[0]));
            }
            return (&value[..at], None);
        }
        count += width;
    }
    (value, None)
}

/// `value.slice(0, units)` as Rust text: a cut pair becomes U+FFFD, which
/// is what writing the JavaScript string out as UTF-8 does with it.
pub fn utf16_slice_lossy(value: &str, units: usize) -> String {
    let (head, lone) = utf16_prefix(value, units);
    let mut out = head.to_string();
    if lone.is_some() {
        out.push('\u{FFFD}');
    }
    out
}

/// `String(value)` for a number.
pub fn num(value: f64) -> String {
    if value == 0.0 {
        return "0".into();
    }
    if value.is_nan() {
        return "NaN".into();
    }
    if value.is_infinite() {
        return if value > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    if value.fract() == 0.0 && value.abs() < 1e21 {
        return format!("{}", value as i128);
    }
    let mut buffer = ryu_js::Buffer::new();
    buffer.format(value).to_string()
}

/// `Math.round(value)`: halves go up (towards +∞).
pub fn round(value: f64) -> f64 {
    if !value.is_finite() {
        return value;
    }
    let floor = value.floor();
    if value - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    }
}

fn hex(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// The ECMAScript Decode operation: `None` where JavaScript throws a URIError.
fn decode(value: &str, reserved: &[u8]) -> Option<String> {
    let bytes = value.as_bytes();
    if !bytes.contains(&b'%') {
        return Some(value.to_string());
    }
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    let byte_at = |i: usize| -> Option<u8> {
        if bytes.get(i) != Some(&b'%') {
            return None;
        }
        Some(hex(*bytes.get(i + 1)?)? * 16 + hex(*bytes.get(i + 2)?)?)
    };
    while i < bytes.len() {
        if bytes[i] != b'%' {
            out.push(bytes[i]);
            i += 1;
            continue;
        }
        let first = byte_at(i)?;
        if first < 0x80 {
            if reserved.contains(&first) {
                out.extend_from_slice(&bytes[i..i + 3]);
            } else {
                out.push(first);
            }
            i += 3;
            continue;
        }
        let n = first.leading_ones() as usize;
        if n == 1 || n > 4 {
            return None;
        }
        let mut seq = vec![first];
        let mut at = i + 3;
        for _ in 1..n {
            let next = byte_at(at)?;
            if next & 0xC0 != 0x80 {
                return None;
            }
            seq.push(next);
            at += 3;
        }
        std::str::from_utf8(&seq).ok()?;
        out.extend_from_slice(&seq);
        i = at;
    }
    String::from_utf8(out).ok()
}

/// `decodeURIComponent(value)`, `None` where it throws.
pub fn decode_uri_component(value: &str) -> Option<String> {
    decode(value, b"")
}

/// `decodeURI(value)`, `None` where it throws.
pub fn decode_uri(value: &str) -> Option<String> {
    decode(value, b";/?:@&=+$,#")
}

/// `JSON.stringify(value)` for a string, appended to `out`.
pub fn push_json_string(out: &mut String, value: &str) {
    out.push('"');
    push_json_inner(out, value);
    out.push('"');
}

/// The inside of a JSON string, without the quotes.
pub fn push_json_inner(out: &mut String, value: &str) {
    let bytes = value.as_bytes();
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
                out.push_str(&value[from..i]);
                let _ = write!(out, "\\u{:04x}", b);
                from = i + 1;
                continue;
            }
            _ => continue,
        };
        out.push_str(&value[from..i]);
        out.push_str(rep);
        from = i + 1;
    }
    out.push_str(&value[from..]);
}

/// A lone surrogate as `JSON.stringify` writes it.
pub fn push_json_lone(out: &mut String, unit: u16) {
    let _ = write!(out, "\\u{:04x}", unit);
}

/// FNV-1a over UTF-16 code units, 32 bits, as 8 hex digits (`hashText`).
pub fn hash_text(value: &str) -> String {
    let mut hash: u32 = 0x811c9dc5;
    if value.is_ascii() {
        for &b in value.as_bytes() {
            hash ^= b as u32;
            hash = hash.wrapping_mul(0x01000193);
        }
    } else {
        for unit in value.encode_utf16() {
            hash ^= unit as u32;
            hash = hash.wrapping_mul(0x01000193);
        }
    }
    format!("{:08x}", hash)
}
