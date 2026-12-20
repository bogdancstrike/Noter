//! JavaScript's string semantics, where the note reader must come out
//! byte for byte as the TypeScript does:
//!
//! - `\s` in a JavaScript pattern (and `trim()`) is WhiteSpace plus
//!   LineTerminator, which is not Unicode's White_Space (it has U+FEFF and
//!   lacks U+0085);
//! - `slice` counts UTF-16 code units.

/// Whether `c` is in JavaScript's `\s`.
#[inline]
pub fn is_js_ws(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}'
    )
}

/// `value.trim()`.
#[inline]
pub fn js_trim(value: &str) -> &str {
    value.trim_matches(is_js_ws)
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
