//! Markdown notes read natively, for the workspace store
//! (src/bun/workspace.ts): many files at once, on every core, each giving
//! exactly what the TypeScript pipeline gives the store —
//! `readNoteFile` (`markdownToPages`, src/shared/markdown.ts), then
//! `docUnits` and `outlineOf` (src/shared/search.ts) and `indexNote`
//! (src/shared/workspaceindex.ts) — plus the note's packed search index.
//!
//! A port, function by function, of those modules for the blocks Markdown
//! makes (headings, paragraphs, lists, tables, code, quotes, dividers,
//! pictures). Where the port would differ — a file that is not UTF-8, a
//! review exported with the page, a `file:` link, front matter TypeScript
//! throws on — the file is given back empty and the Bun side reads it in
//! script. The differential tests (src/bun/nativemarkdown.test.ts) hold
//! the two to the same JSON, ids aside: ids are random, as `newId` makes
//! them, and are compared by their order of first use.

pub mod blocks;
pub mod entry;
pub mod frontmatter;
pub mod import;
pub mod inline;
pub mod js;
pub mod json;
pub mod rich;
#[cfg(test)]
mod tests;

use js::{trim, Bail, R};
use json::V;
use napi::bindgen_prelude::Uint32Array;
use napi_derive::napi;
use rayon::prelude::*;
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

/// One Markdown note as the store keeps it.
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

/// A Markdown file's text as the store reads it, for the note at `path`.
pub fn read_note(source: &str, path: &str) -> R<Note> {
    let (json, _, units) = read_parts(source, path, true)?;
    Ok(Note { json, texts: units.into_iter().map(|unit| unit.text).collect() })
}

/// The same with the units apart (the native search keeps them: `searchstore.rs`): the
/// note's JSON with `"units":[]`, its page's id and its units.
pub fn read_note_units(source: &str, path: &str) -> R<(String, String, Vec<entry::Unit>)> {
    read_parts(source, path, false)
}

/// Reads a Markdown file's text from `path` (`read_note_units`).
pub fn read_path_units(path: &str) -> R<(String, String, Vec<entry::Unit>)> {
    let bytes = std::fs::read(path).map_err(|_| Bail)?;
    let source = String::from_utf8(bytes).map_err(|_| Bail)?;
    read_note_units(&source, path)
}

fn read_parts(source: &str, path: &str, units_in_json: bool) -> R<(String, String, Vec<entry::Unit>)> {
    let title = title_of(path);
    let (data, text) = frontmatter::parse_front_matter(source)?;
    if text.contains("<!-- comments\n") {
        // A review exported with the page: its threads are read in script.
        return Err(Bail);
    }
    let lines: Vec<&str> = text.split('\n').collect();
    let mut blocks = blocks::parse_blocks(&lines)?;
    if let Some(first) = blocks.first() {
        if first.get("kind").and_then(V::as_str) == Some("heading")
            && first.get("level") == Some(&V::int(1))
            && rich::plain_text(first.get("html").and_then(V::as_str).unwrap_or("")).to_lowercase() == trim(title).to_lowercase()
        {
            blocks.remove(0);
        }
    }
    if blocks.is_empty() {
        blocks.push(blocks::paragraph(String::new()));
    }
    let page_title = if title.is_empty() { "Untitled page" } else { title };
    let page_id = new_id("pg");
    let properties = frontmatter::properties_of(data);
    let units = entry::page_units(page_title, &blocks);
    let mut scratch = Vec::with_capacity(64);
    let mut words = 0;
    for unit in &units {
        crate::each_word(&unit.text, &mut scratch, |_| words += 1);
    }
    let page = entry::page_entry(&page_id, page_title, &properties, &blocks, &units, words, path)?;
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
    Ok((json, page_id, units))
}

fn read_path(path: &str) -> R<Note> {
    let bytes = std::fs::read(path).map_err(|_| Bail)?;
    let source = String::from_utf8(bytes).map_err(|_| Bail)?;
    read_note(&source, path)
}

/// Many Markdown notes read at once: each note's JSON ("" where it must
/// be read in script), and their packed search indexes as `indexMany`
/// gives them (a note read in script has an empty one here).
#[napi(object)]
pub struct MarkdownBatch {
    pub notes: Vec<String>,
    pub words: Uint32Array,
    pub starts: Uint32Array,
    pub postings: Uint32Array,
    pub word_at: Uint32Array,
    pub posting_at: Uint32Array,
}

/// Reads the Markdown files at `paths` on every core (see the module's header).
#[napi]
pub fn read_markdown_files(paths: Vec<String>) -> MarkdownBatch {
    let read: Vec<Option<Note>> = paths.par_iter().map(|path| read_path(path).ok()).collect();
    let mut notes = Vec::with_capacity(read.len());
    let mut texts: Vec<Vec<String>> = Vec::with_capacity(read.len());
    for note in read {
        match note {
            Some(note) => {
                notes.push(note.json);
                texts.push(note.texts);
            }
            None => {
                notes.push(String::new());
                texts.push(Vec::new());
            }
        }
    }
    let batch = crate::index_many(texts);
    MarkdownBatch { notes, words: batch.words, starts: batch.starts, postings: batch.postings, word_at: batch.word_at, posting_at: batch.posting_at }
}

/// One Markdown text read as the note at `path` (for the tests): its JSON, or "" where it is read in script.
#[napi]
pub fn read_markdown_text(text: String, path: String) -> String {
    read_note(&text, &path).map(|note| note.json).unwrap_or_default()
}
