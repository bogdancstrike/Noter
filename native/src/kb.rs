//! The knowledge base's link resolution (`buildWorkspace` in
//! `src/shared/workspaceindex.ts`), done where it is cheap: a mirror of
//! every note's link facts lives here, updated one note at a time
//! (`kb_upsert`, `kb_remove`), so a rebuild never re-sends the vault;
//! `kb_build` resolves every link and returns the deduplicated page →
//! page edges as three typed arrays.
//!
//! The Bun side does what must match JavaScript to the letter before
//! anything reaches here: trimming and lower-casing keys, normalizing
//! paths, cutting an @mention into its title prefixes, ordering notes
//! (`localeCompare`) and numbering pages by node id. Every string is
//! interned, so resolution is integer hashing only.
//!
//! The rules (same order, same ties) are those of `buildWorkspace`:
//!
//! - `byPath`: last note with the path wins; `byName`: notes by lower
//!   title and lower file stem, in order; `byTitle`: pages by lower
//!   title, in order; per note: `byId` last wins, `byTitle` and
//!   `byHeading` first wins.
//! - page → its note's `byId`; file → the note at the path, its page or
//!   its first page; `[[Note#Page]]` → the first named note holding the
//!   page by title or heading, else the first such note's first page;
//!   `[[Page]]` → this note's page, else another note of that name (its
//!   first page, maybe none), else another note's page of that title;
//!   @mention → the longest title prefix, this note first.
//! - edges in site order, groups links, embeds, mentions; one edge per
//!   (from, to), a link outranks a mention; a page never links itself;
//!   a missing target counts as unresolved unless it is an @mention.
//!
//! The differential tests (`src/shared/workspaceindex.native.test.ts`)
//! hold it to the TypeScript build on the same entries.

use napi::bindgen_prelude::{Uint32Array, Uint8Array};
use napi_derive::napi;
use rayon::prelude::*;
use rustc_hash::FxHashMap as HashMap;
use std::sync::{Mutex, OnceLock};

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Target {
    Page(u32),
    File(u32, Option<u32>),
    Wiki(Option<u32>, u32),
    Mention(Vec<u32>),
}

#[derive(Clone, Debug, Default)]
pub(crate) struct Page {
    pub id: u32,
    pub title: u32,
    pub headings: Vec<u32>,
    /// Links, embeds, mentions.
    pub groups: [Vec<Target>; 3],
}

#[derive(Clone, Debug, Default)]
pub(crate) struct Note {
    pub path: Option<u32>,
    pub names: Vec<u32>,
    pub pages: Vec<Page>,
}

#[derive(Default)]
pub(crate) struct Interner {
    ids: HashMap<Box<str>, u32>,
    count: u32,
}

impl Interner {
    pub fn intern(&mut self, s: &str) -> u32 {
        if let Some(&id) = self.ids.get(s) {
            return id;
        }
        let id = self.count;
        self.count += 1;
        self.ids.insert(s.into(), id);
        id
    }
    pub fn get(&self, s: &str) -> Option<u32> {
        self.ids.get(s).copied()
    }
}

/// The lookups of the last build, kept for `kb_resolve`.
#[derive(Default)]
pub(crate) struct Lookups {
    /// Global page number → (note slot, page index).
    pub page_at: Vec<(u32, u32)>,
    pub by_path: HashMap<u32, u32>,
    pub by_name: HashMap<u32, Vec<u32>>,
    pub by_title: HashMap<u32, Vec<u32>>,
    pub own_id: HashMap<u64, u32>,
    pub own_title: HashMap<u64, u32>,
    pub own_heading: HashMap<u64, u32>,
    /// Slot → its first page's number (through `own_id`), when it has pages.
    pub first: HashMap<u32, u32>,
}

#[derive(Default)]
pub(crate) struct Kb {
    pub strings: Interner,
    pub notes: Vec<Option<Note>>,
    pub lookups: Lookups,
    pub generation: u32,
}

fn kb() -> &'static Mutex<Kb> {
    static KB: OnceLock<Mutex<Kb>> = OnceLock::new();
    KB.get_or_init(|| Mutex::new(Kb::default()))
}

const fn key(slot: u32, s: u32) -> u64 {
    ((slot as u64) << 32) | s as u64
}

