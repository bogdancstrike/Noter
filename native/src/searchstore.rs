//! Find in notes over the library, in Rust (`src/bun/nativesearch.ts`).
//!
//! The library's search units (every piece of text of every note on
//! disk: `shared/search.ts` `SearchUnit`) live here instead of in the
//! Bun process's heap, one compact record per note: the units' texts in
//! one string, the page and block ids in another, and per unit a few
//! numbers (where its text ends, its page, its block, its kind, the kinds
//! interned once for the store). A query is run over them on every core
//! and gives exactly what `shared/search.ts` `query` gives over each
//! note's index, note after note (`bun/library.ts` `searchLibrary`):
//!
//! - the matcher is `compilePattern`'s (`replace.rs` `Matcher`: the
//!   literal text, whole words, case; a regular expression only where
//!   the `regex` crate reads it as JavaScript would, else `search`
//!   answers None and the script searches);
//! - a unit counts only if it is one `query`'s candidate step keeps: it
//!   holds, for every distinct word of the query (`each_word`), a word
//!   equal to it (whole words) or containing it. No inverted index is
//!   kept for that (it cost more memory than the texts): the step is
//!   checked on the units the matcher matched, which are the only ones
//!   that could count;
//! - at most 1000 matches a unit, every match counted, hits kept in note
//!   and unit order up to the limit; for each kept hit the first match
//!   in UTF-16 offsets and the piece of text the snippet is cut from
//!   (`snippetOf` runs in script on it).
//!
//! The units of a note are written to and read from the on-disk index
//! (`save_shard`, `load_shard`) by this module too, so a restart reads
//! them straight into this memory.

use crate::replace::Matcher;
use napi::bindgen_prelude::{Uint32Array, Uint8Array};
use napi_derive::napi;
use rayon::prelude::*;
use rustc_hash::FxHashMap as HashMap;
use std::io::Write;

/// A unit without a block (a page title, a card comment).
const NO_BLOCK: u32 = u32::MAX;
/// Matches counted in one unit at most (`search.ts` `makeMatcher`).
const MAX_RANGES: usize = 1000;
/// Characters of context before a match (`snippetOf`'s `room`); twice as many after it.
const ROOM: u32 = 48;
/// The first bytes of a shard's units file, then its format.
const MAGIC: &[u8; 8] = b"NOTERSU1";

#[derive(Clone, Copy)]
struct Unit {
    /// Where the unit's text ends in the note's `text` (it starts where the previous one ends).
    end: u32,
    /// The block id's range in the note's `ids` (`NO_BLOCK`: none).
    block: u32,
    block_end: u32,
    /// The page, an index into the note's `pages`.
    page: u32,
    /// The kind, an index into the store's `kinds`.
    kind: u32,
    ascii: bool,
}

pub(crate) struct Note {
    text: Box<str>,
    ids: Box<str>,
    /// Each page id's range in `ids`.
    pages: Box<[(u32, u32)]>,
    units: Box<[Unit]>,
}

impl Note {
    fn unit_text(&self, i: usize) -> &str {
        let start = if i == 0 { 0 } else { self.units[i - 1].end as usize };
        &self.text[start..self.units[i].end as usize]
    }

    fn page_id(&self, page: u32) -> &str {
        let (start, end) = self.pages[page as usize];
        &self.ids[start as usize..end as usize]
    }

    fn block_id(&self, unit: &Unit) -> Option<&str> {
        (unit.block != NO_BLOCK).then(|| &self.ids[unit.block as usize..unit.block_end as usize])
    }

    fn bytes(&self) -> usize {
        self.text.len() + self.ids.len() + self.pages.len() * 8 + self.units.len() * std::mem::size_of::<Unit>()
    }
}

/// A note being built from its units.
struct NoteBuilder {
    text: String,
    ids: String,
    pages: Vec<(u32, u32)>,
    page_of: HashMap<String, u32>,
    units: Vec<Unit>,
}

impl NoteBuilder {
    fn new() -> Self {
        NoteBuilder { text: String::new(), ids: String::new(), pages: Vec::new(), page_of: HashMap::default(), units: Vec::new() }
    }

    fn push(&mut self, page_id: &str, block_id: Option<&str>, kind: u32, text: &str) {
        let page = match self.page_of.get(page_id) {
            Some(&page) => page,
            None => {
                let start = self.ids.len() as u32;
                self.ids.push_str(page_id);
                let page = self.pages.len() as u32;
                self.pages.push((start, self.ids.len() as u32));
                self.page_of.insert(page_id.to_owned(), page);
                page
            }
        };
        let (block, block_end) = match block_id {
            Some(id) => {
                let start = self.ids.len() as u32;
                self.ids.push_str(id);
                (start, self.ids.len() as u32)
            }
            None => (NO_BLOCK, NO_BLOCK),
        };
        self.text.push_str(text);
        self.units.push(Unit { end: self.text.len() as u32, block, block_end, page, kind, ascii: text.is_ascii() });
    }

    fn finish(self) -> Note {
        Note { text: self.text.into_boxed_str(), ids: self.ids.into_boxed_str(), pages: self.pages.into_boxed_slice(), units: self.units.into_boxed_slice() }
    }
}

