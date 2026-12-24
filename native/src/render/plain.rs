//! The words of rich text, with the markup taken off (`plainText`, src/shared/richtext.ts).

use crate::encode::decode_entities;
use crate::markdown::js::{is_ws, trim};

/// Where `needle` is next, from `from` on.
fn next(needle: u8, hay: &[u8], from: usize) -> Option<usize> {
    memchr::memchr(needle, hay.get(from..)?).map(|k| from + k)
}

fn starts_with_ci(s: &[u8], prefix: &[u8]) -> bool {
    s.len() >= prefix.len() && s[..prefix.len()].eq_ignore_ascii_case(prefix)
}

/// `plainText`: the words, with the markup taken off.
pub fn plain_text(html: &str) -> String {
    let mut s: std::borrow::Cow<str> = html.into();
    if s.contains('<') {
        // `<(br|\/p|\/div|\/li)[^>]*>` → " ", then `<[^>]*>` → "".
        let mut first = String::with_capacity(s.len());
        let b = s.as_bytes();
        let mut i = 0;
        let mut start = 0;
        while let Some(at) = next(b'<', b, i) {
            let rest = &b[at + 1..];
            let len = [&b"br"[..], b"/p", b"/div", b"/li"].iter().find(|p| starts_with_ci(rest, p)).map(|p| p.len());
            if let Some(len) = len {
                if let Some(close) = next(b'>', b, at + 1 + len) {
                    first.push_str(&s[start..at]);
                    first.push(' ');
                    start = close + 1;
                    i = close + 1;
                    continue;
                }
                break;
            }
            i = at + 1;
        }
        first.push_str(&s[start..]);
        let mut second = String::with_capacity(first.len());
        let b = first.as_bytes();
        let mut start = 0;
        let mut i = 0;
        while let Some(at) = next(b'<', b, i) {
            match next(b'>', b, at + 1) {
                Some(close) => {
                    second.push_str(&first[start..at]);
                    start = close + 1;
                    i = close + 1;
                }
                None => break,
            }
        }
        second.push_str(&first[start..]);
        s = second.into();
    }
    let s = decode_entities(&s);
    // `\s+` → " ", then trim.
    let mut out = String::with_capacity(s.len());
    let mut in_space = false;
    for c in trim(&s).chars() {
        if is_ws(c) {
            if !in_space {
                out.push(' ');
            }
            in_space = true;
        } else {
            out.push(c);
            in_space = false;
        }
    }
    out
}