impl Lookups {
    pub fn build(notes: &[Option<Note>], order: &[u32]) -> Lookups {
        let mut l = Lookups::default();
        for &slot in order {
            let Some(note) = notes.get(slot as usize).and_then(|n| n.as_ref()) else { continue };
            if let Some(path) = note.path {
                l.by_path.insert(path, slot);
            }
            for &name in &note.names {
                l.by_name.entry(name).or_default().push(slot);
            }
            for (p, page) in note.pages.iter().enumerate() {
                let g = l.page_at.len() as u32;
                l.page_at.push((slot, p as u32));
                l.own_id.insert(key(slot, page.id), g);
                l.own_title.entry(key(slot, page.title)).or_insert(g);
                l.by_title.entry(page.title).or_default().push(g);
                for &h in &page.headings {
                    l.own_heading.entry(key(slot, h)).or_insert(g);
                }
            }
        }
        for &slot in order {
            let Some(note) = notes.get(slot as usize).and_then(|n| n.as_ref()) else { continue };
            if let Some(first) = note.pages.first() {
                l.first.insert(slot, l.own_id[&key(slot, first.id)]);
            }
        }
        l
    }

    fn in_note(&self, slot: u32, page: u32) -> Option<u32> {
        self.own_title.get(&key(slot, page)).or_else(|| self.own_heading.get(&key(slot, page))).copied()
    }

    /// The page (global number) a link from note `from` goes to.
    pub fn resolve(&self, from: u32, to: &Target) -> Option<u32> {
        match to {
            Target::Page(id) => self.own_id.get(&key(from, *id)).copied(),
            Target::File(path, page) => {
                let slot = *self.by_path.get(path)?;
                page.and_then(|id| self.own_id.get(&key(slot, id)).copied()).or_else(|| self.first.get(&slot).copied())
            }
            Target::Wiki(Some(note), page) => {
                let notes = self.by_name.get(note)?;
                for &slot in notes {
                    if let Some(found) = self.in_note(slot, *page) {
                        return Some(found);
                    }
                }
                notes.first().and_then(|slot| self.first.get(slot).copied())
            }
            Target::Wiki(None, page) => {
                if let Some(here) = self.in_note(from, *page) {
                    return Some(here);
                }
                if let Some(&slot) = self.by_name.get(page).and_then(|notes| notes.iter().find(|&&s| s != from)) {
                    return self.first.get(&slot).copied();
                }
                self.by_title.get(page).and_then(|pages| pages.iter().find(|&&g| self.page_at[g as usize].0 != from)).copied()
            }
            Target::Mention(prefixes) => {
                for &prefix in prefixes {
                    if let Some(&g) = self.own_title.get(&key(from, prefix)) {
                        return Some(g);
                    }
                    if let Some(&g) = self.by_title.get(&prefix).and_then(|pages| pages.first()) {
                        return Some(g);
                    }
                }
                None
            }
        }
    }
}

pub(crate) struct Edges {
    pub from: Vec<u32>,
    pub to: Vec<u32>,
    /// 0 a link, 1 a mention.
    pub kind: Vec<u8>,
    pub unresolved: Vec<u32>,
}