/// Takes the next `count` UTF-16 code units of `text` from byte `at` (moved past them), or None past the end.
fn take_utf16<'a>(text: &'a str, at: &mut usize, count: u32) -> Option<&'a str> {
    let start = *at;
    let mut left = count as usize;
    let mut chars = text[start..].chars();
    let mut end = start;
    while left > 0 {
        let ch = chars.next()?;
        let width = ch.len_utf16();
        if width > left {
            return None;
        }
        left -= width;
        end += ch.len_utf8();
    }
    *at = end;
    Some(&text[start..end])
}

/// Whether `text` has a character the `regex` crate's Unicode tables do not know (they can be
/// a version older than JavaScript's: Unicode 16 against 17). Its classes and case folding
/// would not see such a character as JavaScript does, so a note holding one is searched in
/// script, and so is a query with one.
pub fn has_unassigned(text: &str) -> bool {
    static UNASSIGNED: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    !text.is_ascii() && UNASSIGNED.get_or_init(|| regex::Regex::new(r"\p{Cn}").expect("the class compiles")).is_match(text)
}

fn utf16_len(text: &str) -> u32 {
    text.chars().map(|ch| ch.len_utf16() as u32).sum()
}

/// What one note gave a query.
struct NoteFound {
    matches: u64,
    /// (unit, its matches, the first match's byte range)
    hits: Vec<(u32, u32, u32, u32)>,
}

/// The words of a query and how a unit must hold them (`search.ts` `candidates`).
struct Words {
    words: Vec<String>,
    whole: bool,
    /// One plain ASCII word: an ASCII unit the matcher matched surely holds it.
    simple: bool,
}

impl Words {
    fn of(query: &str, regex: bool, whole: bool) -> Words {
        let mut words: Vec<String> = Vec::new();
        if !regex {
            let mut scratch = Vec::new();
            crate::each_word(query, &mut scratch, |word| {
                if !words.iter().any(|known| known == word) {
                    words.push(word.to_owned());
                }
            });
        }
        let simple = !regex && !query.is_empty() && query.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_');
        Words { words, whole, simple }
    }

    /// Whether a unit's text holds every word (always, with none).
    fn held_by(&self, text: &str, ascii: bool, scratch: &mut Vec<u8>) -> bool {
        if self.words.is_empty() || (self.simple && ascii) {
            return true;
        }
        let mut held = vec![false; self.words.len()];
        let mut left = self.words.len();
        crate::each_word(text, scratch, |word| {
            if left == 0 {
                return;
            }
            for (k, wanted) in self.words.iter().enumerate() {
                if !held[k] && (if self.whole { word == wanted } else { word.contains(wanted.as_str()) }) {
                    held[k] = true;
                    left -= 1;
                }
            }
        });
        left == 0
    }
}

/// A query of plain ASCII text (not a pattern) as the matcher finds it in an ASCII unit,
/// without the regex: with or without case, ASCII letters are the only ones that can match
/// (the case foldings that reach ASCII, `ſ` and the Kelvin sign, are not ASCII), and a word
/// character next to an ASCII one is `[A-Za-z0-9_]`. Many times faster where most units match.
struct Plain {
    finder: memchr::memmem::Finder<'static>,
    len: usize,
    fold: bool,
    whole: bool,
}

