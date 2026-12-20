//! What pages say, for the knowledge base: unlinked mentions (a page's
//! text names another page's title) and pages related by content
//! (TF-IDF key terms, cosine similarity, top-k through an inverted
//! index). The rules, the constants and the order of every floating-point
//! operation are those of `src/shared/kbcontent.ts` (its header says
//! what is computed and why); the differential tests
//! (`src/bun/kbcontent.native.test.ts`) hold the two engines to the same
//! results, bit for bit.
//!
//! Where the text comes from:
//!
//! - the library's notes are in the search store (searchstore.rs): their
//!   units are read where they lie, never sent again. Each note's terms
//!   are counted once, the first time a build needs them, and kept by
//!   slot (`StoreContent`); a changed note is a new slot, so after an
//!   edit only that note is read again. The weights, key vectors and the
//!   similarity are then recomputed for all pages, on every core (they
//!   depend on how many pages hold each term: one edit moves them all a
//!   little);
//! - the published site's pages (site/mod.rs) and the tests give texts
//!   (`text_relations`, `kb_text_relations`).
//!
//! Every term is interned: a page's terms are (term id, count) pairs.

use crate::searchstore::SearchStore;
use napi::bindgen_prelude::Uint32Array;
use napi_derive::napi;
use rayon::prelude::*;
use rustc_hash::{FxHashMap as HashMap, FxHashSet as HashSet};
use std::sync::OnceLock;

/// Key terms kept per page.
pub const KEY_TERMS: usize = 20;
/// Related pages kept per page.
pub const TOP_RELATED: usize = 8;
/// Key term weights are integers out of this.
pub const SCALE: f64 = 4096.0;
/// The least similarity (0.1) on SCALE², rounded up (`Math.ceil(0.1 * 4096 * 4096)`).
pub const MIN_SCORE: u64 = 1_677_722;
/// Key terms two related pages must share.
pub const MIN_SHARED: u32 = 2;
/// A term on more pages' key lists than this relates none of them.
pub const POSTING_CAP: usize = 1000;
/// Shared terms given as the reason.
pub const REASONS: usize = 5;
/// Titles of more words than this are not looked for in text.
pub const MAX_TITLE_WORDS: usize = 8;
/// A title more pages share than this is not looked for in text.
pub const MAX_SAME_TITLE: usize = 3;
/// A page with no text known (`kb_content`'s slots).
const NO_SLOT: u32 = u32::MAX;

/// The stop words: `src/shared/stopwords.ts`, its one template string.
fn stop_words() -> &'static HashSet<&'static str> {
    static WORDS: OnceLock<HashSet<&'static str>> = OnceLock::new();
    WORDS.get_or_init(|| {
        let source = include_str!("../../src/shared/stopwords.ts");
        let marker = "STOP_WORDS_TEXT = `";
        let start = source.find(marker).expect("the stop word list") + marker.len();
        let end = start + source[start..].find('`').expect("the stop word list's end");
        source[start..end].split_whitespace().collect()
    })
}

/// Whether a word (lower case, as `each_word` gives it) is a term: 3–40 letters, not only digits, not a stop word.
pub fn is_term(word: &str) -> bool {
    let n = word.chars().take(41).count();
    (3..=40).contains(&n) && !word.bytes().all(|b| b.is_ascii_digit()) && !stop_words().contains(word)
}

const LN2: f64 = 0.6931471805599453;
const SQRT2: f64 = 1.4142135623730951;

/// The natural logarithm with + − × ÷ only: `lnDet` in kbcontent.ts, the same operations in the same order.
pub fn ln_det(mut x: f64) -> f64 {
    let mut e: i32 = 0;
    while x >= 2.0 {
        x /= 2.0;
        e += 1;
    }
    while x < 1.0 {
        x *= 2.0;
        e -= 1;
    }
    if x > SQRT2 {
        x /= 2.0;
        e += 1;
    }
    let s = (x - 1.0) / (x + 1.0);
    let s2 = s * s;
    let mut term = s;
    let mut sum = 0.0;
    let mut k = 1;
    while k <= 31 {
        sum += term / k as f64;
        term *= s2;
        k += 2;
    }
    2.0 * sum + e as f64 * LN2
}

