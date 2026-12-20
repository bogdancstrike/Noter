//! JavaScript's own rules, where the file-format ports must give exactly
//! what the TypeScript modules give: what `\s` and `trim()` count as
//! white space, `Number(text)`, `String(number)`, `Math.round`, string
//! lengths in UTF-16 units, `escapeHtml` (shared/richtext.ts) and
//! `escapeXml` (shared/xml.ts).
//!
//! Also the one way a port says "this input is outside what I reproduce
//! exactly" (a lone surrogate, a code point JavaScript would throw on):
//! an error whose message is [`FALLBACK`], on which the TypeScript side
//! runs its own reader instead, so the result is always the script's.

/// The message of an error that asks the caller to use the script reader.
pub const FALLBACK: &str = "\u{0}noter-native-fallback";

pub type Fallible<T> = Result<T, String>;

pub fn fallback<T>() -> Fallible<T> {
    Err(FALLBACK.to_string())
}

/// JavaScript's white space and line terminators (`\s`, `trim()`).
#[inline]
pub fn is_js_space(c: char) -> bool {
    if c.is_ascii() {
        return matches!(c, '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ');
    }
    matches!(c, '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}')
}

pub fn is_js_space_unit(c: u16) -> bool {
    char::from_u32(c as u32).is_some_and(is_js_space)
}

/// `text.trim()`.
pub fn trim(text: &str) -> &str {
    text.trim_matches(is_js_space)
}

pub fn trim_units(text: &[u16]) -> &[u16] {
    let start = text.iter().position(|&c| !is_js_space_unit(c)).unwrap_or(text.len());
    let end = text.iter().rposition(|&c| !is_js_space_unit(c)).map_or(start, |i| i + 1);
    &text[start..end.max(start)]
}

/// `text.length`: UTF-16 code units.
pub fn utf16_len(text: &str) -> usize {
    text.chars().map(char::len_utf16).sum()
}

/// The UTF-16 index of a byte offset (for error messages that name a position).
pub fn utf16_index(text: &str, byte: usize) -> usize {
    utf16_len(&text[..byte.min(text.len())])
}

/// `Number(text)` for a string.
pub fn to_number(text: &str) -> f64 {
    let s = trim(text);
    if s.is_empty() {
        return 0.0;
    }
    let bytes = s.as_bytes();
    if bytes.len() > 2 && bytes[0] == b'0' {
        let radix = match bytes[1] {
            b'x' | b'X' => 16,
            b'o' | b'O' => 8,
            b'b' | b'B' => 2,
            _ => 0,
        };
        if radix != 0 {
            let mut value = 0f64;
            for &b in &bytes[2..] {
                let digit = match (b as char).to_digit(radix) {
                    Some(d) => d,
                    None => return f64::NAN,
                };
                value = value * radix as f64 + digit as f64;
            }
            return value;
        }
    }
    let (sign, rest) = match bytes[0] {
        b'+' => (1.0, &s[1..]),
        b'-' => (-1.0, &s[1..]),
        _ => (1.0, s),
    };
    if rest == "Infinity" {
        return sign * f64::INFINITY;
    }
    if !decimal_literal(rest.as_bytes()) {
        return f64::NAN;
    }
    match rest.parse::<f64>() {
        Ok(value) => sign * value,
        Err(_) => f64::NAN,
    }
}

/// `DecimalDigits . DecimalDigits? Exp? | . DecimalDigits Exp? | DecimalDigits Exp?`
fn decimal_literal(b: &[u8]) -> bool {
    let mut i = 0;
    let int_start = i;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    let int_digits = i - int_start;
    let mut frac_digits = 0;
    if i < b.len() && b[i] == b'.' {
        i += 1;
        let start = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        frac_digits = i - start;
    }
    if int_digits == 0 && frac_digits == 0 {
        return false;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        i += 1;
        if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
            i += 1;
        }
        let start = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i == start {
            return false;
        }
    }
    i == b.len()
}

/// `String(number)`.
pub fn number_to_string(value: f64) -> String {
    let mut buffer = ryu_js::Buffer::new();
    buffer.format(value).to_string()
}

/// `Math.round(value)`.
pub fn round(value: f64) -> f64 {
    if !value.is_finite() {
        return value;
    }
    let floor = value.floor();
    let rounded = if value - floor >= 0.5 { floor + 1.0 } else { floor };
    if rounded == 0.0 && value.is_sign_negative() {
        -0.0
    } else {
        rounded
    }
}

