//! Noter's own notes (`.noter.html`) read natively: `fromHtml`
//! (src/shared/serialize.ts) — the document JSON found in the page's
//! `<script id="noter-document">`, parsed, and normalised exactly as
//! `normalizeDoc` does it — for the workspace index, search
//! and Replace's search for candidates. A note that will be edited is not
//! read here: the window reads it from the JSON as found (`editable`).
//!
//! Every answer is the normalised document as JSON (for `JSON.parse`),
//! `null` where `fromHtml` gives null, or a decline: the note is then
//! read in script, so the result is always the script's. Declined: a
//! file that is not UTF-8, a page without the script tag or with JSON
//! that does not parse (the script decides what those are), project
//! plans (rescheduled by TypeScript's scheduler), and the few values the
//! port cannot carry exactly (see `json.rs`, `js.rs`, `parts.rs`).
//!
//! Ids a file is missing are made fresh, as `newId` makes them.

pub mod diagram;
pub mod index;
pub mod js;
pub mod json;
pub mod norm;
pub mod old;
pub mod parts;
#[cfg(test)]
mod tests;

pub use crate::markdown::js::Bail;

/// Whether `hay[at..]` starts with `needle`, ASCII case ignored.
#[inline]
fn at_ci(hay: &[u8], at: usize, needle: &[u8]) -> bool {
    hay.len() >= at + needle.len() && hay[at..at + needle.len()].eq_ignore_ascii_case(needle)
}

/// Where `/<\/script>/i` first matches at or after `from`.
fn script_end(b: &[u8], from: usize) -> Option<usize> {
    let mut at = from;
    while let Some(k) = memchr::memchr(b'<', &b[at..]) {
        let p = at + k;
        if at_ci(b, p, b"</script>") {
            return Some(p);
        }
        at = p + 1;
    }
    None
}

/// Whether the tag text holds `id=["']noter-document["']` (ASCII case ignored).
fn has_doc_id(tag: &[u8]) -> bool {
    let mut at = 0;
    while at + 3 <= tag.len() {
        if at_ci(tag, at, b"id=") && tag.get(at + 3).is_some_and(|q| *q == b'"' || *q == b'\'') && at_ci(tag, at + 4, b"noter-document") && tag.get(at + 18).is_some_and(|q| *q == b'"' || *q == b'\'') {
            return true;
        }
        at += 1;
    }
    false
}

/// The document's JSON in a saved note, as `fromHtml` finds it:
/// a bare document (the text starts with `{`), else the first match of
/// `/<script[^>]*id=["']noter-document["'][^>]*>([\s\S]*?)<\/script>/i`.
pub fn doc_text(source: &str) -> Option<&str> {
    let trimmed = crate::js::trim(source);
    if trimmed.starts_with('{') {
        return Some(trimmed);
    }
    let b = source.as_bytes();
    let mut at = 0;
    while let Some(k) = memchr::memchr(b'<', &b[at..]) {
        let p = at + k;
        at = p + 1;
        if !at_ci(b, p, b"<script") {
            continue;
        }
        // `[^>]*`: the rest of the tag, up to its first `>`.
        let Some(close) = memchr::memchr(b'>', &b[p + 7..]).map(|k| p + 7 + k) else { return None };
        if !has_doc_id(&b[p + 7..close]) {
            continue;
        }
        // A tag with no `</script>` after it: no later one has one either.
        let end = script_end(b, close + 1)?;
        return Some(&source[close + 1..end]);
    }
    None
}

/// The document of a note that will be edited, as its file holds it: the
/// JSON text, for the window to read (`fromHtml`, the one reader of what is
/// edited and written back, so a field this back end does not know is
/// never lost). None where the file carries no document.
///
/// Only its outline is looked at: an object with a list of pages, or a
/// version 1 drawing's elements.
pub fn editable(source: &str) -> Option<&str> {
    let text = doc_text(source)?;
    serde_json::from_str::<Outline>(text).is_ok_and(|outline| outline.0).then_some(text)
}

/// Whether a JSON value is a note's document, read without keeping any of it.
struct Outline(bool);

impl<'de> serde::Deserialize<'de> for Outline {
    fn deserialize<D: serde::Deserializer<'de>>(source: D) -> Result<Self, D::Error> {
        struct Fields;
        impl<'de> serde::de::Visitor<'de> for Fields {
            type Value = Outline;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a note's document")
            }
            fn visit_map<M: serde::de::MapAccess<'de>>(self, mut map: M) -> Result<Outline, M::Error> {
                let (mut pages, mut elements) = (false, false);
                while let Some(key) = map.next_key::<String>()? {
                    match key.as_str() {
                        "pages" => pages = map.next_value::<IsList>()?.0,
                        "elements" => elements = map.next_value::<IsList>()?.0,
                        _ => {
                            map.next_value::<serde::de::IgnoredAny>()?;
                        }
                    }
                }
                Ok(Outline(pages || elements))
            }
        }
        source.deserialize_map(Fields)
    }
}

/// Whether a JSON value is a list.
struct IsList(bool);

impl<'de> serde::Deserialize<'de> for IsList {
    fn deserialize<D: serde::Deserializer<'de>>(source: D) -> Result<Self, D::Error> {
        struct AnyKind;
        impl<'de> serde::de::Visitor<'de> for AnyKind {
            type Value = IsList;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("any JSON")
            }
            fn visit_seq<S: serde::de::SeqAccess<'de>>(self, mut list: S) -> Result<IsList, S::Error> {
                while list.next_element::<serde::de::IgnoredAny>()?.is_some() {}
                Ok(IsList(true))
            }
            fn visit_map<M: serde::de::MapAccess<'de>>(self, mut map: M) -> Result<IsList, M::Error> {
                while map.next_entry::<serde::de::IgnoredAny, serde::de::IgnoredAny>()?.is_some() {}
                Ok(IsList(false))
            }
            fn visit_bool<E>(self, _: bool) -> Result<IsList, E> {
                Ok(IsList(false))
            }
            fn visit_i64<E>(self, _: i64) -> Result<IsList, E> {
                Ok(IsList(false))
            }
            fn visit_u64<E>(self, _: u64) -> Result<IsList, E> {
                Ok(IsList(false))
            }
            fn visit_f64<E>(self, _: f64) -> Result<IsList, E> {
                Ok(IsList(false))
            }
            fn visit_str<E>(self, _: &str) -> Result<IsList, E> {
                Ok(IsList(false))
            }
            fn visit_unit<E>(self) -> Result<IsList, E> {
                Ok(IsList(false))
            }
        }
        source.deserialize_any(AnyKind)
    }
}