/// Terms numbered once.
#[derive(Default)]
pub struct Vocab {
    ids: HashMap<Box<str>, u32>,
    pub words: Vec<Box<str>>,
}

impl Vocab {
    pub fn intern(&mut self, word: &str) -> u32 {
        if let Some(&id) = self.ids.get(word) {
            return id;
        }
        let id = self.words.len() as u32;
        let owned: Box<str> = word.into();
        self.words.push(owned.clone());
        self.ids.insert(owned, id);
        id
    }

    pub fn get(&self, word: &str) -> Option<u32> {
        self.ids.get(word).copied()
    }

    fn bytes(&self) -> usize {
        self.words.iter().map(|w| w.len() * 2 + 32).sum()
    }
}

/// A page's terms: (term, count) by term id, in its text and in its title.
#[derive(Default, Clone)]
pub struct PageTerms {
    pub body: Box<[(u32, u32)]>,
    pub title: Box<[(u32, u32)]>,
}

impl PageTerms {
    fn bytes(&self) -> usize {
        (self.body.len() + self.title.len()) * 8 + 32
    }
}

/// Counts the terms of a text into `into` (by their strings: numbering is done after, in order).
fn count_terms(text: &str, scratch: &mut Vec<u8>, into: &mut HashMap<String, u32>) {
    crate::each_word(text, scratch, |word| {
        if !is_term(word) {
            return;
        }
        if let Some(count) = into.get_mut(word) {
            *count += 1;
        } else {
            into.insert(word.to_owned(), 1);
        }
    });
}

fn numbered(counts: HashMap<String, u32>, vocab: &mut Vocab) -> Box<[(u32, u32)]> {
    let mut out: Vec<(u32, u32)> = counts.into_iter().map(|(word, count)| (vocab.intern(&word), count)).collect();
    out.sort_unstable();
    out.into_boxed_slice()
}

/// Two term lists (by id) as one, counts added.
fn merge(a: &[(u32, u32)], b: &[(u32, u32)]) -> Vec<(u32, u32)> {
    let mut out = Vec::with_capacity(a.len() + b.len());
    let (mut i, mut j) = (0, 0);
    while i < a.len() || j < b.len() {
        if j >= b.len() || (i < a.len() && a[i].0 < b[j].0) {
            out.push(a[i]);
            i += 1;
        } else if i >= a.len() || b[j].0 < a[i].0 {
            out.push(b[j]);
            j += 1;
        } else {
            out.push((a[i].0, a[i].1 + b[j].1));
            i += 1;
            j += 1;
        }
    }
    out
}

const fn pair_key(a: u32, b: u32) -> u64 {
    if a < b {
        ((a as u64) << 32) | b as u64
    } else {
        ((b as u64) << 32) | a as u64
    }
}

/// The words of a title as a mention key, or None (`titleWords`).
pub fn title_words(title: &str) -> Option<Vec<String>> {
    let mut words = Vec::new();
    let mut scratch = Vec::new();
    crate::each_word(title, &mut scratch, |word| words.push(word.to_owned()));
    if words.is_empty() || words.len() > MAX_TITLE_WORDS || words.join(" ") == "untitled page" {
        return None;
    }
    words.iter().any(|word| is_term(word)).then_some(words)
}

fn phrase_count(units: &[Vec<String>], key: &[String]) -> u32 {
    let mut count = 0;
    for tokens in units {
        if tokens.len() < key.len() {
            continue;
        }
        for i in 0..=tokens.len() - key.len() {
            if tokens[i..i + key.len()] == *key {
                count += 1;
            }
        }
    }
    count
}

