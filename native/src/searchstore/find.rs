//! A query over the units of a set of notes, on every core. It gives exactly what
//! `shared/search.ts` `query` gives over each note's index, note after note (`searchLibrary`):
//!
//! - the matcher is `compilePattern`'s (`pattern.rs`: the literal text, whole words, case, or a
//!   regular expression as JavaScript reads it);
//! - a unit counts only if it is one `query`'s candidate step keeps: it holds, for every distinct
//!   word of the query (`each_word`), a word equal to it (whole words) or containing it. No
//!   inverted index is kept for that (it cost more memory than the texts): the step is checked on
//!   the units the matcher matched, which are the only ones that could count;
//! - at most 1000 matches a unit, every match counted, hits kept in note and unit order up to the
//!   limit; for each kept hit the first match and the piece of text the snippet is cut from.
//!
//! It works on a `Snapshot`, so the store is free for other requests meanwhile, and it always
//! ends: a note the pattern is too slow for is given up on and told (docs/adr/0004).

use super::{allowed_pages, utf16_len, window, Note};
use crate::limits::PATTERN_SEARCH;
use crate::pattern::{GaveUp, Matcher, Patience};
use rayon::prelude::*;
use std::sync::Arc;
use std::time::Instant;

/// Matches counted in one unit at most (`search.ts` `makeMatcher`).
const MAX_RANGES: usize = 1000;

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
pub(super) struct Plain {
    finder: memchr::memmem::Finder<'static>,
    len: usize,
    fold: bool,
    whole: bool,
}

fn ascii_word(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

impl Plain {
    pub(super) fn of(query: &str, case_sensitive: bool, whole_word: bool, regex: bool) -> Option<Plain> {
        if regex || query.is_empty() || !query.is_ascii() {
            return None;
        }
        let needle = if case_sensitive { query.as_bytes().to_vec() } else { query.to_ascii_lowercase().into_bytes() };
        Some(Plain { finder: memchr::memmem::Finder::new(&needle).into_owned(), len: needle.len(), fold: !case_sensitive, whole: whole_word })
    }

    /// `Matcher::find_each` on an ASCII `text` (`lower`: scratch space).
    pub(super) fn find_each(&self, text: &str, lower: &mut Vec<u8>, limit: usize, mut found: impl FnMut(usize, usize)) -> usize {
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

fn search_note(note: &Note, matcher: &Matcher, plain: Option<&Plain>, words: &Words, pages: Option<&[bool]>, keep: usize) -> Result<NoteFound, GaveUp> {
    let mut found = NoteFound { matches: 0, hits: Vec::new() };
    let mut scratch = Vec::with_capacity(64);
    let mut lower = Vec::new();
    let patience = Patience::for_note();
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
            _ => matcher.find_each(text, MAX_RANGES, patience, take)?,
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
    Ok(found)
}

/// A query, ready to run.
pub struct Search {
    matcher: Matcher,
    plain: Option<Plain>,
    words: Words,
}

impl Search {
    /// `Err` says why a pattern cannot be searched for; `Ok(None)` for an empty query.
    pub fn new(query: &str, case_sensitive: bool, whole_word: bool, regex: bool) -> Result<Option<Search>, String> {
        let matcher = Matcher::new(query, case_sensitive, whole_word, regex)?;
        Ok(matcher.map(|matcher| Search { matcher, plain: Plain::of(query, case_sensitive, whole_word, regex), words: Words::of(query, regex, whole_word) }))
    }
}

/// A unit with a match: the note's place in the snapshot, how many matches, the first one's bytes.
pub struct Hit {
    pub place: u32,
    pub unit: u32,
    pub count: u32,
    pub start: u32,
    pub end: u32,
}

pub struct Found {
    pub matches: u64,
    pub hits: Vec<Hit>,
    /// The places of the notes that were not searched to the end; what they hold is not counted.
    pub gave_up: Vec<u32>,
}

/// Some notes of the store as they were at one moment.
pub struct Snapshot {
    pub(super) notes: Vec<Option<Arc<Note>>>,
    pub(super) kinds: Vec<String>,
}

impl Snapshot {
    /// Runs `search` over the notes; `stop` is asked before each, and ends it (nobody waits for the answer).
    pub fn find(&self, search: &Search, scopes: Option<&[Option<Vec<String>>]>, keep: usize, stop: &(dyn Fn() -> bool + Sync)) -> Found {
        let until = Instant::now() + PATTERN_SEARCH;
        let one = |matcher: &mut Matcher, (place, note): (usize, &Option<Arc<Note>>)| {
            let Some(note) = note.as_deref().filter(|_| !stop()) else { return Ok(NoteFound { matches: 0, hits: Vec::new() }) };
            if Instant::now() > until {
                return Err(GaveUp);
            }
            let allowed = allowed_pages(note, scopes, place);
            search_note(note, matcher, search.plain.as_ref(), &search.words, allowed.as_deref(), keep)
        };
        // A matcher of its own for each piece of the work (its own regex cache).
        let notes: Vec<Result<NoteFound, GaveUp>> = search.matcher.apart(|| self.notes.par_iter().enumerate().map_init(|| search.matcher.clone(), one).collect());
        let mut found = Found { matches: 0, hits: Vec::new(), gave_up: Vec::new() };
        for (place, note) in notes.into_iter().enumerate() {
            let Ok(note) = note else {
                found.gave_up.push(place as u32);
                continue;
            };
            found.matches += note.matches;
            let room = keep.saturating_sub(found.hits.len());
            found.hits.extend(note.hits.into_iter().take(room).map(|(unit, count, start, end)| Hit { place: place as u32, unit, count, start, end }));
        }
        found
    }

    /// A hit as the RPC answer reads it: the unit's page id, block id, kind, text, and
    /// the first match in UTF-16 units with the piece of text a snippet is cut from (`window`):
    /// `(page, block, kind, piece, base, length, start16, end16)`.
    pub fn hit_parts(&self, hit: &Hit) -> Option<(&str, Option<&str>, &str, String, u32, u32, u32, u32)> {
        let note = self.notes.get(hit.place as usize)?.as_deref()?;
        let unit = note.units.get(hit.unit as usize)?;
        let text = note.unit_text(hit.unit as usize);
        let (start, end) = (hit.start as usize, hit.end as usize);
        let start16 = utf16_len(&text[..start]);
        let end16 = start16 + utf16_len(&text[start..end]);
        let (piece, base) = window(text, start16, end16);
        Some((note.page_id(unit.page), note.block_id(unit), &self.kinds[unit.kind as usize], piece, base, utf16_len(text), start16, end16))
    }
}
