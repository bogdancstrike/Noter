//! Text put into another language, and read back: HTML, XML and ids.
//! The one place these rules live in the back end; the window's are in
//! `src/shared/encode.ts`. Both run `test/fixtures/encode-cases.json`.

use crate::js::is_js_space;
use regex::Regex;
use std::borrow::Cow;
use std::sync::OnceLock;

/// `escapeHtml`: text for the inside of an element or a quoted attribute.
pub fn escape_html(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    escape_html_into(text, &mut out);
    out
}

pub fn escape_html_into(text: &str, out: &mut String) {
    let mut last = 0;
    for (i, b) in text.bytes().enumerate() {
        let written = match b {
            b'&' => "&amp;",
            b'<' => "&lt;",
            b'>' => "&gt;",
            b'"' => "&quot;",
            _ => continue,
        };
        out.push_str(&text[last..i]);
        out.push_str(written);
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

/// `escapeXml`: the same for XML, without the characters XML 1.0 cannot hold.
pub fn escape_xml(text: &str) -> String {
    let mut out = escape_html(text);
    out.retain(|c| !matches!(c, '\u{0}'..='\u{8}' | '\u{B}' | '\u{C}' | '\u{E}'..='\u{1F}' | '\u{FFFE}' | '\u{FFFF}'));
    out
}

fn named(name: &str) -> Option<char> {
    Some(match name.to_ascii_lowercase().as_str() {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => '\u{A0}',
        "ndash" => '–',
        "mdash" => '—',
        "hellip" => '…',
        "laquo" => '«',
        "raquo" => '»',
        "copy" => '©',
        "reg" => '®',
        "trade" => '™',
        "middot" => '·',
        "bull" => '•',
        "rarr" => '→',
        "larr" => '←',
        _ => return None,
    })
}

/// The character the entity at the start of `text` stands for, and the entity's length;
/// None where there is none, or it names no character (it is text then).
pub fn entity(text: &str) -> Option<(char, usize)> {
    let body = text.strip_prefix('&')?;
    let run = |from: usize, ok: fn(&u8) -> bool| body.as_bytes()[from..].iter().take_while(|b| ok(b)).count();
    let (start, end, radix) = match body.as_bytes() {
        [b'#', b'x' | b'X', ..] => (2, 2 + run(2, u8::is_ascii_hexdigit), 16),
        [b'#', ..] => (1, 1 + run(1, u8::is_ascii_digit), 10),
        _ => (0, run(0, u8::is_ascii_alphabetic), 0),
    };
    if end == start || body.as_bytes().get(end) != Some(&b';') {
        return None;
    }
    let found = match radix {
        0 => named(&body[..end]),
        radix => u32::from_str_radix(&body[start..end], radix).ok().filter(|code| *code > 0).and_then(char::from_u32),
    };
    found.map(|c| (c, end + 2))
}

/// `decodeEntities`: the common names, decimal and hex; any other stays as written.
pub fn decode_entities(text: &str) -> Cow<'_, str> {
    if memchr::memchr(b'&', text.as_bytes()).is_none() {
        return Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len());
    let (mut last, mut from) = (0, 0);
    while let Some(at) = memchr::memchr(b'&', &text.as_bytes()[from..]).map(|k| from + k) {
        from = at + 1;
        if let Some((c, length)) = entity(&text[at..]) {
            out.push_str(&text[last..at]);
            out.push(c);
            from = at + length;
            last = from;
        }
    }
    out.push_str(&text[last..]);
    Cow::Owned(out)
}

/// `cssValue`: whether a colour or a font from a file can be read as nothing but a value.
pub fn is_css_value(text: &str) -> bool {
    fn mark(c: char) -> bool {
        static MARKS: OnceLock<Regex> = OnceLock::new();
        let marks = MARKS.get_or_init(|| Regex::new(r"^[\p{L}\p{M}\p{N}]$").expect("the pattern compiles"));
        marks.is_match(c.encode_utf8(&mut [0; 4]))
    }
    let ok = |c: char| {
        c.is_ascii_alphanumeric() || matches!(c, '_' | ',' | '\'' | '"' | '#' | '(' | ')' | '.' | '/' | '%' | '+' | '-') || is_js_space(c) || (!c.is_ascii() && mark(c))
    };
    text.chars().all(ok) && !text.to_ascii_lowercase().contains("url(")
}

/// The longest id kept, in UTF-16 units.
const ID_LENGTH: usize = 64;

/// `safeId`: letters, digits, `_ - . :`, 64 at most; another id has its other
/// characters written as `_` and a mark of the whole text (32-bit FNV-1a) after it.
pub fn safe_id(text: Cow<'_, str>) -> Cow<'_, str> {
    let ok = |c: char| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.' | ':');
    if text.len() <= ID_LENGTH && text.chars().all(ok) {
        return text;
    }
    let units = text.chars().flat_map(|c| std::iter::repeat_n(if ok(c) { c } else { '_' }, c.len_utf16()));
    let hash = text.encode_utf16().fold(0x811c_9dc5u32, |hash, unit| (hash ^ u32::from(unit)).wrapping_mul(0x0100_0193));
    Cow::Owned(units.take(ID_LENGTH - 9).collect::<String>() + &format!("_{hash:08x}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::render::{plain::plain_text, sanitize::sanitize_html};
    use serde_json::Value;

    /// The cases shared with the window (`test/encode-cases.test.ts`): function → [text, result] pairs.
    #[test]
    fn the_shared_cases_come_out_as_the_file_says() {
        let cases: Value = serde_json::from_str(include_str!("../../test/fixtures/encode-cases.json")).expect("the cases are JSON");
        let run = |name: &str, f: &dyn Fn(&str) -> String| {
            let pairs = cases[name].as_array().unwrap_or_else(|| panic!("{name} has cases"));
            for pair in pairs {
                let (text, expected) = (pair[0].as_str().unwrap(), pair[1].as_str().unwrap());
                assert_eq!(f(text), expected, "{name}({text:?})");
            }
        };
        run("escapeHtml", &|text| escape_html(text));
        run("escapeXml", &|text| escape_xml(text));
        run("decodeEntities", &|text| decode_entities(text).into_owned());
        run("safeId", &|text| safe_id(text.into()).into_owned());
        run("cssValue", &|text| if is_css_value(text) { text.to_owned() } else { "refused".to_owned() });
        run("sanitizeHtml", &|text| sanitize_html(text));
        run("sanitizeHtml", &|text| sanitize_html(&sanitize_html(text)));
        run("plainText", &|text| plain_text(text));
    }

    #[test]
    fn utf16_text_is_escaped_the_same() {
        let mut out = Vec::new();
        escape_html_units(&"a<b>&\"é".encode_utf16().collect::<Vec<_>>(), &mut out);
        assert_eq!(String::from_utf16(&out).unwrap(), escape_html("a<b>&\"é"));
    }
}