fn ascii_word(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

impl Plain {
    fn of(query: &str, case_sensitive: bool, whole_word: bool, regex: bool) -> Option<Plain> {
        if regex || query.is_empty() || !query.is_ascii() {
            return None;
        }
        let needle = if case_sensitive { query.as_bytes().to_vec() } else { query.to_ascii_lowercase().into_bytes() };
        Some(Plain { finder: memchr::memmem::Finder::new(&needle).into_owned(), len: needle.len(), fold: !case_sensitive, whole: whole_word })
    }

    /// `Matcher::find_each` on an ASCII `text` (`lower`: scratch space).
    fn find_each(&self, text: &str, lower: &mut Vec<u8>, limit: usize, mut found: impl FnMut(usize, usize)) -> usize {
        let hay: &[u8] = if self.fold {
            lower.clear();
            lower.extend(text.bytes().map(|byte| byte.to_ascii_lowercase()));
            lower
        } else {
            text.as_bytes()
        };
        let mut count = 0;
        let mut at = 0;
        while count < limit {
            let Some(offset) = self.finder.find(&hay[at..]) else { break };
            let start = at + offset;
            let end = start + self.len;
            if self.whole && ((start > 0 && ascii_word(hay[start - 1])) || (end < hay.len() && ascii_word(hay[end]))) {
                // Not a whole word here: the next try starts one character later.
                at = start + 1;
                continue;
            }
            found(start, end);
            count += 1;
            at = end;
        }
        count
    }
}

fn search_note(note: &Note, matcher: &Matcher, plain: Option<&Plain>, words: &Words, pages: Option<&[bool]>, keep: usize) -> NoteFound {
    let mut found = NoteFound { matches: 0, hits: Vec::new() };
    let mut scratch = Vec::with_capacity(64);
    let mut lower = Vec::new();
    for (i, unit) in note.units.iter().enumerate() {
        if let Some(allowed) = pages {
            if !allowed.get(unit.page as usize).copied().unwrap_or(false) {
                continue;
            }
        }
        let text = note.unit_text(i);
        let mut first: Option<(usize, usize)> = None;
        let take = |start, end| {
            first.get_or_insert((start, end));
        };
        let count = match plain {
            Some(plain) if unit.ascii => plain.find_each(text, &mut lower, MAX_RANGES, take),
            _ => matcher.find_each(text, MAX_RANGES, take),
        };
        let Some((start, end)) = first else { continue };
        if !words.held_by(text, unit.ascii, &mut scratch) {
            continue;
        }
        found.matches += count as u64;
        if found.hits.len() < keep {
            found.hits.push((i as u32, count as u32, start as u32, end as u32));
        }
    }
    found
}

/// What a search found: `hits` holds 7 numbers a hit (the note's place in
/// the slots searched, the unit, its matches, then in UTF-16 units: where
/// `windows[i]` starts in the unit's text, the text's length, the first
/// match's start and end); the other lists one entry a hit.
#[napi(object)]
pub struct SearchFound {
    pub match_count: f64,
    pub hits: Uint32Array,
    pub windows: Vec<String>,
    pub page_ids: Vec<String>,
    /// "" with `has_block` 0: no block.
    pub block_ids: Vec<String>,
    pub has_block: Uint8Array,
    pub kinds: Vec<String>,
}

/// The piece of `text` a snippet around [start16, end16) is cut from: whole
/// characters from `start16 - ROOM` up to one past `end16 + 2 ROOM`; and where it starts.
fn window(text: &str, start16: u32, end16: u32) -> (String, u32) {
    let from = start16.saturating_sub(ROOM);
    let to = end16.saturating_add(ROOM * 2 + 1);
    let mut at16 = 0u32;
    let mut first: Option<(usize, u32)> = None;
    let mut last = text.len();
    for (at, ch) in text.char_indices() {
        let next16 = at16 + ch.len_utf16() as u32;
        if first.is_none() && next16 > from {
            first = Some((at, at16));
        }
        if at16 >= to {
            last = at;
            break;
        }
        at16 = next16;
    }
    let (start, base) = first.unwrap_or((text.len(), at16));
    (text[start..last.max(start)].to_owned(), base)
}

/// No note (`read_markdown`).
const NO_SLOT: u32 = u32::MAX;

/* ------------------------------------------------------------------ *
 * Pages holding words (`shared/workspacequery.ts` `textSearch`: the graph's Find)
 * ------------------------------------------------------------------ */

/// `fold` of workspacequery.ts: NFD, marks (`\p{M}`) removed, then lower case (as `toLowerCase`).
pub fn fold(text: &str, out: &mut String) {
    use unicode_normalization::UnicodeNormalization;
    static MARKS: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    out.clear();
    if text.is_ascii() {
        out.extend(text.chars().map(|ch| ch.to_ascii_lowercase()));
        return;
    }
    let decomposed: String = text.nfd().collect();
    let marks = MARKS.get_or_init(|| regex::Regex::new(r"\p{M}+").expect("the marks compile"));
    out.push_str(&marks.replace_all(&decomposed, "").to_lowercase());
}

/// One page a text search found in a note: its page, how many units hold every word, the
/// first such unit, and the first word's place in it (UTF-16; `textSearch`'s snippet span).
struct PageFound {
    page: u32,
    count: u32,
    unit: u32,
    span: (u32, u32),
}

fn text_search_note(note: &Note, words: &[String], pages: Option<&[bool]>) -> Vec<PageFound> {
    let mut found: Vec<PageFound> = Vec::new();
    let mut folded = String::new();
    for (i, unit) in note.units.iter().enumerate() {
        if let Some(allowed) = pages {
            if !allowed.get(unit.page as usize).copied().unwrap_or(false) {
                continue;
            }
        }
        let text = note.unit_text(i);
        fold(text, &mut folded);
        if !words.iter().all(|word| folded.contains(word.as_str())) {
            continue;
        }
        if let Some(known) = found.iter_mut().find(|page| page.page == unit.page) {
            known.count += 1;
            continue;
        }
        // Folding can change lengths (ﬁ → fi), rarely: the snippet then falls back to the start.
        let span = match folded.find(words[0].as_str()) {
            Some(at) if utf16_len(&folded) == utf16_len(text) => {
                let start = utf16_len(&folded[..at]);
                (start, start + utf16_len(&words[0]))
            }
            _ => (0, 0),
        };
        found.push(PageFound { page: unit.page, count: 1, unit: i as u32, span });
    }
    found
}

/// What `text_search` found: 6 numbers a page (the note's place in the slots searched, the
/// units holding every word, then in UTF-16 units: where `windows[i]` starts in the first such
/// unit's text, the text's length, the span); the other lists one entry a page.
#[napi(object)]
pub struct TextFound {
    pub pages: Uint32Array,
    pub page_ids: Vec<String>,
    pub block_ids: Vec<String>,
    pub has_block: Uint8Array,
    pub windows: Vec<String>,
}

#[napi(object)]
pub struct MarkdownUnits {
    pub notes: Vec<String>,
    pub slots: Uint32Array,
}

#[napi]
pub struct SearchStore {
    notes: Vec<Option<Note>>,
    kinds: Vec<String>,
    kind_of: HashMap<String, u32>,
    live: u32,
    /// The knowledge base's content relations over these notes (kbtext.rs).
    content: crate::kbtext::StoreContent,
}

/// What the knowledge base's content relations (kbtext.rs) read of the store.
impl Note {
    /// Calls `found` with each unit's page (index), kind (store kind id) and text, in order.
    pub(crate) fn each_unit(&self, mut found: impl FnMut(u32, u32, &str)) {
        for (i, unit) in self.units.iter().enumerate() {
            found(unit.page, unit.kind, self.unit_text(i));
        }
    }

    /// How many pages the note's units name.
    pub(crate) fn page_count(&self) -> usize {
        self.pages.len()
    }

    /// The index of the page with id `id`.
    pub(crate) fn page_index(&self, id: &str) -> Option<u32> {
        (0..self.pages.len() as u32).find(|&page| self.page_id(page) == id)
    }
}

impl SearchStore {
    /// The notes, the kind ids, and the content relations' own state (kbtext.rs).
    pub(crate) fn content_parts(&mut self) -> (&[Option<Note>], &HashMap<String, u32>, &mut crate::kbtext::StoreContent) {
        (&self.notes, &self.kind_of, &mut self.content)
    }

    pub(crate) fn content(&self) -> &crate::kbtext::StoreContent {
        &self.content
    }
}

impl SearchStore {
    fn kind(&mut self, name: &str) -> u32 {
        if let Some(&kind) = self.kind_of.get(name) {
            return kind;
        }
        let kind = self.kinds.len() as u32;
        self.kinds.push(name.to_owned());
        self.kind_of.insert(name.to_owned(), kind);
        kind
    }

    fn add(&mut self, note: Note) -> u32 {
        self.notes.push(Some(note));
        self.live += 1;
        (self.notes.len() - 1) as u32
    }

    fn note(&self, slot: u32) -> Option<&Note> {
        self.notes.get(slot as usize).and_then(Option::as_ref)
    }

    /// The units of a note given as `put` takes them, or None when they do not add up.
    fn parse(&mut self, strings: &str, lens: &[u32]) -> Option<Note> {
        if lens.len() % 4 != 0 {
            return None;
        }
        let mut builder = NoteBuilder::new();
        let mut at = 0;
        for unit in lens.chunks_exact(4) {
            let page = take_utf16(strings, &mut at, unit[0])?;
            let block = if unit[1] == NO_BLOCK { None } else { Some(take_utf16(strings, &mut at, unit[1])?) };
            let kind_name = take_utf16(strings, &mut at, unit[2])?;
            let text = take_utf16(strings, &mut at, unit[3])?;
            let kind = self.kind(kind_name);
            builder.push(page, block, kind, text);
        }
        if at != strings.len() || builder.text.len() > u32::MAX as usize / 2 || builder.ids.len() > u32::MAX as usize / 2 || has_unassigned(&builder.text) {
            return None;
        }
        Some(builder.finish())
    }

    /// `text_search` before its answer is made: (the note's place, the page) in order.
    fn find_pages(&self, words: &[String], slots: &[u32], scopes: Option<&[Option<Vec<String>>]>) -> Option<Vec<(u32, PageFound)>> {
        if words.is_empty() || words.iter().any(|word| has_unassigned(word)) {
            return None;
        }
        let found: Vec<Vec<PageFound>> = slots
            .par_iter()
            .enumerate()
            .map(|(place, &slot)| {
                let Some(note) = self.note(slot) else { return Vec::new() };
                let allowed = allowed_pages(note, scopes, place);
                text_search_note(note, words, allowed.as_deref())
            })
            .collect();
        Some(found.into_iter().enumerate().flat_map(|(place, pages)| pages.into_iter().map(move |page| (place as u32, page))).collect())
    }

    pub fn put_units(&mut self, units: &[(&str, Option<&str>, &str, &str)]) -> u32 {
        let mut builder = NoteBuilder::new();
        for &(page, block, kind, text) in units {
            let kind = self.kind(kind);
            builder.push(page, block, kind, text);
        }
        self.add(builder.finish())
    }

    /// `search` on byte offsets (the tests): for each hit, the slot's place, unit, matches and first match.
    pub fn find(&self, query: &str, case_sensitive: bool, whole_word: bool, regex: bool, slots: &[u32], scopes: Option<&[Option<Vec<String>>]>, keep: usize) -> Option<(u64, Vec<(u32, u32, u32, u32, u32)>)> {
        if has_unassigned(query) {
            return None;
        }
        let matcher = Matcher::new(query, case_sensitive, whole_word, regex)?;
        Some(self.find_with(&matcher, query, whole_word, regex, slots, scopes, keep))
    }

    /// `find` with a matcher made by the caller (the Rust back end's, `Matcher::with_js`, which
    /// also runs the patterns only an ECMAScript engine reads right).
    #[allow(clippy::too_many_arguments)]
    pub fn find_with(&self, matcher: &Matcher, query: &str, whole_word: bool, regex: bool, slots: &[u32], scopes: Option<&[Option<Vec<String>>]>, keep: usize) -> (u64, Vec<(u32, u32, u32, u32, u32)>) {
        let case_sensitive = matcher.case_sensitive();
        let words = Words::of(query, regex, whole_word);
        let plain = Plain::of(query, case_sensitive, whole_word, regex);
        let found: Vec<NoteFound> = slots
            .par_iter()
            .enumerate()
            // A matcher of its own for each piece of the work (its own regex cache).
            .map_init(|| matcher.clone(), |matcher, (place, &slot)| {
                let Some(note) = self.note(slot) else { return NoteFound { matches: 0, hits: Vec::new() } };
                let allowed = allowed_pages(note, scopes, place);
                search_note(note, matcher, plain.as_ref(), &words, allowed.as_deref(), keep)
            })
            .collect();
        let mut matches = 0u64;
        let mut hits = Vec::new();
        for (place, note) in found.into_iter().enumerate() {
            matches += note.matches;
            for (unit, count, start, end) in note.hits {
                if hits.len() >= keep {
                    break;
                }
                hits.push((place as u32, unit, count, start, end));
            }
        }
        (matches, hits)
    }

    /// A hit of `find` as the RPC answer reads it: the unit's page id, block id, kind, text, and
    /// the first match in UTF-16 units with the piece of text a snippet is cut from (`window`):
    /// `(page, block, kind, piece, base, length, start16, end16)`.
    pub fn hit_parts(&self, slot: u32, unit_at: u32, start: u32, end: u32) -> Option<(&str, Option<&str>, &str, String, u32, u32, u32, u32)> {
        let note = self.note(slot)?;
        let unit = note.units.get(unit_at as usize)?;
        let text = note.unit_text(unit_at as usize);
        let start16 = utf16_len(&text[..start as usize]);
        let end16 = start16 + utf16_len(&text[start as usize..end as usize]);
        let (piece, base) = window(text, start16, end16);
        Some((note.page_id(unit.page), note.block_id(unit), &self.kinds[unit.kind as usize], piece, base, utf16_len(text), start16, end16))
    }

    /// `text_search` for the Rust back end: per page found, (the note's place, page id, units
    /// holding every word, block id, the piece of text, base, length, span start, span end).
    #[allow(clippy::type_complexity)]
    pub fn text_pages(&self, words: &[String], slots: &[u32], scopes: Option<&[Option<Vec<String>>]>) -> Option<Vec<(u32, String, u32, Option<String>, String, u32, u32, u32, u32)>> {
        let found = self.find_pages(words, slots, scopes)?;
        Some(
            found
                .into_iter()
                .map(|(place, page)| {
                    let note = self.note(slots[place as usize]).expect("a note that was searched");
                    let unit = &note.units[page.unit as usize];
                    let text = note.unit_text(page.unit as usize);
                    let (piece, base) = window(text, page.span.0, page.span.1);
                    (place, note.page_id(page.page).to_owned(), page.count, note.block_id(unit).map(str::to_owned), piece, base, utf16_len(text), page.span.0, page.span.1)
                })
                .collect(),
        )
    }

    /// A note's units: (page id, block id, kind, text), in order (empty for a slot let go).
    pub fn units_of(&self, slot: u32) -> Vec<(&str, Option<&str>, &str, &str)> {
        let Some(note) = self.note(slot) else { return Vec::new() };
        note.units.iter().enumerate().map(|(i, unit)| (note.page_id(unit.page), note.block_id(unit), self.kinds[unit.kind as usize].as_str(), note.unit_text(i))).collect()
    }

    /// Whether a slot holds a note.
    pub fn holds(&self, slot: u32) -> bool {
        self.note(slot).is_some()
    }

    /// Keeps a note read with `crate::note::index` (units as it gives them); its slot.
    pub fn put_owned(&mut self, units: &[(String, Option<String>, String, String)]) -> u32 {
        let mut builder = NoteBuilder::new();
        for (page, block, kind, text) in units {
            let kind = self.kind(kind);
            builder.push(page, block.as_deref(), kind, text);
        }
        self.add(builder.finish())
    }

    /// `save_shard` without Node-API types.
    pub fn save_units(&self, path: &str, token: u32, slots: &[u32]) -> bool {
        let bytes = self.encode(token, slots);
        let temp = format!("{path}.tmp");
        let written = std::fs::File::create(&temp).and_then(|mut file| file.write_all(&bytes));
        written.is_ok() && std::fs::rename(&temp, path).is_ok()
    }

    /// `load_shard` without Node-API types.
    pub fn load_units(&mut self, path: &str, token: u32) -> Option<Vec<u32>> {
        let bytes = std::fs::read(path).ok()?;
        let notes = self.decode(&bytes, token)?;
        Some(notes.into_iter().map(|note| self.add(note)).collect())
    }

    /// Lets a note go (the same as `remove`).
    pub fn forget(&mut self, slot: u32) {
        if let Some(entry) = self.notes.get_mut(slot as usize) {
            if entry.take().is_some() {
                self.live -= 1;
            }
        }
        self.content.forget(slot);
    }

    /// (notes, bytes) held.
    pub fn held(&self) -> (u32, usize) {
        (self.live, self.notes.iter().flatten().map(Note::bytes).sum())
    }
}

#[napi]
impl SearchStore {
    #[napi(constructor)]
    pub fn new() -> Self {
        SearchStore { notes: Vec::new(), kinds: Vec::new(), kind_of: HashMap::default(), live: 0, content: Default::default() }
    }

    /// Keeps a note's units; its slot (slots are never reused: a stale one reads as no units).
    /// `strings` holds each unit's page id, block id, kind and text one after the other; `lens`
    /// their lengths in UTF-16 units, four a unit (`NO_BLOCK` for no block id). -1 when they do not add up.
    #[napi]
    pub fn put(&mut self, strings: String, lens: Uint32Array) -> i64 {
        match self.parse(&strings, &lens) {
            Some(note) => self.add(note) as i64,
            None => -1,
        }
    }

    /// Reads Markdown notes on every core as `readMarkdownFiles` does (native/src/markdown/),
    /// their units kept here: each note's JSON with no units ("" where the script must read the
    /// file) and its slot (`NO_SLOT` for those).
    #[napi]
    pub fn read_markdown(&mut self, paths: Vec<String>) -> MarkdownUnits {
        let read: Vec<Option<(String, String, Vec<crate::markdown::entry::Unit>)>> = paths.par_iter().map(|path| crate::markdown::read_path_units(path).ok()).collect();
        let mut notes = Vec::with_capacity(read.len());
        let mut slots = Vec::with_capacity(read.len());
        for note in read {
            match note {
                Some((json, page_id, units)) if !units.iter().any(|unit| has_unassigned(&unit.text)) => {
                    let mut builder = NoteBuilder::new();
                    for unit in &units {
                        let kind = self.kind(&unit.kind);
                        builder.push(&page_id, unit.block_id.as_deref(), kind, &unit.text);
                    }
                    notes.push(json);
                    slots.push(self.add(builder.finish()));
                }
                _ => {
                    notes.push(String::new());
                    slots.push(NO_SLOT);
                }
            }
        }
        MarkdownUnits { notes, slots: slots.into() }
    }

    /// Reads Noter notes (`.noter.html`) on every core and indexes them in Rust
    /// (native/src/note/index.rs), their units kept here: each note's JSON with no units
    /// ("" where the script must read the file) and its slot (`NO_SLOT` for those).
    #[napi]
    pub fn read_notes(&mut self, paths: Vec<String>) -> MarkdownUnits {
        let read: Vec<Option<(String, NoteBuilder, Vec<String>)>> = paths
            .par_iter()
            .map(|path| {
                let bytes = std::fs::read(path).ok()?;
                let source = std::str::from_utf8(&bytes).ok()?;
                let mut builder = NoteBuilder::new();
                let mut kinds: Vec<String> = Vec::new();
                let json = crate::note::index::index_source(source, path, false, |page, block, kind, text| {
                    let local = match kinds.iter().position(|known| known == kind) {
                        Some(at) => at,
                        None => {
                            kinds.push(kind.to_owned());
                            kinds.len() - 1
                        }
                    };
                    builder.push(page, block, local as u32, text);
                })
                .ok()?;
                (builder.text.len() <= u32::MAX as usize / 2 && builder.ids.len() <= u32::MAX as usize / 2).then_some((json, builder, kinds))
            })
            .collect();
        let mut notes = Vec::with_capacity(read.len());
        let mut slots = Vec::with_capacity(read.len());
        for note in read {
            match note {
                Some((json, mut builder, kinds)) => {
                    let global: Vec<u32> = kinds.iter().map(|kind| self.kind(kind)).collect();
                    for unit in builder.units.iter_mut() {
                        unit.kind = global[unit.kind as usize];
                    }
                    notes.push(json);
                    slots.push(self.add(builder.finish()));
                }
                None => {
                    notes.push(String::new());
                    slots.push(NO_SLOT);
                }
            }
        }
        MarkdownUnits { notes, slots: slots.into() }
    }

    /// Lets a note's units go.
    #[napi]
    pub fn remove(&mut self, slot: u32) {
        if let Some(entry) = self.notes.get_mut(slot as usize) {
            if entry.take().is_some() {
                self.live -= 1;
            }
        }
        self.content.forget(slot);
    }

    /// Lets every note go.
    #[napi]
    pub fn clear(&mut self) {
        self.notes.iter_mut().for_each(|entry| *entry = None);
        self.live = 0;
        self.content.forget_all();
    }

    /// How many notes it holds, and their bytes (tests, benchmarks).
    #[napi]
    pub fn stats(&self) -> Vec<f64> {
        let bytes: usize = self.notes.iter().flatten().map(Note::bytes).sum();
        vec![self.live as f64, bytes as f64]
    }

    /// A note's units as JSON (`[{pageId, blockId, kind, text}]`); "[]" for a slot let go.
    #[napi]
    pub fn units_json(&self, slot: u32) -> String {
        let Some(note) = self.note(slot) else { return "[]".to_owned() };
        let mut out = String::with_capacity(note.text.len() + note.units.len() * 48);
        out.push('[');
        for (i, unit) in note.units.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str("{\"pageId\":");
            push_json(&mut out, note.page_id(unit.page));
            out.push_str(",\"blockId\":");
            match note.block_id(unit) {
                Some(id) => push_json(&mut out, id),
                None => out.push_str("null"),
            }
            out.push_str(",\"kind\":");
            push_json(&mut out, &self.kinds[unit.kind as usize]);
            out.push_str(",\"text\":");
            push_json(&mut out, note.unit_text(i));
            out.push('}');
        }
        out.push(']');
        out
    }

    /// Runs a query over the notes in `slots`, in that order (see the module's comment). `scope_at`
    /// (one more than the slots) and `scope_pages`, when given, limit note `i` to the pages
    /// `scope_pages[scope_at[i]..scope_at[i + 1]]`. At most `keep` hits are kept. None when the
    /// query is one only the script reads right (the caller searches in script).
    #[napi]
    pub fn search(&self, query: String, case_sensitive: bool, whole_word: bool, regex: bool, slots: Uint32Array, keep: u32, scope_at: Option<Uint32Array>, scope_pages: Option<Vec<String>>) -> Option<SearchFound> {
        let scopes = scopes_of(&slots, scope_at, scope_pages);
        let (matches, hits) = self.find(&query, case_sensitive, whole_word, regex, &slots, scopes.as_deref(), keep as usize)?;
        let mut numbers = Vec::with_capacity(hits.len() * 7);
        let mut windows = Vec::with_capacity(hits.len());
        let mut page_ids = Vec::with_capacity(hits.len());
        let mut block_ids = Vec::with_capacity(hits.len());
        let mut has_block = Vec::with_capacity(hits.len());
        let mut kinds = Vec::with_capacity(hits.len());
        for (place, unit_at, count, start, end) in hits {
            let note = self.note(slots[place as usize]).expect("a note that was searched");
            let unit = &note.units[unit_at as usize];
            let text = note.unit_text(unit_at as usize);
            let start16 = utf16_len(&text[..start as usize]);
            let end16 = start16 + utf16_len(&text[start as usize..end as usize]);
            let (piece, base) = window(text, start16, end16);
            numbers.extend_from_slice(&[place, unit_at, count, base, utf16_len(text), start16, end16]);
            windows.push(piece);
            page_ids.push(note.page_id(unit.page).to_owned());
            let block = note.block_id(unit);
            has_block.push(block.is_some() as u8);
            block_ids.push(block.unwrap_or("").to_owned());
            kinds.push(self.kinds[unit.kind as usize].clone());
        }
        Some(SearchFound { match_count: matches as f64, hits: numbers.into(), windows, page_ids, block_ids, has_block: has_block.into(), kinds })
    }

    /// The pages of the notes in `slots`, in order, with a unit holding every one of `words`
    /// (folded and split by the caller, as `textSearch` does), each in the order of its first
    /// such unit; scopes as `search` takes them. None for words with a character the tables
    /// do not know (the script answers).
    #[napi]
    pub fn text_search(&self, words: Vec<String>, slots: Uint32Array, scope_at: Option<Uint32Array>, scope_pages: Option<Vec<String>>) -> Option<TextFound> {
        let scopes = scopes_of(&slots, scope_at, scope_pages);
        let found = self.find_pages(&words, &slots, scopes.as_deref())?;
        let mut numbers = Vec::with_capacity(found.len() * 6);
        let mut has_block = Vec::with_capacity(found.len());
        let mut page_ids = Vec::with_capacity(found.len());
        let mut block_ids = Vec::with_capacity(found.len());
        let mut windows = Vec::with_capacity(found.len());
        for (place, page) in found {
            let note = self.note(slots[place as usize]).expect("a note that was searched");
            let unit = &note.units[page.unit as usize];
            let text = note.unit_text(page.unit as usize);
            let (piece, base) = window(text, page.span.0, page.span.1);
            numbers.extend_from_slice(&[place, page.count, base, utf16_len(text), page.span.0, page.span.1]);
            page_ids.push(note.page_id(page.page).to_owned());
            let block = note.block_id(unit);
            has_block.push(block.is_some() as u8);
            block_ids.push(block.unwrap_or("").to_owned());
            windows.push(piece);
        }
        Some(TextFound { pages: numbers.into(), page_ids, block_ids, has_block: has_block.into(), windows })
    }

    /// Whether a query is one `search` runs (else the script must).
    #[napi]
    pub fn supports(&self, query: String, case_sensitive: bool, whole_word: bool, regex: bool) -> bool {
        !has_unassigned(&query) && Matcher::new(&query, case_sensitive, whole_word, regex).is_some()
    }

    /// Writes the units of the notes in `slots`, in order, to `path` (through a temporary file
    /// renamed over it), stamped with `token`. False when it could not be written.
    #[napi]
    pub fn save_shard(&self, path: String, token: u32, slots: Uint32Array) -> bool {
        let bytes = self.encode(token, &slots);
        let temp = format!("{path}.tmp");
        let written = std::fs::File::create(&temp).and_then(|mut file| file.write_all(&bytes));
        written.is_ok() && std::fs::rename(&temp, &path).is_ok()
    }

    /// Reads a units file `save_shard` wrote with `token`: the new slots of its notes, in order;
    /// None when it is missing, broken or from another write.
    #[napi]
    pub fn load_shard(&mut self, path: String, token: u32) -> Option<Uint32Array> {
        let bytes = std::fs::read(&path).ok()?;
        let notes = self.decode(&bytes, token)?;
        let slots: Vec<u32> = notes.into_iter().map(|note| self.add(note)).collect();
        Some(slots.into())
    }
}

