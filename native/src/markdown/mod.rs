//! Markdown notes read natively, for the workspace store
//! (rpc/library/store.rs): many files at once, on every core, each giving
//! exactly what the TypeScript pipeline gives the store —
//! `readNoteFile` (`markdownToPages`, src/shared/markdown.ts), then
//! `docUnits` and `outlineOf` (src/shared/search.ts) and `indexNote`
//! (src/shared/workspaceindex.ts) — plus the note's packed search index.
//!
//! A port, function by function, of those modules for the blocks Markdown
//! makes (headings, paragraphs, lists, tables, code, quotes, dividers,
//! pictures). Every file that can be read gives a note: bytes that are not
//! UTF-8 read as U+FFFD, as they do when the note is opened, and a review
//! exported with the page is searched as comments are. Ids are random, as
//! `newId` makes them.

pub mod blocks;
mod emphasis;
pub mod entry;
pub mod frontmatter;
mod html;
pub mod import;
pub mod inline;
pub mod js;
pub mod json;
mod links;
mod page;
pub mod rich;
mod scan;
mod table;
#[cfg(test)]
mod tests;

use js::trim;
use json::V;
use std::sync::atomic::{AtomicU64, Ordering};

/// Ids as `newId` (src/shared/diagram.ts) makes them: prefix, the time in
/// base 36, a counter, three random characters. The counter starts far
/// above any the script's will reach, so the two never make the same id.
pub fn new_id(prefix: &str) -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(36u64.pow(6));
    let count = COUNTER.fetch_add(1, Ordering::Relaxed);
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    let stamp = base36(now);
    let stamp = &stamp[stamp.len().saturating_sub(5)..];
    // A paragraph ("p") made while the time starts with g would read as a page ("pg"), as in `newId`.
    let stamp = if prefix == "p" && stamp.starts_with('g') { format!("0{}", &stamp[1..]) } else { stamp.to_string() };
    // A small mix of the counter and the time stands in for Math.random.
    let mut x = count.wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ now.rotate_left(17);
    x ^= x >> 29;
    x = x.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x ^= x >> 32;
    let random = base36(36 * 36 * 36 + x % (36 * 36 * 36 * 35));
    format!("{prefix}{stamp}{}{}", base36(count), &random[1..4])
}

fn base36(mut n: u64) -> String {
    if n == 0 {
        return "0".into();
    }
    let mut digits = Vec::new();
    while n > 0 {
        digits.push(std::char::from_digit((n % 36) as u32, 36).unwrap());
        n /= 36;
    }
    digits.iter().rev().collect()
}

/// One Markdown note read whole (the tests).
#[cfg(test)]
pub struct Note {
    /// `{"outline":…,"units":…,"title":…,"pages":[…]}`.
    pub json: String,
    pub texts: Vec<String>,
}

/// The note's title: the file name without `.md`/`.markdown`.
pub fn title_of(path: &str) -> &str {
    let base = path.rsplit('/').next().unwrap_or(path);
    for ext in [".md", ".markdown"] {
        if base.len() >= ext.len() && base.is_char_boundary(base.len() - ext.len()) && base[base.len() - ext.len()..].eq_ignore_ascii_case(ext) {
            return &base[..base.len() - ext.len()];
        }
    }
    base
}

/// A Markdown file's text read whole, for the note at `path` (the tests).
#[cfg(test)]
pub fn read_note(source: &str, path: &str) -> Note {
    let (json, _, units) = read_parts(source, path, true);
    Note { json, texts: units.into_iter().map(|unit| unit.text).collect() }
}

/// The Markdown file at `path` with its units apart (the native search keeps them:
/// `searchstore.rs`): the note's JSON with `"units":[]`, its page's id and its units.
pub fn read_path_units(path: &str) -> std::io::Result<(String, String, Vec<entry::Unit>)> {
    let bytes = std::fs::read(path)?;
    Ok(read_parts(&String::from_utf8_lossy(&bytes), path, false))
}

fn read_parts(source: &str, path: &str, units_in_json: bool) -> (String, String, Vec<entry::Unit>) {
    let title = title_of(path);
    let page = page::read_page(source, title);
    let page_title = &page.title;
    let page_id = new_id("pg");
    let mut units = entry::page_units(page_title, &page.blocks);
    let remarks = page::remark_units(&page.remarks, &units);
    units.extend(remarks);
    let page = entry::page_entry(&page_id, page_title, &page.properties, &page.blocks, &units, path);
    let note_title = match trim(title) {
        "" => match entry::stem_of(path) {
            stem if stem.is_empty() => "Untitled note".to_owned(),
            stem => stem,
        },
        trimmed => trimmed.to_owned(),
    };
    let outline = V::obj(vec![
        ("title", V::s(title)),
        ("pages", V::A(vec![V::obj(vec![("id", V::s(&page_id)), ("title", V::s(page_title)), ("level", V::int(0))])])),
    ]);
    let unit_values: Vec<V> = units
        .iter()
        .filter(|_| units_in_json)
        .map(|unit| {
            V::obj(vec![
                ("pageId", V::s(&page_id)),
                ("blockId", unit.block_id.clone().map_or(V::Null, V::S)),
                ("kind", V::s(&unit.kind)),
                ("text", V::s(&unit.text)),
            ])
        })
        .collect();
    let mut json = String::with_capacity(source.len() + 512);
    json.push_str("{\"outline\":");
    json::write(&mut json, &outline);
    json.push_str(",\"units\":");
    json::write(&mut json, &V::A(unit_values));
    json.push_str(",\"title\":");
    json::write_str(&mut json, &note_title);
    json.push_str(",\"pages\":[");
    json::write(&mut json, &page);
    json.push_str("]}");
    (json, page_id, units)
}

