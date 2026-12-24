//! Noter's back end in Rust: the RPC handlers the view's requests go to
//! (`rpc`, linked into the app by desktop/), and what they are built on:
//! the library's search (`searchstore`) and knowledge base (`kb`,
//! `kbtext`), the readers of notes and Markdown (`note`, `markdown`), the
//! folder walk, Replace across notes, the renderer, and the file formats.
//!
//! Words are cut here (`each_word`) as `src/shared/search.ts` cuts them
//! in the view:
//!
//! - a word is a run of `[\p{L}\p{N}_]` in the lower-cased text (the same
//!   pattern and the same full Unicode lower-casing as JavaScript's
//!   `toLowerCase`, final sigma included).
//!
//! With the `node` feature the crate is also a Node-API module, the back
//! end of the window's unit tests (`rpc::node`, scripts/build-native.ts).

// The file formats, each its own module (see the module's own comment).
mod budget;
mod encode;
mod importcommon;
mod importdocx;
mod importpdf;
mod importrtf;
mod importsheet;
mod importtable;
mod importxlsx;
mod js;
mod xml;
mod zip;

use regex::Regex;
#[cfg(test)]
mod index_tests;
mod markdown;
mod note;
mod render;
mod kb;
// The back end's RPC handlers (src/rpc): the app's, and the window's tests' through Node-API (`node` feature).
pub mod rpc;
#[cfg(test)]
mod kb_tests;
// The knowledge base's content relations: unlinked mentions and related pages (kbtext.rs).
mod kbtext;
#[cfg(test)]
mod kbtext_tests;

use std::sync::OnceLock;

fn word_pattern() -> &'static Regex {
    static WORD: OnceLock<Regex> = OnceLock::new();
    WORD.get_or_init(|| Regex::new(r"[\p{L}\p{N}_]+").expect("the word pattern compiles"))
}

/// Whether an ASCII byte is part of a word (`[\p{L}\p{N}_]` within ASCII).
fn ascii_word_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

/// Calls `found` with each word of `text`, lower-cased, as `toLowerCase`
/// then `[\p{L}\p{N}_]+` would cut it. ASCII text (most) is cut without
/// a copy of the text; any other goes through Unicode lower-casing and
/// the pattern.
fn each_word(text: &str, scratch: &mut Vec<u8>, mut found: impl FnMut(&str)) {
    if text.is_ascii() {
        let bytes = text.as_bytes();
        let mut i = 0;
        while i < bytes.len() {
            if !ascii_word_byte(bytes[i]) {
                i += 1;
                continue;
            }
            let start = i;
            while i < bytes.len() && ascii_word_byte(bytes[i]) {
                i += 1;
            }
            scratch.clear();
            scratch.extend(bytes[start..i].iter().map(|b| b.to_ascii_lowercase()));
            // ASCII in, ASCII out: always valid UTF-8.
            found(std::str::from_utf8(scratch).expect("ascii"));
        }
        return;
    }
    let lower = text.to_lowercase();
    for word in word_pattern().find_iter(&lower) {
        found(word.as_str());
    }
}

// The vault's folder walk.
mod walk;
// What one request may cost.
mod limits;
// A person's query or pattern over the text of notes.
mod pattern;
// Replace across notes: counting matches in note files.
mod replace;
// Find in notes over the library: the units in Rust memory, searched on every core.
mod searchstore;