/// What one build found (see `contentRelations`).
#[derive(Default)]
pub struct Relations {
    /// Page p's key vector is `vec_t/vec_q[vec_at[p]..vec_at[p + 1]]`, by term id.
    vec_at: Vec<u32>,
    vec_t: Vec<u32>,
    vec_q: Vec<u32>,
    pub rel_from: Vec<u32>,
    pub rel_to: Vec<u32>,
    pub rel_score: Vec<u32>,
    pub men_from: Vec<u32>,
    pub men_to: Vec<u32>,
    pub men_count: Vec<u32>,
}

impl Relations {
    fn vector(&self, p: u32) -> Option<(&[u32], &[u32])> {
        let from = *self.vec_at.get(p as usize)? as usize;
        let to = *self.vec_at.get(p as usize + 1)? as usize;
        Some((&self.vec_t[from..to], &self.vec_q[from..to]))
    }

    /// The key terms pages a and b share, heaviest first.
    pub fn reasons(&self, a: u32, b: u32, vocab: &Vocab) -> Vec<String> {
        let (Some((ta, qa)), Some((tb, qb))) = (self.vector(a), self.vector(b)) else { return Vec::new() };
        let mut both: Vec<(u32, u32)> = Vec::new();
        let mut j = 0;
        for (i, &t) in ta.iter().enumerate() {
            while j < tb.len() && tb[j] < t {
                j += 1;
            }
            if j < tb.len() && tb[j] == t {
                both.push((t, qa[i] * qb[j]));
            }
        }
        both.sort_by(|x, y| y.1.cmp(&x.1).then_with(|| vocab.words[x.0 as usize].cmp(&vocab.words[y.0 as usize])));
        both.into_iter().take(REASONS).map(|(t, _)| vocab.words[t as usize].to_string()).collect()
    }

    fn bytes(&self) -> usize {
        (self.vec_at.len() + self.vec_t.len() + self.vec_q.len() + self.rel_from.len() * 3 + self.men_from.len() * 3) * 4
    }
}