impl Default for SearchStore {
    fn default() -> Self {
        Self::new()
    }
}

fn push_json(out: &mut String, text: &str) {
    out.push_str(&serde_json::to_string(text).expect("a string serializes"));
}

/* ------------------------------------------------------------------ *
 * The units file of a shard
 * ------------------------------------------------------------------ */

fn put_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn put_bytes(out: &mut Vec<u8>, bytes: &[u8]) {
    put_u32(out, bytes.len() as u32);
    out.extend_from_slice(bytes);
}

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl<'a> Reader<'a> {
    fn u32(&mut self) -> Option<u32> {
        let raw = self.bytes.get(self.at..self.at + 4)?;
        self.at += 4;
        Some(u32::from_le_bytes(raw.try_into().ok()?))
    }

    fn bytes(&mut self) -> Option<&'a [u8]> {
        let len = self.u32()? as usize;
        let raw = self.bytes.get(self.at..self.at.checked_add(len)?)?;
        self.at += len;
        Some(raw)
    }

    fn str(&mut self) -> Option<&'a str> {
        std::str::from_utf8(self.bytes()?).ok()
    }
}

impl SearchStore {
    /// Format: MAGIC, token, the kinds (count, then each), the notes (count, then each: its
    /// text, its ids, its pages as pairs of offsets, its units as five numbers each).
    fn encode(&self, token: u32, slots: &[u32]) -> Vec<u8> {
        let mut out = Vec::new();
        out.extend_from_slice(MAGIC);
        put_u32(&mut out, token);
        put_u32(&mut out, self.kinds.len() as u32);
        for kind in &self.kinds {
            put_bytes(&mut out, kind.as_bytes());
        }
        put_u32(&mut out, slots.len() as u32);
        let empty = Note { text: "".into(), ids: "".into(), pages: Box::new([]), units: Box::new([]) };
        for &slot in slots {
            let note = self.note(slot).unwrap_or(&empty);
            put_bytes(&mut out, note.text.as_bytes());
            put_bytes(&mut out, note.ids.as_bytes());
            put_u32(&mut out, note.pages.len() as u32);
            for &(start, end) in note.pages.iter() {
                put_u32(&mut out, start);
                put_u32(&mut out, end);
            }
            put_u32(&mut out, note.units.len() as u32);
            for unit in note.units.iter() {
                for value in [unit.end, unit.block, unit.block_end, unit.page, unit.kind] {
                    put_u32(&mut out, value);
                }
            }
        }
        out
    }