/// `escapeHtml` (shared/richtext.ts): & < > " only.
pub fn escape_html(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    escape_html_into(text, &mut out);
    out
}

pub fn escape_html_into(text: &str, out: &mut String) {
    let mut last = 0;
    for (i, b) in text.bytes().enumerate() {
        let rep = match b {
            b'&' => "&amp;",
            b'<' => "&lt;",
            b'>' => "&gt;",
            b'"' => "&quot;",
            _ => continue,
        };
        out.push_str(&text[last..i]);
        out.push_str(rep);
        last = i + 1;
    }
    out.push_str(&text[last..]);
}

pub fn escape_html_units(text: &[u16], out: &mut Vec<u16>) {
    for &c in text {
        match c {
            0x26 => out.extend("&amp;".encode_utf16()),
            0x3c => out.extend("&lt;".encode_utf16()),
            0x3e => out.extend("&gt;".encode_utf16()),
            0x22 => out.extend("&quot;".encode_utf16()),
            _ => out.push(c),
        }
    }
}

/// `escapeXml` (shared/xml.ts): the five escapes, and the control
/// characters XML 1.0 cannot carry dropped.
pub fn escape_xml_into(text: &str, out: &mut String) {
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\u{0}'..='\u{8}' | '\u{B}' | '\u{C}' | '\u{E}'..='\u{1F}' => {}
            _ => out.push(c),
        }
    }
}

/// Text as UTF-16 back to a string; a lone surrogate (which JavaScript
/// keeps and Rust cannot) means the script reader must answer.
pub fn from_units(units: &[u16]) -> Fallible<String> {
    String::from_utf16(units).or_else(|_| fallback())
}

/// `new TextDecoder().decode(bytes)`: UTF-8, a leading BOM dropped, bad bytes as U+FFFD.
pub fn decode_utf8(bytes: &[u8]) -> String {
    let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    String::from_utf8_lossy(bytes).into_owned()
}

/// `value.toLocaleString("en")` for a whole number: thousands separated by commas.
pub fn thousands(value: usize) -> String {
    let digits = value.to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_read_as_javascript_reads_them() {
        assert_eq!(to_number(""), 0.0);
        assert_eq!(to_number("  12 "), 12.0);
        assert_eq!(to_number("1.5e3"), 1500.0);
        assert_eq!(to_number(".5"), 0.5);
        assert_eq!(to_number("5."), 5.0);
        assert_eq!(to_number("0x1F"), 31.0);
        assert_eq!(to_number("-Infinity"), f64::NEG_INFINITY);
        assert!(to_number("inf").is_nan());
        assert!(to_number("1,5").is_nan());
        assert!(to_number("-0x1").is_nan());
        assert!(to_number("e5").is_nan());
        assert_eq!(to_number("\u{a0}7\u{feff}"), 7.0);
    }

    #[test]
    fn numbers_print_as_javascript_prints_them() {
        assert_eq!(number_to_string(1.0), "1");
        assert_eq!(number_to_string(-0.0), "0");
        assert_eq!(number_to_string(0.1 + 0.2), "0.30000000000000004");
        assert_eq!(number_to_string(1e21), "1e+21");
        assert_eq!(number_to_string(1e-7), "1e-7");
        assert_eq!(number_to_string(123456.789), "123456.789");
    }

    #[test]
    fn round_is_half_up() {
        assert_eq!(round(2.5), 3.0);
        assert_eq!(round(-2.5), -2.0);
        assert_eq!(round(0.49999999999999994), 0.0);
        assert!(round(-0.2).is_sign_negative());
    }

    #[test]
    fn trims_javascript_white_space() {
        assert_eq!(trim("\u{feff} a \u{3000}"), "a");
        assert_eq!(trim("\u{85}a"), "\u{85}a");
    }

    #[test]
    fn escapes_and_thousands() {
        assert_eq!(escape_html("a<b>&\"c'"), "a&lt;b&gt;&amp;&quot;c'");
        let mut out = String::new();
        escape_xml_into("x\u{1}<\u{9}", &mut out);
        assert_eq!(out, "x&lt;\u{9}");
        assert_eq!(thousands(50000), "50,000");
        assert_eq!(thousands(999), "999");
        assert_eq!(thousands(1234567), "1,234,567");
        assert_eq!(decode_utf8(b"\xEF\xBB\xBFhi\xff"), "hi\u{fffd}");
    }
}
