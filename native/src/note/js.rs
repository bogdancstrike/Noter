//! The coercions the normalisers lean on, as TypeScript evaluates them:
//! `num`, `str`, `bool`, `oneOf` (src/shared/serialize.ts), `String(value)`,
//! `Number(value)`, `Math.round`, `trim()`, `slice` in UTF-16 units.
//! Text comes back borrowed from the file wherever it can.

use super::json::{J, S};
use super::Bail;
use crate::js::{round as js_round, to_number, trim};
use std::borrow::Cow;

pub type R<T> = Result<T, Bail>;

/// A field of a value that may be missing (`value?.[key]` on whatever it is).
#[inline]
pub fn field<'b, 'a>(v: Option<&'b J<'a>>, key: &str) -> Option<&'b J<'a>> {
    v.and_then(|v| v.get(key))
}

/// The text of a value, as borrowed as it was.
#[inline]
pub fn cow<'a>(text: &S<'a>) -> S<'a> {
    match text {
        Cow::Borrowed(b) => Cow::Borrowed(b),
        Cow::Owned(o) => Cow::Owned(o.clone()),
    }
}

/// `String(value)`; `None` is `undefined`.
pub fn js_string<'a>(v: Option<&J<'a>>) -> S<'a> {
    match v {
        None => "undefined".into(),
        Some(J::Null) => "null".into(),
        Some(J::Bool(b)) => if *b { "true" } else { "false" }.into(),
        Some(J::Num(n)) => num_string(*n).into(),
        Some(J::Str(s)) => cow(s),
        Some(J::Arr(items)) => join(items, ",").into(),
        Some(J::Obj(_)) => "[object Object]".into(),
    }
}

/// `array.join(sep)`: null (and undefined) as "".
pub fn join(items: &[J<'_>], sep: &str) -> String {
    let mut out = String::new();
    for (i, item) in items.iter().enumerate() {
        if i > 0 {
            out.push_str(sep);
        }
        if !matches!(item, J::Null) {
            out.push_str(&js_string(Some(item)));
        }
    }
    out
}

/// `String(number)`.
pub fn num_string(n: f64) -> String {
    crate::js::number_to_string(n)
}

/// `Number(value)`.
pub fn to_num(v: Option<&J<'_>>) -> f64 {
    match v {
        None => f64::NAN,
        Some(J::Null) => 0.0,
        Some(J::Bool(b)) => f64::from(u8::from(*b)),
        Some(J::Num(n)) => *n,
        Some(J::Str(s)) => to_number(s),
        Some(J::Arr(_)) => to_number(&js_string(v)),
        Some(J::Obj(_)) => f64::NAN,
    }
}

/// `num(value, fallback)`.
pub fn num(v: Option<&J<'_>>, fallback: f64) -> f64 {
    let n = match v {
        Some(J::Num(n)) => *n,
        _ => to_num(v),
    };
    if n.is_finite() {
        n
    } else {
        fallback
    }
}

/// `str(value, fallback)`.
pub fn str_or<'a>(v: Option<&J<'a>>, fallback: &'static str) -> S<'a> {
    match v {
        Some(J::Str(s)) => cow(s),
        _ => Cow::Borrowed(fallback),
    }
}

/// `str(value)`.
pub fn s<'a>(v: Option<&J<'a>>) -> S<'a> {
    str_or(v, "")
}

/// `str(value)`, only to look at.
pub fn sref<'b>(v: Option<&'b J<'_>>) -> &'b str {
    match v {
        Some(J::Str(s)) => s,
        _ => "",
    }
}

/// `str(value, fallback) || fallback`.
pub fn str_nonempty<'a>(v: Option<&J<'a>>, fallback: &'static str) -> S<'a> {
    match v {
        Some(J::Str(s)) if !s.is_empty() => cow(s),
        _ => Cow::Borrowed(fallback),
    }
}

/// `bool(value, fallback)`.
pub fn boolean(v: Option<&J<'_>>, fallback: bool) -> bool {
    match v {
        Some(J::Bool(b)) => *b,
        _ => fallback,
    }
}

/// `value === true`.
pub fn is_true(v: Option<&J<'_>>) -> bool {
    matches!(v, Some(J::Bool(true)))
}

/// `oneOf(value, allowed, fallback)`.
pub fn one_of(v: Option<&J<'_>>, allowed: &[&'static str], fallback: &'static str) -> &'static str {
    match v {
        Some(J::Str(s)) => allowed.iter().find(|a| **a == s.as_ref()).copied().unwrap_or(fallback),
        _ => fallback,
    }
}