    /// The notes of a units file, every offset checked (a broken file is None, never a panic).
    fn decode(&mut self, bytes: &[u8], token: u32) -> Option<Vec<Note>> {
        if bytes.get(..8)? != MAGIC {
            return None;
        }
        let mut reader = Reader { bytes, at: 8 };
        if reader.u32()? != token {
            return None;
        }
        let kind_count = reader.u32()? as usize;
        let mut kinds = Vec::with_capacity(kind_count.min(1 << 16));
        for _ in 0..kind_count {
            kinds.push(reader.str()?);
        }
        let note_count = reader.u32()? as usize;
        let mut notes = Vec::with_capacity(note_count.min(1 << 20));
        for _ in 0..note_count {
            let text = reader.str()?;
            let ids = reader.str()?;
            let page_count = reader.u32()? as usize;
            let mut pages = Vec::with_capacity(page_count.min(1 << 16));
            for _ in 0..page_count {
                let (start, end) = (reader.u32()?, reader.u32()?);
                if start > end || !ids.is_char_boundary(start as usize) || !ids.is_char_boundary(end as usize) {
                    return None;
                }
                pages.push((start, end));
            }
            let unit_count = reader.u32()? as usize;
            let mut units = Vec::with_capacity(unit_count.min(1 << 20));
            let mut last = 0u32;
            for _ in 0..unit_count {
                let (end, block, block_end, page, kind) = (reader.u32()?, reader.u32()?, reader.u32()?, reader.u32()?, reader.u32()?);
                let block_ok = (block == NO_BLOCK && block_end == NO_BLOCK) || (block <= block_end && ids.is_char_boundary(block as usize) && ids.is_char_boundary(block_end as usize));
                if end < last || !text.is_char_boundary(end as usize) || !block_ok || page as usize >= pages.len() || kind as usize >= kinds.len() {
                    return None;
                }
                let start = last as usize;
                last = end;
                units.push(Unit { end, block, block_end, page, kind, ascii: text[start..end as usize].is_ascii() });
            }
            if last as usize != text.len() {
                return None;
            }
            notes.push(Note { text: text.into(), ids: ids.into(), pages: pages.into_boxed_slice(), units: units.into_boxed_slice() });
        }
        if reader.at != bytes.len() {
            return None;
        }
        // The file's kinds as this store numbers them.
        let local: Vec<u32> = kinds.iter().map(|name| self.kind(name)).collect();
        for note in &mut notes {
            for unit in note.units.iter_mut() {
                unit.kind = local[unit.kind as usize];
            }
        }
        Some(notes)
    }
}

/// The pages each note searched is limited to (`search`'s `scope_at`, `scope_pages`).
fn scopes_of(slots: &[u32], scope_at: Option<Uint32Array>, scope_pages: Option<Vec<String>>) -> Option<Vec<Option<Vec<String>>>> {
    match (scope_at, scope_pages) {
        (Some(at), Some(pages)) if at.len() == slots.len() + 1 => Some(
            (0..slots.len())
                .map(|i| {
                    let (from, to) = (at[i] as usize, at[i + 1] as usize);
                    (from <= to && to <= pages.len()).then(|| pages[from..to].to_vec())
                })
                .collect(),
        ),
        _ => None,
    }
}

/// Which of a note's pages its scope allows (None: all).
fn allowed_pages(note: &Note, scopes: Option<&[Option<Vec<String>>]>, place: usize) -> Option<Vec<bool>> {
    let pages = scopes?.get(place)?.as_ref()?;
    Some((0..note.pages.len() as u32).map(|page| pages.iter().any(|id| id == note.page_id(page))).collect())
}

#[cfg(test)]
#[path = "searchstore_tests.rs"]
mod tests;