/// Every edge, given each page's site (node id number, `site_of[g]`) and
/// how many sites there are. A site is the last page with its id.
pub(crate) fn edges(notes: &[Option<Note>], l: &Lookups, site_of: &[u32], sites: usize) -> Edges {
    let mut value = vec![u32::MAX; sites];
    for (g, &site) in site_of.iter().enumerate() {
        value[site as usize] = g as u32;
    }
    // Resolve on every core; join in site order.
    let resolved: Vec<(Vec<(u32, u8)>, u32)> = value
        .par_iter()
        .enumerate()
        .map(|(site, &g)| {
            let mut out = Vec::new();
            let mut missing = 0u32;
            if g == u32::MAX {
                return (out, missing);
            }
            let (slot, p) = l.page_at[g as usize];
            let page = &notes[slot as usize].as_ref().expect("a mirrored note").pages[p as usize];
            for (group, links) in page.groups.iter().enumerate() {
                let kind = if group == 2 { 1u8 } else { 0u8 };
                for link in links {
                    match l.resolve(slot, link) {
                        None => {
                            if !matches!(link, Target::Mention(_)) {
                                missing += 1;
                            }
                        }
                        Some(target) => {
                            let to = site_of[target as usize];
                            if to as usize != site {
                                out.push((to, kind));
                            }
                        }
                    }
                }
            }
            (out, missing)
        })
        .collect();
    let mut at: HashMap<u64, u32> = HashMap::default();
    let mut e = Edges { from: Vec::new(), to: Vec::new(), kind: Vec::new(), unresolved: Vec::with_capacity(sites) };
    for (site, (targets, missing)) in resolved.into_iter().enumerate() {
        e.unresolved.push(missing);
        for (to, kind) in targets {
            let k = key(site as u32, to);
            if let Some(&i) = at.get(&k) {
                if kind == 0 {
                    e.kind[i as usize] = 0;
                }
                continue;
            }
            at.insert(k, e.from.len() as u32);
            e.from.push(site as u32);
            e.to.push(to);
            e.kind.push(kind);
        }
    }
    e
}

/* ------------------------------------------------------------------ *
 * Reading the Bun side's encoding
 *
 * Per note, numbers: [nameCount, hasPath, pageCount, then per page:
 * headingCount, and per group (links, embeds, mentions): linkCount, then
 * per link its code (0 page, 1 file, 2 file#page, 3 wiki, 4 note#wiki,
 * 5 mention + prefix count)]. Strings, in the same order, NUL-separated:
 * path?, names, per page: id, title, headings, then each link's strings
 * (page: id; file: path [, page id]; wiki: [note,] page; mention: its
 * prefixes).
 * ------------------------------------------------------------------ */

pub(crate) struct Reader<'a, I: Iterator<Item = &'a str>> {
    pub nums: &'a [u32],
    pub at: usize,
    pub strs: I,
}

impl<'a, I: Iterator<Item = &'a str>> Reader<'a, I> {
    fn num(&mut self) -> Option<u32> {
        let n = *self.nums.get(self.at)?;
        self.at += 1;
        Some(n)
    }
    fn str(&mut self, strings: &mut Interner) -> Option<u32> {
        Some(strings.intern(self.strs.next()?))
    }
    pub fn note(&mut self, strings: &mut Interner) -> Option<Note> {
        let names = self.num()?;
        let has_path = self.num()?;
        let page_count = self.num()?;
        let mut note = Note::default();
        if has_path == 1 {
            note.path = Some(self.str(strings)?);
        }
        for _ in 0..names {
            note.names.push(self.str(strings)?);
        }
        for _ in 0..page_count {
            let headings = self.num()?;
            let mut page = Page { id: self.str(strings)?, title: self.str(strings)?, ..Page::default() };
            for _ in 0..headings {
                page.headings.push(self.str(strings)?);
            }
            for group in 0..3 {
                let count = self.num()?;
                for _ in 0..count {
                    let target = match self.num()? {
                        0 => Target::Page(self.str(strings)?),
                        1 => Target::File(self.str(strings)?, None),
                        2 => {
                            let path = self.str(strings)?;
                            Target::File(path, Some(self.str(strings)?))
                        }
                        3 => Target::Wiki(None, self.str(strings)?),
                        4 => {
                            let note = self.str(strings)?;
                            Target::Wiki(Some(note), self.str(strings)?)
                        }
                        5 => {
                            let n = self.num()?;
                            let mut prefixes = Vec::with_capacity(n as usize);
                            for _ in 0..n {
                                prefixes.push(self.str(strings)?);
                            }
                            Target::Mention(prefixes)
                        }
                        _ => return None,
                    };
                    page.groups[group].push(target);
                }
            }
            note.pages.push(page);
        }
        Some(note)
    }
}

/* ------------------------------------------------------------------ *
 * Exports
 * ------------------------------------------------------------------ */

