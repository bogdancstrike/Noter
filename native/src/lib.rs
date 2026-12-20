//! Noter's native search indexer, loaded by the Bun process (Node-API).
//!
//! It does the one step of indexing that is slow in JavaScript: cutting
//! text into words and numbering them. It keeps its own table of every
//! word it has seen (a word's number never changes while the process
//! lives) and builds a note's packed index exactly as
//! `src/shared/search.ts` `buildIndex` does:
//!
//! - a word is a run of `[\p{L}\p{N}_]` in the lower-cased text (the same
//!   pattern and the same full Unicode lower-casing as JavaScript's
//!   `toLowerCase`, final sigma included);
//! - `words` are the note's distinct word ids, ascending; the units word
//!   `words[i]` is in are `postings[starts[i]..starts[i + 1]]`, ascending.
//!
//! The differential tests (`src/bun/native.test.ts`) hold it to the
//! TypeScript version on the same texts.

// The file formats, each its own module (see the module's own comment).
mod importcommon;
mod importdocx;
mod importpdf;
mod importrtf;
mod importsheet;
mod js;
mod xlsx;
mod xml;
mod zip;

use napi::bindgen_prelude::{Buffer, Uint32Array};
use napi_derive::napi;
use regex::Regex;
use rustc_hash::FxHashMap as HashMap;
#[cfg(test)]
mod index_tests;
mod markdown;
mod note;
mod render;
mod site;
mod kb;
// The back end's RPC handlers (src/rpc): the Tauri app's, and the parity tests' through Node-API.
pub mod rpc;
#[cfg(test)]
mod kb_tests;
// The knowledge base's content relations: unlinked mentions and related pages (kbtext.rs).
mod kbtext;
#[cfg(test)]
mod kbtext_tests;

use rayon::prelude::*;
use std::sync::{Mutex, OnceLock};

struct Table {
    ids: HashMap<Box<str>, u32>,
    words: Vec<Box<str>>,
}

fn table() -> &'static Mutex<Table> {
    static TABLE: OnceLock<Mutex<Table>> = OnceLock::new();
    TABLE.get_or_init(|| Mutex::new(Table { ids: HashMap::default(), words: Vec::new() }))
}

fn word_pattern() -> &'static Regex {
    static WORD: OnceLock<Regex> = OnceLock::new();
    WORD.get_or_init(|| Regex::new(r"[\p{L}\p{N}_]+").expect("the word pattern compiles"))
}

impl Table {
    fn intern(&mut self, word: &str) -> u32 {
        if let Some(&id) = self.ids.get(word) {
            return id;
        }
        let id = self.words.len() as u32;
        let owned: Box<str> = word.into();
        self.words.push(owned.clone());
        self.ids.insert(owned, id);
        id
    }
}

