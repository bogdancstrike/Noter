//! The knowledge base's link resolution (`buildWorkspace` in
//! `src/shared/workspaceindex.ts`), for the library (rpc/library): a
//! mirror of every note's link facts, updated one note at a time, so a
//! rebuild never reads the vault again; `edges` resolves every link into
//! the deduplicated page → page edges.
//!
//! The caller (rpc/library/workspace.rs) does what must match the view's
//! TypeScript to the letter first: trimming and lower-casing keys,
//! normalizing paths, cutting an @mention into its title prefixes,
//! ordering notes (`localeCompare`) and numbering pages by node id. Every
//! string is interned, so resolution is integer hashing only.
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
//! Its unit tests are kb_tests.rs.

use rayon::prelude::*;
use rustc_hash::FxHashMap as HashMap;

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