/// `Math.round`.
#[inline]
pub fn round(n: f64) -> f64 {
    js_round(n)
}

/// `Math.max(low, Math.min(high, value))`.
#[inline]
pub fn clamp(value: f64, low: f64, high: f64) -> f64 {
    low.max(high.min(value))
}

/// `text.trim()`.
#[inline]
pub fn jtrim(text: &str) -> &str {
    trim(text)
}

/// `text.trim()`, as borrowed as it was.
pub fn trim_cow(text: S<'_>) -> S<'_> {
    match text {
        Cow::Borrowed(b) => Cow::Borrowed(trim(b)),
        Cow::Owned(o) => {
            let t = trim(&o);
            if t.len() == o.len() {
                Cow::Owned(o)
            } else {
                Cow::Owned(t.to_owned())
            }
        }
    }
}

/// `text.slice(0, units)`, declined where it would cut a surrogate pair in two.
pub fn slice16(text: S<'_>, units: usize) -> R<S<'_>> {
    if text.len() <= units {
        return Ok(text);
    }
    let (head, lone) = crate::render::js::utf16_prefix(&text, units);
    if lone.is_some() {
        return Err(Bail);
    }
    let end = head.len();
    if end == text.len() {
        return Ok(text);
    }
    Ok(match text {
        Cow::Borrowed(b) => Cow::Borrowed(&b[..end]),
        Cow::Owned(o) => Cow::Owned(o[..end].to_owned()),
    })
}

/// `text.length`.
pub fn len16(text: &str) -> usize {
    crate::js::utf16_len(text)
}

/// `safeId(value)`: an id read from a file, "" when there is none.
pub fn id_of<'a>(v: Option<&J<'a>>) -> S<'a> {
    crate::encode::safe_id(s(v))
}

/// `cssValue(value, null)`: a colour or a font that is nothing more.
pub fn css<'a>(v: Option<&J<'a>>) -> Option<S<'a>> {
    match v {
        Some(J::Str(s)) if crate::encode::is_css_value(s) => Some(cow(s)),
        _ => None,
    }
}

/// `cssValue(value, fallback)`.
pub fn css_or<'a>(v: Option<&J<'a>>, fallback: &'static str) -> S<'a> {
    css(v).unwrap_or(Cow::Borrowed(fallback))
}

/// `cssValue(value, fallback) || fallback`.
pub fn css_nonempty<'a>(v: Option<&J<'a>>, fallback: &'static str) -> S<'a> {
    css(v).filter(|value| !value.is_empty()).unwrap_or(Cow::Borrowed(fallback))
}

/// An id read from a file, or a fresh one (`safeId(value) || newId(prefix)`).
pub fn id_or<'a>(v: Option<&J<'a>>, prefix: &str) -> S<'a> {
    match v {
        Some(J::Str(s)) if !s.is_empty() => id_of(v),
        _ => Cow::Owned(new_id(prefix)),
    }
}

/// `newId(prefix)` (src/shared/diagram.ts).
pub fn new_id(prefix: &str) -> String {
    crate::markdown::new_id(prefix)
}

/// `sanitizeHtml(str(value))`: text with no markup and no entity comes back trimmed.
pub fn sanitize<'a>(v: Option<&J<'a>>) -> S<'a> {
    let text = s(v);
    if !text.bytes().any(|b| matches!(b, b'<' | b'>' | b'&')) {
        return trim_cow(text);
    }
    Cow::Owned(crate::render::sanitize::sanitize_html(&text))
}

/// A number as a value.
#[inline]
pub fn n<'a>(value: f64) -> J<'a> {
    J::Num(value)
}

/// A string or null.
pub fn opt_str(v: Option<S<'_>>) -> J<'_> {
    v.map_or(J::Null, J::Str)
}

/// An array of a value, or `[]` (`Array.isArray(value) ? value : []`).
pub fn list<'b, 'a>(v: Option<&'b J<'a>>) -> &'b [J<'a>] {
    match v {
        Some(J::Arr(items)) => items,
        _ => &[],
    }
}

/// `/^\d{4}-\d{2}-\d{2}$/`.
pub fn is_iso_day(text: &str) -> bool {
    let b = text.as_bytes();
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// ASCII case-insensitive `starts_with`.
pub fn starts_ci(text: &str, prefix: &str) -> bool {
    text.len() >= prefix.len() && text.as_bytes()[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes())
}