#[napi(object)]
pub struct PackedIndex {
    pub words: Uint32Array,
    pub starts: Uint32Array,
    pub postings: Uint32Array,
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

/// The packed index of a note's units (their texts, in order).
#[napi]
pub fn index_texts(texts: Vec<String>) -> PackedIndex {
    let mut pairs: Vec<u64> = Vec::new();
    let mut scratch: Vec<u8> = Vec::with_capacity(64);
    {
        let mut table = table().lock().expect("the word table");
        for (unit, text) in texts.iter().enumerate() {
            each_word(text, &mut scratch, |word| {
                let id = table.intern(word);
                pairs.push(((id as u64) << 32) | unit as u64);
            });
        }
    }
    pack(pairs)
}

/// Packs (word, unit) pairs, in any order, into the index's three arrays.
fn pack(mut pairs: Vec<u64>) -> PackedIndex {
    let (words, starts, postings) = pack_vecs(&mut pairs);
    PackedIndex { words: words.into(), starts: starts.into(), postings: postings.into() }
}

fn pack_vecs(pairs: &mut Vec<u64>) -> (Vec<u32>, Vec<u32>, Vec<u32>) {
    pairs.sort_unstable();
    pairs.dedup();
    let mut words: Vec<u32> = Vec::new();
    let mut starts: Vec<u32> = Vec::new();
    let mut postings: Vec<u32> = Vec::with_capacity(pairs.len());
    let mut last_word = u64::MAX;
    for &pair in pairs.iter() {
        let word = pair >> 32;
        if word != last_word {
            last_word = word;
            words.push(word as u32);
            starts.push(postings.len() as u32);
        }
        postings.push((pair & 0xffff_ffff) as u32);
    }
    starts.push(postings.len() as u32);
    (words, starts, postings)
}


/// A word's id, or -1 when no index holds it (never adds it).
#[napi]
pub fn word_id(word: String) -> i64 {
    let table = table().lock().expect("the word table");
    table.ids.get(word.as_str()).map(|&id| id as i64).unwrap_or(-1)
}

/// How many words the table holds.
#[napi]
pub fn word_count() -> u32 {
    table().lock().expect("the word table").words.len() as u32
}

/// The ids from `from` on whose word contains `part` (a substring search).
#[napi]
pub fn words_containing(part: String, from: u32) -> Uint32Array {
    let table = table().lock().expect("the word table");
    let mut out: Vec<u32> = Vec::new();
    for (id, word) in table.words.iter().enumerate().skip(from as usize) {
        if word.contains(part.as_str()) {
            out.push(id as u32);
        }
    }
    out.into()
}

/// The words with ids `from`.. as one buffer, each followed by a NUL
/// (for the tests and debugging: what the table holds).
#[napi]
pub fn words_from(from: u32) -> Buffer {
    let table = table().lock().expect("the word table");
    let mut out: Vec<u8> = Vec::new();
    for word in table.words.iter().skip(from as usize) {
        out.extend_from_slice(word.as_bytes());
        out.push(0);
    }
    out.into()
}

/// How many bytes the texts hold: a probe for the cost of handing texts over (benchmarks).
#[napi]
pub fn probe_texts(texts: Vec<String>) -> u32 {
    texts.iter().map(|text| text.len() as u32).sum()
}

/// One note cut into words by a worker thread: its distinct words (in
/// first-seen order) and its (local word, unit) pairs.
struct LocalNote {
    words: Vec<String>,
    pairs: Vec<u64>,
}

fn cut_note(texts: &[String]) -> LocalNote {
    let mut local: HashMap<String, u32> = HashMap::default();
    let mut words: Vec<String> = Vec::new();
    let mut pairs: Vec<u64> = Vec::new();
    let mut scratch: Vec<u8> = Vec::with_capacity(64);
    for (unit, text) in texts.iter().enumerate() {
        each_word(text, &mut scratch, |word| {
            let id = match local.get(word) {
                Some(&id) => id,
                None => {
                    let id = words.len() as u32;
                    words.push(word.to_owned());
                    local.insert(word.to_owned(), id);
                    id
                }
            };
            pairs.push(((id as u64) << 32) | unit as u64);
        });
    }
    LocalNote { words, pairs }
}

/// Many notes' packed indexes in three shared arrays: note `n`'s words
/// are `words[word_at[n]..word_at[n + 1]]`, its starts
/// `starts[word_at[n] + n..word_at[n + 1] + n + 1]` (one more than its
/// words, relative to `posting_at[n]`), its postings
/// `postings[posting_at[n]..posting_at[n + 1]]`. One array of each kind
/// for the whole batch: making typed arrays one by one cost more than
/// the indexing.
#[napi(object)]
pub struct PackedBatch {
    pub words: Uint32Array,
    pub starts: Uint32Array,
    pub postings: Uint32Array,
    pub word_at: Uint32Array,
    pub posting_at: Uint32Array,
}

/// The packed indexes of many notes at once (each note: its unit texts),
/// cut into words on every core; only numbering the words new to the
/// table is done one note at a time, in note order, so the ids are the
/// ones `index_texts` on each note in turn would give.
#[napi]
pub fn index_many(notes: Vec<Vec<String>>) -> PackedBatch {
    let timing = std::env::var("NOTER_NATIVE_TIMING").is_ok();
    let t0 = std::time::Instant::now();
    let cut: Vec<LocalNote> = notes.par_iter().map(|texts| cut_note(texts)).collect();
    let globals: Vec<Vec<u32>> = {
        let mut table = table().lock().expect("the word table");
        // Words the table knows are looked up on every core; only new ones
        // are numbered one at a time, in note order (the same ids as before).
        let known: &Table = &table;
        let mut globals: Vec<Vec<u32>> = cut.par_iter().map(|note| note.words.iter().map(|word| known.ids.get(word.as_str()).copied().unwrap_or(u32::MAX)).collect()).collect();
        for (note, ids) in cut.iter().zip(globals.iter_mut()) {
            for (word, id) in note.words.iter().zip(ids.iter_mut()) {
                if *id == u32::MAX {
                    *id = table.intern(word);
                }
            }
        }
        globals
    };
    let t2 = t0.elapsed();
    let packed: Vec<(Vec<u32>, Vec<u32>, Vec<u32>)> = cut
        .into_par_iter()
        .zip(globals.into_par_iter())
        .map(|(note, global)| {
            let mut pairs: Vec<u64> = note.pairs.into_iter().map(|pair| ((global[(pair >> 32) as usize] as u64) << 32) | (pair & 0xffff_ffff)).collect();
            pack_vecs(&mut pairs)
        })
        .collect();
    let mut words = Vec::new();
    let mut starts = Vec::new();
    let mut postings = Vec::new();
    let mut word_at = vec![0u32];
    let mut posting_at = vec![0u32];
    for (w, s, p) in packed {
        words.extend_from_slice(&w);
        starts.extend_from_slice(&s);
        postings.extend_from_slice(&p);
        word_at.push(words.len() as u32);
        posting_at.push(postings.len() as u32);
    }
    if timing {
        eprintln!("index_many: cut+number {:?}, pack+join {:?}", t2, t0.elapsed() - t2);
    }
    PackedBatch { words: words.into(), starts: starts.into(), postings: postings.into(), word_at: word_at.into(), posting_at: posting_at.into() }
}

/// The word with id `id` (empty past the end).
#[napi]
pub fn word_at(id: u32) -> String {
    let table = table().lock().expect("the word table");
    table.words.get(id as usize).map(|word| word.to_string()).unwrap_or_default()
}

// The vault's folder walk (src/bun/vault.ts).
mod walk;
// Replace across notes: counting matches in note files (src/bun/replacerpc.ts).
mod replace;
// Find in notes over the library: the units in Rust memory, searched on every core (src/bun/nativesearch.ts).
mod searchstore;