/// `contentRelations` over pages whose terms are known (None: no text), their titles, and a way
/// to read page p's body texts (`body(p, found)`, only for the pages a title of several words may be in).
pub fn relations(terms: &[Option<&PageTerms>], titles: &[&str], vocab: &Vocab, body: &(dyn Fn(usize, &mut dyn FnMut(&str)) + Sync), linked: (&[u32], &[u32])) -> Relations {
    let n = terms.len();
    let timing = std::env::var("NOTER_NATIVE_TIMING").is_ok();
    let t0 = std::time::Instant::now();
    let is_linked: HashSet<u64> = linked.0.iter().zip(linked.1.iter()).map(|(&a, &b)| pair_key(a, b)).collect();

    let merged: Vec<Vec<(u32, u32)>> = terms.par_iter().map(|page| page.map_or_else(Vec::new, |page| merge(&page.body, &page.title))).collect();
    let mut df = vec![0u32; vocab.words.len()];
    let mut with_terms = 0u32;
    for page in &merged {
        if !page.is_empty() {
            with_terms += 1;
        }
        for &(t, _) in page {
            df[t as usize] += 1;
        }
    }
    let idf: Vec<f64> = df.par_iter().map(|&d| if d >= 2 { ln_det((with_terms + 1) as f64 / d as f64) } else { 0.0 }).collect();

    // Key vectors.
    let vectors: Vec<Vec<(u32, u32)>> = merged
        .par_iter()
        .map(|page| {
            let mut cand: Vec<(u32, f64)> = page.iter().filter(|&&(t, _)| df[t as usize] >= 2).map(|&(t, tf)| (t, (1.0 + ln_det(tf as f64)) * idf[t as usize])).collect();
            cand.sort_by(|a, b| b.1.partial_cmp(&a.1).expect("weights are numbers").then_with(|| vocab.words[a.0 as usize].cmp(&vocab.words[b.0 as usize])));
            cand.truncate(KEY_TERMS);
            let mut sum = 0.0;
            for &(_, w) in &cand {
                sum += w * w;
            }
            let norm = sum.sqrt();
            let mut kept: Vec<(u32, u32)> = cand.iter().map(|&(t, w)| (t, (w / norm * SCALE + 0.5).floor() as u32)).filter(|&(_, q)| q > 0).collect();
            kept.sort_unstable();
            kept
        })
        .collect();
    drop(merged);
    if timing {
        eprintln!("kbtext: vectors {:?}", t0.elapsed());
    }

    // The inverted index of key terms.
    let mut post: HashMap<u32, Vec<(u32, u32)>> = HashMap::default();
    for (p, vector) in vectors.iter().enumerate() {
        for &(t, q) in vector {
            post.entry(t).or_default().push((p as u32, q));
        }
    }

    // Each page's related pages, a chunk of pages per task (one score array each).
    let pages: Vec<u32> = (0..n as u32).collect();
    let rows: Vec<Vec<(u32, u32)>> = pages
        .par_chunks(512)
        .flat_map_iter(|chunk| {
            let mut score = vec![0u64; n];
            let mut shared = vec![0u32; n];
            let mut touched: Vec<usize> = Vec::new();
            let mut out = Vec::with_capacity(chunk.len());
            for &p in chunk {
                let p = p as usize;
                for &(t, qp) in &vectors[p] {
                    let list = &post[&t];
                    if list.len() > POSTING_CAP {
                        continue;
                    }
                    for &(o, qo) in list {
                        let o = o as usize;
                        if o == p {
                            continue;
                        }
                        if shared[o] == 0 {
                            touched.push(o);
                        }
                        score[o] += qp as u64 * qo as u64;
                        shared[o] += 1;
                    }
                }
                let mut found: Vec<usize> = touched.iter().copied().filter(|&o| shared[o] >= MIN_SHARED && score[o] >= MIN_SCORE && !is_linked.contains(&pair_key(p as u32, o as u32))).collect();
                found.sort_by(|&a, &b| score[b].cmp(&score[a]).then(a.cmp(&b)));
                found.truncate(TOP_RELATED);
                out.push(found.iter().map(|&o| (o as u32, score[o] as u32)).collect::<Vec<_>>());
                for &o in &touched {
                    score[o] = 0;
                    shared[o] = 0;
                }
                touched.clear();
            }
            out
        })
        .collect();

    if timing {
        eprintln!("kbtext: related {:?}", t0.elapsed());
    }
    let mut r = Relations { vec_at: Vec::with_capacity(n + 1), ..Relations::default() };
    r.vec_at.push(0);
    for vector in &vectors {
        for &(t, q) in vector {
            r.vec_t.push(t);
            r.vec_q.push(q);
        }
        r.vec_at.push(r.vec_t.len() as u32);
    }
    drop(vectors);
    for (p, row) in rows.into_iter().enumerate() {
        for (o, s) in row {
            r.rel_from.push(p as u32);
            r.rel_to.push(o);
            r.rel_score.push(s);
        }
    }

    // Unlinked mentions: each title's key, found through its rarest term.
    let mut key_at: HashMap<String, usize> = HashMap::default();
    let mut keys: Vec<(Vec<String>, Vec<u32>)> = Vec::new();
    for (q, title) in titles.iter().enumerate() {
        let Some(words) = title_words(title) else { continue };
        let text = words.join(" ");
        match key_at.get(&text) {
            Some(&k) => keys[k].1.push(q as u32),
            None => {
                key_at.insert(text, keys.len());
                keys.push((words, vec![q as u32]));
            }
        }
    }
    let mut by_anchor: HashMap<u32, Vec<usize>> = HashMap::default();
    for (k, (words, sites)) in keys.iter().enumerate() {
        if sites.len() > MAX_SAME_TITLE {
            continue;
        }
        let mut anchor: Option<u32> = None;
        let mut best = u32::MAX;
        let mut length = 0;
        let mut first = true;
        for token in words {
            if !is_term(token) {
                continue;
            }
            let id = vocab.get(token);
            let count = id.map_or(0, |id| df[id as usize]);
            let size = token.chars().count();
            if first || count < best || (count == best && size > length) {
                anchor = id;
                best = count;
                length = size;
                first = false;
            }
        }
        // An anchor no page holds: the title is in no text.
        if let Some(anchor) = anchor.filter(|_| best > 0) {
            by_anchor.entry(anchor).or_default().push(k);
        }
    }
    let found: Vec<Vec<(u32, u32)>> = (0..n)
        .into_par_iter()
        .map(|p| {
            let Some(page) = terms[p] else { return Vec::new() };
            let mut units: Option<Vec<Vec<String>>> = None;
            let mut out = Vec::new();
            for &(t, count) in page.body.iter() {
                let Some(list) = by_anchor.get(&t) else { continue };
                for &k in list {
                    let (words, sites) = &keys[k];
                    let c = if words.len() > 1 {
                        let units = units.get_or_insert_with(|| {
                            let mut all: Vec<Vec<String>> = Vec::new();
                            let mut scratch = Vec::new();
                            body(p, &mut |text| {
                                let mut tokens = Vec::new();
                                crate::each_word(text, &mut scratch, |word| tokens.push(word.to_owned()));
                                all.push(tokens);
                            });
                            all
                        });
                        phrase_count(units, words)
                    } else {
                        count
                    };
                    if c == 0 {
                        continue;
                    }
                    for &q in sites {
                        if q as usize != p && !is_linked.contains(&pair_key(p as u32, q)) {
                            out.push((q, c));
                        }
                    }
                }
            }
            out.sort_unstable();
            out
        })
        .collect();
    if timing {
        eprintln!("kbtext: mentions {:?}", t0.elapsed());
    }
    for (p, row) in found.into_iter().enumerate() {
        for (q, c) in row {
            r.men_from.push(p as u32);
            r.men_to.push(q);
            r.men_count.push(c);
        }
    }
    r
}

