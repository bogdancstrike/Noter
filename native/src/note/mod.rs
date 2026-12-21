//! Noter's own notes (`.noter.html`) read natively: `fromHtml`
//! (src/shared/serialize.ts) — the document JSON found in the page's
//! `<script id="noter-document">`, parsed, and normalised exactly as
//! `normalizeDoc` does it — for the back end's readers: the workspace
//! index, opening and importing.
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

/// `fromHtml(source)` as JSON: `Some("null")` where the script gives null.
pub fn read_text(source: &str) -> Result<String, Bail> {
    let text = doc_text(source).ok_or(Bail)?;
    let raw = json::parse(text)?;
    Ok(match norm::normalize_doc(&raw)? {
        Some(doc) => {
            let mut out = String::with_capacity(text.len() + 256);
            json::write(&mut out, &doc);
            out
        }
        None => "null".into(),
    })
}

