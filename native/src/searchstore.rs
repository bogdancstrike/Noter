//! Find in notes over the library (rpc/library/search.rs).
//!
//! The library's search units (every piece of text of every note on
//! disk: `shared/search.ts` `SearchUnit`) live here, one compact record per note: the units' texts in
//! one string, the page and block ids in another, and per unit a few
//! numbers (where its text ends, its page, its block, its kind, the kinds
//! interned once for the store). `find.rs` runs a query over them.
//!
//! The units of a note are written to and read from the on-disk index
//! (`save_shard`, `load_shard`) by this module too, so a restart reads
//! them straight into this memory.

mod find;

pub use find::{Found, Search, Snapshot};
use rayon::prelude::*;
use rustc_hash::FxHashMap as HashMap;
use std::sync::Arc;

/// A unit without a block (a page title, a card comment).
const NO_BLOCK: u32 = u32::MAX;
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

pub struct SearchStore {
    notes: Vec<Option<Arc<Note>>>,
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
    pub(crate) fn content_parts(&mut self) -> (&[Option<Arc<Note>>], &HashMap<String, u32>, &mut crate::kbtext::StoreContent) {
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
        self.notes.push(Some(Arc::new(note)));
        self.live += 1;
        (self.notes.len() - 1) as u32
    }

    fn note(&self, slot: u32) -> Option<&Note> {
        self.notes.get(slot as usize).and_then(Option::as_deref)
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
        let search = Search::new(query, case_sensitive, whole_word, regex).ok()??;
        let found = self.snapshot(slots).find(&search, scopes, keep, &|| false);
        Some((found.matches, found.hits.into_iter().map(|hit| (hit.place, hit.unit, hit.count, hit.start, hit.end)).collect()))
    }

    /// The notes of `slots` as they are now, to be searched after the store is let go.
    pub fn snapshot(&self, slots: &[u32]) -> Snapshot {
        Snapshot { notes: slots.iter().map(|&slot| self.notes.get(slot as usize).cloned().flatten()).collect(), kinds: self.kinds.clone() }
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
        crate::rpc::filewrite::save_cache(path, &bytes).is_ok()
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
        (self.live, self.notes.iter().flatten().map(|note| note.bytes()).sum())
    }
}

impl SearchStore {
    pub fn new() -> Self {
        SearchStore { notes: Vec::new(), kinds: Vec::new(), kind_of: HashMap::default(), live: 0, content: Default::default() }
    }

    /// Lets a note's units go.
    pub fn remove(&mut self, slot: u32) {
        if let Some(entry) = self.notes.get_mut(slot as usize) {
            if entry.take().is_some() {
                self.live -= 1;
            }
        }
        self.content.forget(slot);
    }

    /// Lets every note go.
    pub fn clear(&mut self) {
        self.notes.iter_mut().for_each(|entry| *entry = None);
        self.live = 0;
        self.content.forget_all();
    }

    /// How many notes it holds, and their bytes (tests, benchmarks).
    pub fn stats(&self) -> Vec<f64> {
        let bytes: usize = self.notes.iter().flatten().map(|note| note.bytes()).sum();
        vec![self.live as f64, bytes as f64]
    }

    /// A note's units as JSON (`[{pageId, blockId, kind, text}]`); "[]" for a slot let go.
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

    /// Whether a query is one `search` runs (else the script must).
    pub fn supports(&self, query: String, case_sensitive: bool, whole_word: bool, regex: bool) -> bool {
        !has_unassigned(&query) && matches!(Search::new(&query, case_sensitive, whole_word, regex), Ok(Some(_)))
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

/// Which of a note's pages its scope allows (None: all).
fn allowed_pages(note: &Note, scopes: Option<&[Option<Vec<String>>]>, place: usize) -> Option<Vec<bool>> {
    let pages = scopes?.get(place)?.as_ref()?;
    Some((0..note.pages.len() as u32).map(|page| pages.iter().any(|id| id == note.page_id(page))).collect())
}

#[cfg(test)]
#[path = "searchstore_tests.rs"]
mod tests;