/// Pages given as texts: each page's title texts and body texts. The site builder and the tests.
pub fn text_relations(titles: &[&str], title_texts: &[Vec<&str>], bodies: &[Vec<&str>], linked: (&[u32], &[u32])) -> (Relations, Vocab) {
    let counted: Vec<(HashMap<String, u32>, HashMap<String, u32>)> = title_texts
        .par_iter()
        .zip(bodies.par_iter())
        .map(|(title, body)| {
            let mut scratch = Vec::new();
            let mut t = HashMap::default();
            let mut b = HashMap::default();
            for text in title {
                count_terms(text, &mut scratch, &mut t);
            }
            for text in body {
                count_terms(text, &mut scratch, &mut b);
            }
            (b, t)
        })
        .collect();
    let mut vocab = Vocab::default();
    // Numbered in page order, words sorted: the same ids however the threads ran.
    let terms: Vec<PageTerms> = counted
        .into_iter()
        .map(|(b, t)| {
            let mut sorted = |counts: HashMap<String, u32>| {
                let mut list: Vec<(String, u32)> = counts.into_iter().collect();
                list.sort_unstable();
                let mut out: Vec<(u32, u32)> = list.into_iter().map(|(word, count)| (vocab.intern(&word), count)).collect();
                out.sort_unstable();
                out.into_boxed_slice()
            };
            let body = sorted(b);
            PageTerms { body, title: sorted(t) }
        })
        .collect();
    let refs: Vec<Option<&PageTerms>> = terms.iter().map(Some).collect();
    let read = |p: usize, found: &mut dyn FnMut(&str)| {
        for text in &bodies[p] {
            found(text);
        }
    };
    let r = relations(&refs, titles, &vocab, &read, linked);
    (r, vocab)
}

/* ------------------------------------------------------------------ *
 * Over the search store's notes
 * ------------------------------------------------------------------ */

/// The content relations' state in a search store: each note's terms by slot, and the last build.
#[derive(Default)]
pub struct StoreContent {
    vocab: Vocab,
    notes: HashMap<u32, Box<[PageTerms]>>,
    last: Option<Relations>,
}