/// Puts notes into the mirror (replacing what a slot held): `slots[i]`
/// gets the i-th note of the encoding. False (and nothing kept from the
/// call's broken note on) when the encoding does not read.
#[napi]
pub fn kb_upsert(slots: Uint32Array, nums: Uint32Array, strings: String) -> bool {
    let mut kb = kb().lock().expect("the knowledge base");
    let kb = &mut *kb;
    let mut reader = Reader { nums: &nums, at: 0, strs: strings.split('\0') };
    for &slot in slots.iter() {
        let Some(note) = reader.note(&mut kb.strings) else { return false };
        let slot = slot as usize;
        if kb.notes.len() <= slot {
            kb.notes.resize(slot + 1, None);
        }
        kb.notes[slot] = Some(note);
    }
    // What `kb_resolve` answers from is no longer what the mirror holds.
    kb.generation += 1;
    reader.at == nums.len() && reader.strs.next().map_or(true, |rest| rest.is_empty()) && reader.strs.next().is_none()
}

/// Takes notes out of the mirror.
#[napi]
pub fn kb_remove(slots: Uint32Array) {
    let mut kb = kb().lock().expect("the knowledge base");
    kb.generation += 1;
    for &slot in slots.iter() {
        if let Some(note) = kb.notes.get_mut(slot as usize) {
            *note = None;
        }
    }
}

/// Empties the mirror (tests).
#[napi]
pub fn kb_clear() {
    let mut kb = kb().lock().expect("the knowledge base");
    let generation = kb.generation + 1;
    *kb = Kb { generation, ..Kb::default() };
}

#[napi(object)]
pub struct KbEdges {
    pub from: Uint32Array,
    pub to: Uint32Array,
    pub kind: Uint8Array,
    /// Per site: its links whose target was not found.
    pub unresolved: Uint32Array,
    /// Which build this is, for `kb_resolve`.
    pub generation: u32,
}

/// Resolves every link of the notes `order` names (in that order), whose
/// pages, in turn, are sites `site_of[..]` of `sites`.
#[napi]
pub fn kb_build(order: Uint32Array, site_of: Uint32Array, sites: u32) -> Option<KbEdges> {
    let mut kb = kb().lock().expect("the knowledge base");
    let lookups = Lookups::build(&kb.notes, &order);
    if lookups.page_at.len() != site_of.len() || site_of.iter().any(|&s| s >= sites) {
        return None;
    }
    let e = edges(&kb.notes, &lookups, &site_of, sites as usize);
    kb.lookups = lookups;
    kb.generation += 1;
    Some(KbEdges { from: e.from.into(), to: e.to.into(), kind: e.kind.into(), unresolved: e.unresolved.into(), generation: kb.generation })
}

/// Where a link from note `slot` goes, by the last build: its global
/// page number, -1 for nowhere, -2 when the build is not `generation`
/// or the target does not read. The target is encoded like one link
/// (`nums`: its code [, prefix count]; `strings`: its strings).
#[napi]
pub fn kb_resolve(generation: u32, slot: u32, nums: Uint32Array, strings: String) -> i64 {
    let mut kb = kb().lock().expect("the knowledge base");
    if kb.generation != generation {
        return -2;
    }
    let kb = &mut *kb;
    let mut parts = strings.split('\0');
    let mut next = |strings: &Interner| parts.next().map(|s| strings.get(s));
    // A string the mirror never saw matches nothing: u32::MAX stands for it.
    let mut s = |strings: &Interner| next(strings).map(|id| id.unwrap_or(u32::MAX));
    let target = match nums.first() {
        Some(0) => s(&kb.strings).map(Target::Page),
        Some(1) => s(&kb.strings).map(|p| Target::File(p, None)),
        Some(2) => s(&kb.strings).and_then(|p| s(&kb.strings).map(|id| Target::File(p, Some(id)))),
        Some(3) => s(&kb.strings).map(|p| Target::Wiki(None, p)),
        Some(4) => s(&kb.strings).and_then(|n| s(&kb.strings).map(|p| Target::Wiki(Some(n), p))),
        Some(5) => {
            let n = nums.get(1).copied().unwrap_or(0);
            let mut prefixes = Vec::new();
            for _ in 0..n {
                match s(&kb.strings) {
                    Some(p) => prefixes.push(p),
                    None => return -2,
                }
            }
            Some(Target::Mention(prefixes))
        }
        _ => None,
    };
    match target {
        None => -2,
        Some(target) => kb.lookups.resolve(slot, &target).map_or(-1, |g| g as i64),
    }
}