impl StoreContent {
    /// A note let go: its terms go too.
    pub fn forget(&mut self, slot: u32) {
        self.notes.remove(&slot);
    }

    pub fn forget_all(&mut self) {
        self.notes.clear();
        self.last = None;
    }
}

#[napi(object)]
pub struct KbContent {
    pub rel_from: Uint32Array,
    pub rel_to: Uint32Array,
    pub rel_score: Uint32Array,
    pub men_from: Uint32Array,
    pub men_to: Uint32Array,
    pub men_count: Uint32Array,
    /// Notes whose terms were counted for this build (the rest were known).
    pub counted: u32,
}

#[napi]
impl SearchStore {
    /// The content relations of the pages named by `slots[i]` (a note's slot, `NO_SLOT` for a
    /// page with no text here) and `page_ids` (NUL-separated, one per slot), with their `titles`
    /// (NUL-separated); the pairs `from[i]`–`to[i]` are already linked. None when the lists do
    /// not line up.
    #[napi]
    pub fn kb_content(&mut self, slots: Uint32Array, page_ids: String, titles: String, from: Uint32Array, to: Uint32Array) -> Option<KbContent> {
        let ids: Vec<&str> = if slots.is_empty() { Vec::new() } else { page_ids.split('\0').collect() };
        let names: Vec<&str> = if slots.is_empty() { Vec::new() } else { titles.split('\0').collect() };
        let (r, counted) = self.content_relations(&slots, &ids, &names, &from, &to)?;
        Some(KbContent {
            rel_from: r.rel_from.clone().into(),
            rel_to: r.rel_to.clone().into(),
            rel_score: r.rel_score.clone().into(),
            men_from: r.men_from.clone().into(),
            men_to: r.men_to.clone().into(),
            men_count: r.men_count.clone().into(),
            counted,
        })
    }

    /// The key terms sites a and b share, by the last `kb_content`.
    #[napi]
    pub fn kb_reasons(&self, a: u32, b: u32) -> Vec<String> {
        let content = self.content();
        content.last.as_ref().map(|r| r.reasons(a, b, &content.vocab)).unwrap_or_default()
    }

    /// The content state's size: [notes counted, terms, bytes] (benchmarks).
    #[napi]
    pub fn kb_content_stats(&self) -> Vec<f64> {
        let content = self.content();
        let terms: usize = content.notes.values().map(|pages| pages.iter().map(PageTerms::bytes).sum::<usize>()).sum();
        let last = content.last.as_ref().map_or(0, Relations::bytes);
        vec![content.notes.len() as f64, content.vocab.words.len() as f64, (terms + last + content.vocab.bytes()) as f64]
    }
}

impl SearchStore {
    /// `kb_content` on plain slices (the Rust back end): the relations, and how many notes were counted.
    pub fn content_relations(&mut self, slots: &[u32], ids: &[&str], names: &[&str], from: &[u32], to: &[u32]) -> Option<(&Relations, u32)> {
        if ids.len() != slots.len() || names.len() != slots.len() || from.len() != to.len() {
            return None;
        }
        let (notes, kind_of, content) = self.content_parts();
        let title_kind = kind_of.get("title").copied();
        let comment_kind = kind_of.get("comment").copied();
        let live = |slot: u32| notes.get(slot as usize).and_then(Option::as_ref);

        // The terms of notes not counted yet, on every core; numbered in slot order.
        let mut missing: Vec<u32> = slots.iter().copied().filter(|&slot| slot != NO_SLOT && !content.notes.contains_key(&slot) && live(slot).is_some()).collect();
        missing.sort_unstable();
        missing.dedup();
        // A batch at a time: the words of every note at once, as strings, would take far more memory than their ids.
        for batch in missing.chunks(2048) {
            let counted: Vec<Vec<(HashMap<String, u32>, HashMap<String, u32>)>> = batch
                .par_iter()
                .map(|&slot| {
                    let note = live(slot).expect("a live note");
                    let mut pages: Vec<(HashMap<String, u32>, HashMap<String, u32>)> = (0..note.page_count()).map(|_| Default::default()).collect();
                    let mut scratch = Vec::new();
                    note.each_unit(|page, kind, text| {
                        if Some(kind) == comment_kind {
                            return;
                        }
                        let (body, title) = &mut pages[page as usize];
                        count_terms(text, &mut scratch, if Some(kind) == title_kind { title } else { body });
                    });
                    pages
                })
                .collect();
            for (&slot, pages) in batch.iter().zip(counted) {
                let terms: Vec<PageTerms> = pages.into_iter().map(|(body, title)| PageTerms { body: numbered(body, &mut content.vocab), title: numbered(title, &mut content.vocab) }).collect();
                content.notes.insert(slot, terms.into_boxed_slice());
            }
        }

        // Each site: its note and page.
        let sites: Vec<Option<(u32, u32)>> = slots
            .iter()
            .zip(ids.iter())
            .map(|(&slot, id)| {
                let note = live(slot)?;
                Some((slot, note.page_index(id)?))
            })
            .collect();
        let terms: Vec<Option<&PageTerms>> = sites.iter().map(|site| site.and_then(|(slot, page)| content.notes.get(&slot).and_then(|pages| pages.get(page as usize)))).collect();
        let read = |p: usize, found: &mut dyn FnMut(&str)| {
            let Some((slot, page)) = sites[p] else { return };
            let Some(note) = live(slot) else { return };
            note.each_unit(|at, kind, text| {
                if at == page && Some(kind) != title_kind && Some(kind) != comment_kind {
                    found(text);
                }
            });
        };
        let r = relations(&terms, names, &content.vocab, &read, (from, to));
        let counted = missing.len() as u32;
        content.last = Some(r);
        Some((content.last.as_ref().expect("just kept"), counted))
    }

    /// The key terms sites a and b share, by the last `content_relations`.
    pub fn content_reasons(&self, a: u32, b: u32) -> Vec<String> {
        let content = self.content();
        content.last.as_ref().map(|r| r.reasons(a, b, &content.vocab)).unwrap_or_default()
    }
}

#[napi(object)]
pub struct KbTextRelations {
    pub rel_from: Uint32Array,
    pub rel_to: Uint32Array,
    pub rel_score: Uint32Array,
    /// Per related pair: its reasons, space-separated.
    pub reasons: Vec<String>,
    pub men_from: Uint32Array,
    pub men_to: Uint32Array,
    pub men_count: Uint32Array,
}

/// `contentRelations` over pages given as texts (the differential tests).
#[napi]
pub fn kb_text_relations(titles: Vec<String>, title_texts: Vec<Vec<String>>, bodies: Vec<Vec<String>>, from: Uint32Array, to: Uint32Array) -> Option<KbTextRelations> {
    if title_texts.len() != titles.len() || bodies.len() != titles.len() || from.len() != to.len() {
        return None;
    }
    let names: Vec<&str> = titles.iter().map(String::as_str).collect();
    let title_refs: Vec<Vec<&str>> = title_texts.iter().map(|texts| texts.iter().map(String::as_str).collect()).collect();
    let body_refs: Vec<Vec<&str>> = bodies.iter().map(|texts| texts.iter().map(String::as_str).collect()).collect();
    let (r, vocab) = text_relations(&names, &title_refs, &body_refs, (&from, &to));
    let reasons = r.rel_from.iter().zip(r.rel_to.iter()).map(|(&a, &b)| r.reasons(a, b, &vocab).join(" ")).collect();
    Some(KbTextRelations {
        rel_from: r.rel_from.into(),
        rel_to: r.rel_to.into(),
        rel_score: r.rel_score.into(),
        reasons,
        men_from: r.men_from.into(),
        men_to: r.men_to.into(),
        men_count: r.men_count.into(),
    })
}
