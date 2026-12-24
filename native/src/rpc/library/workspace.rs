//! The resolved workspace and the questions asked of it, ported from
//! src/shared/workspaceindex.ts (`buildWorkspace`, `compactOf`,
//! `scopePages`, `workspaceGraph`, `occurrences`), src/shared/
//! workspacequery.ts (`pageFacts`, `textSearch`, `blockSnippet`) and the
//! former TypeScript handlers, to the letter: the same pages,
//! edges, nodes, orders and snippets.
//!
//! Links are resolved by kb.rs (`Lookups`, `edges`) over the store's link
//! mirror; what pages say (related pages, unlinked mentions) by kbtext.rs
//! over the search store's units.

use super::model::{block_node_id, lower, mention_prefixes, note_group_id, num, page_node_id, same_note, tag_node_id, LinkRef, NoteEntry, NoteKey, TargetRef};
use super::store::{lookup_target, Store};
use crate::kb;
use crate::markdown::js::{is_ws, trim};
use crate::rpc::collate::locale_compare;
use rustc_hash::{FxHashMap as HashMap, FxHashSet as HashSet};
use serde_json::{json, Map, Value};
use std::sync::Arc;

/// A page of the workspace (`PageSite`): its node id, its note (an index into `entries`), the
/// page's place in the note, and its place in reading order.
#[derive(Clone)]
pub struct Site {
    pub id: String,
    pub entry: usize,
    pub page: usize,
    pub order: u32,
}

pub struct Workspace {
    /// Sorted (`sortEntries`), with their search slots and link slots.
    pub entries: Vec<Arc<NoteEntry>>,
    pub slots: Vec<u32>,
    pub kbs: Vec<u32>,
    /// Every page in reading order (`all`).
    pub all: Vec<Site>,
    /// Site number → its site (the last page with its node id), and node id → site number.
    pub sites: Vec<Site>,
    pub index: HashMap<String, u32>,
    pub(crate) lookups: kb::Lookups,
    /// Link slot → the entry's index.
    pub entry_of_kb: HashMap<u32, usize>,
    pub from: Vec<u32>,
    pub to: Vec<u32>,
    pub kind: Vec<u8>,
    pub start: Vec<u32>,
    pub adj: Vec<u32>,
}

/// What pages say (kbtext.rs), numbered as the workspace's sites.
pub struct Content {
    pub pages: usize,
    pub rel_from: Vec<u32>,
    pub rel_to: Vec<u32>,
    pub rel_score: Vec<u32>,
    pub men_from: Vec<u32>,
    pub men_to: Vec<u32>,
    pub men_count: Vec<u32>,
}

const SCALE: f64 = 4096.0;

/// `similarity`.
pub fn similarity(score: u32) -> f64 {
    score as f64 / (SCALE * SCALE)
}

impl Workspace {
    /// `buildWorkspace` over the store's entries.
    pub fn build(store: &Store) -> Workspace {
        let mut listed = store.entries();
        // `sortEntries`: by path (none last), then title.
        listed.sort_by(|a, b| {
            let pa = a.0.path.as_deref().unwrap_or("\u{FFFF}");
            let pb = b.0.path.as_deref().unwrap_or("\u{FFFF}");
            locale_compare(pa, pb).then_with(|| locale_compare(&a.0.title, &b.0.title))
        });
        let mut entries = Vec::with_capacity(listed.len());
        let mut slots = Vec::with_capacity(listed.len());
        let mut kbs = Vec::with_capacity(listed.len());
        for (entry, slot, kb) in listed {
            entries.push(entry);
            slots.push(slot);
            kbs.push(kb);
        }
        let mut all: Vec<Site> = Vec::new();
        let mut index: HashMap<String, u32> = HashMap::default();
        let mut ids: Vec<String> = Vec::new();
        let mut last: Vec<usize> = Vec::new();
        let mut site_of: Vec<u32> = Vec::new();
        for (e, entry) in entries.iter().enumerate() {
            for (p, page) in entry.pages.iter().enumerate() {
                let id = page_node_id(&entry.note, &page.page_id());
                let order = all.len() as u32;
                let k = match index.get(&id) {
                    Some(&k) => k,
                    None => {
                        let k = ids.len() as u32;
                        index.insert(id.clone(), k);
                        ids.push(id.clone());
                        last.push(0);
                        k
                    }
                };
                last[k as usize] = all.len();
                site_of.push(k);
                all.push(Site { id, entry: e, page: p, order });
            }
        }
        let sites: Vec<Site> = last.iter().map(|&g| all[g].clone()).collect();
        let lookups = kb::Lookups::build(&store.links.notes, &kbs);
        let edges = kb::edges(&store.links.notes, &lookups, &site_of, sites.len());
        let n = sites.len();
        let m = edges.from.len();
        let mut start = vec![0u32; n + 1];
        for i in 0..m {
            start[edges.from[i] as usize + 1] += 1;
            start[edges.to[i] as usize + 1] += 1;
        }
        for s in 0..n {
            start[s + 1] += start[s];
        }
        let mut fill: Vec<u32> = start[..n].to_vec();
        let mut adj = vec![0u32; 2 * m];
        for i in 0..m {
            let (a, b) = (edges.from[i] as usize, edges.to[i] as usize);
            adj[fill[a] as usize] = b as u32;
            fill[a] += 1;
            adj[fill[b] as usize] = a as u32;
            fill[b] += 1;
        }
        let entry_of_kb = kbs.iter().enumerate().map(|(e, &kb)| (kb, e)).collect();
        Workspace { entries, slots, kbs, all, sites, index, lookups, entry_of_kb, from: edges.from, to: edges.to, kind: edges.kind, start, adj }
    }

    /// `ws.resolve(from, to)`: the page (in reading order) a link from note `from` goes to.
    pub fn resolve(&self, store: &Store, from: usize, to: TargetRef<'_>) -> Option<&Site> {
        let target = lookup_target(to, &store.links.strings);
        let g = self.lookups.resolve(self.kbs[from], &target)?;
        self.all.get(g as usize)
    }

    pub fn entry(&self, site: &Site) -> &NoteEntry {
        &self.entries[site.entry]
    }

    pub fn page<'a>(&'a self, site: &Site) -> &'a super::model::PageEntry {
        &self.entries[site.entry].pages[site.page]
    }

    /// `ws.pages.get(id)`.
    pub fn site(&self, id: &str) -> Option<&Site> {
        self.index.get(id).map(|&k| &self.sites[k as usize])
    }
}

/// The store's workspace, built when something changed.
pub fn current(store: &mut Store) -> Arc<Workspace> {
    if let Some(ws) = &store.built {
        return ws.clone();
    }
    let ws = Arc::new(Workspace::build(store));
    store.built = Some(ws.clone());
    store.content = None;
    ws
}

/// `relations`: what pages say, found once per workspace.
pub fn relations<'a>(store: &'a mut Store, ws: &Workspace) -> &'a Content {
    if store.content.is_none() {
        let slots: Vec<u32> = ws.sites.iter().map(|site| ws.slots[site.entry]).collect();
        let ids: Vec<&str> = ws.sites.iter().map(|site| ws.page(site).page_id()).collect();
        let titles: Vec<&str> = ws.sites.iter().map(|site| ws.page(site).title()).collect();
        let content = match store.search.content_relations(&slots, &ids, &titles, &ws.from, &ws.to) {
            Some((r, _)) => Content {
                pages: slots.len(),
                rel_from: r.rel_from.clone(),
                rel_to: r.rel_to.clone(),
                rel_score: r.rel_score.clone(),
                men_from: r.men_from.clone(),
                men_to: r.men_to.clone(),
                men_count: r.men_count.clone(),
            },
            None => Content { pages: slots.len(), rel_from: vec![], rel_to: vec![], rel_score: vec![], men_from: vec![], men_to: vec![], men_count: vec![] },
        };
        store.content = Some(content);
    }
    store.content.as_ref().expect("just found")
}

/* ------------------------------------------------------------------ *
 * Refs and scope
 * ------------------------------------------------------------------ */

/// An `ItemRef` as the scope reads it.
pub enum Ref {
    Folder(String),
    Tag(String),
    Note(NoteKey),
    Page(NoteKey, String),
    Block(NoteKey, String, String),
    Heading(NoteKey, String, String),
}

fn note_of(value: &Value) -> NoteKey {
    value.get("note").and_then(|note| serde_json::from_value(note.clone()).ok()).unwrap_or_default()
}

fn str_field(value: &Value, key: &str) -> String {
    value.get(key).and_then(Value::as_str).unwrap_or("").to_owned()
}

pub fn parse_refs(value: Option<&Value>) -> Vec<Ref> {
    let Some(Value::Array(items)) = value else { return Vec::new() };
    items
        .iter()
        .filter_map(|item| {
            Some(match item.get("kind")?.as_str()? {
                "folder" => Ref::Folder(str_field(item, "path")),
                "tag" => Ref::Tag(str_field(item, "name")),
                "note" => Ref::Note(note_of(item)),
                "page" => Ref::Page(note_of(item), str_field(item, "pageId")),
                "block" => Ref::Block(note_of(item), str_field(item, "pageId"), str_field(item, "blockId")),
                "heading" => Ref::Heading(note_of(item), str_field(item, "pageId"), str_field(item, "blockId")),
                _ => return None,
            })
        })
        .collect()
}

/// How many refs a list holds (a ref of an unknown kind counts: the list is not empty).
pub fn ref_count(value: Option<&Value>) -> usize {
    match value {
        Some(Value::Array(items)) => items.len(),
        _ => 0,
    }
}

fn under_folder(path: Option<&str>, folder: &str) -> bool {
    let Some(path) = path else { return false };
    let base = super::model::norm_path(folder);
    let base = base.trim_end_matches('/');
    super::model::norm_path(path).starts_with(&format!("{base}/"))
}

/// Whether a file no index knows (it could not be read) is one of `refs`, or in a folder of them.
pub fn in_refs(refs: &[Ref], path: &str) -> bool {
    refs.iter().any(|item| match item {
        Ref::Folder(folder) => under_folder(Some(path), folder),
        Ref::Note(note) => note.path.as_deref().is_some_and(|own| super::model::norm_path(own) == super::model::norm_path(path)),
        _ => false,
    })
}

fn subtree_ids(entry: &NoteEntry, page_id: &str) -> Vec<String> {
    let Some(at) = entry.pages.iter().position(|page| page.page_id() == page_id) else { return Vec::new() };
    let mut out = vec![entry.pages[at].page_id().to_owned()];
    let level = entry.pages[at].level;
    for page in &entry.pages[at + 1..] {
        if page.level <= level {
            break;
        }
        out.push(page.page_id().to_owned());
    }
    out
}

fn has_tag<'a>(mut tags: impl Iterator<Item = &'a str>, key: &str) -> bool {
    tags.any(|tag| {
        let own = tag.to_lowercase();
        own == key || own.starts_with(&format!("{key}/"))
    })
}

/// `scopePages`: the node ids of the pages a set of refs covers (no refs: every page).
pub fn scope_pages(ws: &Workspace, refs: &[Ref], any: bool) -> HashSet<String> {
    let mut out: HashSet<String> = HashSet::default();
    if !any {
        out.extend(ws.sites.iter().map(|site| site.id.clone()));
        return out;
    }
    for r in refs {
        match r {
            Ref::Folder(path) => {
                for entry in &ws.entries {
                    if under_folder(entry.path.as_deref(), path) {
                        out.extend(entry.pages.iter().map(|page| page_node_id(&entry.note, &page.page_id())));
                    }
                }
            }
            Ref::Tag(name) => {
                let key = name.strip_prefix('#').unwrap_or(name).to_lowercase();
                for site in &ws.sites {
                    if has_tag(ws.page(site).tags(), &key) {
                        out.insert(site.id.clone());
                    }
                }
            }
            Ref::Note(note) => {
                for entry in &ws.entries {
                    if same_note(&entry.note, note) {
                        out.extend(entry.pages.iter().map(|page| page_node_id(&entry.note, &page.page_id())));
                    }
                }
            }
            Ref::Page(note, page_id) | Ref::Block(note, page_id, _) | Ref::Heading(note, page_id, _) => {
                for entry in &ws.entries {
                    if !same_note(&entry.note, note) {
                        continue;
                    }
                    let mut page_id = page_id.clone();
                    if page_id.is_empty() && !matches!(r, Ref::Page(..)) {
                        let block = match r {
                            Ref::Block(_, _, b) | Ref::Heading(_, _, b) => b.as_str(),
                            _ => "",
                        };
                        page_id = entry.pages.iter().find(|page| page.headings().any(|h| h.block_id == block) || page.links().any(|l| l.block_id == block)).map_or(String::new(), |page| page.page_id().to_owned());
                    }
                    let ids = if matches!(r, Ref::Page(..)) { subtree_ids(entry, &page_id) } else if page_id.is_empty() { Vec::new() } else { vec![page_id] };
                    out.extend(ids.iter().map(|id| page_node_id(&entry.note, id)));
                }
            }
        }
    }
    out
}

/* ------------------------------------------------------------------ *
 * Snippets (`shared/search.ts` `snippetOf`, `snippetIn`)
 * ------------------------------------------------------------------ */

fn flat(units: &[u16]) -> String {
    let text = String::from_utf16_lossy(units);
    let mut out = String::with_capacity(text.len());
    let mut space = false;
    for ch in text.chars() {
        if is_ws(ch) {
            if !space {
                out.push(' ');
            }
            space = true;
        } else {
            out.push(ch);
            space = false;
        }
    }
    out
}

/// `snippetIn` on UTF-16 units: `piece` is the text from `base` on, `length` the whole text's.
pub fn snippet_in(piece: &[u16], base: usize, length: usize, start: usize, end: usize) -> Value {
    const ROOM: usize = 48;
    let space = b' ' as u16;
    let mut from = start.saturating_sub(ROOM);
    if from > 0 {
        let at = from.saturating_sub(base);
        if let Some(found) = piece.iter().skip(at).position(|&u| u == space).map(|k| k + at) {
            if found + base < start {
                from = found + base + 1;
            }
        }
    }
    let mut to = length.min(end + ROOM * 2);
    if to < length {
        // `lastIndexOf(" ", to - base)`.
        let limit = (to - base).min(piece.len().saturating_sub(1));
        if !piece.is_empty() {
            if let Some(found) = piece[..=limit].iter().rposition(|&u| u == space) {
                if found + base > end {
                    to = found + base;
                }
            }
        }
    }
    let slice = |a: usize, b: usize| -> &[u16] {
        let a = a.saturating_sub(base).min(piece.len());
        let b = b.saturating_sub(base).min(piece.len()).max(a);
        &piece[a..b]
    };
    json!({
        "before": format!("{}{}", if from > 0 { "…" } else { "" }, flat(slice(from, start))),
        "match": flat(slice(start, end)),
        "after": format!("{}{}", flat(slice(end, to)), if to < length { "…" } else { "" }),
    })
}

/// `snippetOf(text, [start, end])` (UTF-16 offsets).
pub fn snippet_of(text: &str, start: usize, end: usize) -> Value {
    let units: Vec<u16> = text.encode_utf16().collect();
    snippet_in(&units, 0, units.len(), start, end)
}

fn utf16_len(text: &str) -> usize {
    text.chars().map(char::len_utf16).sum()
}

fn fold(text: &str) -> String {
    let mut out = String::new();
    crate::searchstore::fold(text, &mut out);
    out
}

/// `blockSnippet`: the words around a block's first match of `text`, or None.
pub fn block_snippet(units: &[(&str, Option<&str>, &str, &str)], block_id: &str, text: &str) -> Option<Value> {
    let needle = fold(trim(text));
    let own: Vec<&&str> = units.iter().filter(|u| u.1 == Some(block_id)).map(|u| &u.3).collect();
    for unit in &own {
        let folded = fold(unit);
        if needle.is_empty() {
            continue;
        }
        if let Some(at) = folded.find(&needle) {
            if utf16_len(&folded) == utf16_len(unit) {
                let start = utf16_len(&folded[..at]);
                return Some(snippet_of(unit, start, start + utf16_len(&needle)));
            }
        }
    }
    own.first().map(|unit| snippet_of(unit, 0, 0))
}

/* ------------------------------------------------------------------ *
 * Occurrences
 * ------------------------------------------------------------------ */

pub struct Occurrence {
    pub note: NoteKey,
    pub page_id: String,
    pub block_id: String,
    pub text: String,
    pub kind: &'static str,
    pub item: Option<String>,
}

impl Occurrence {
    pub fn to_json(&self) -> Map<String, Value> {
        let mut out = Map::new();
        out.insert("note".into(), serde_json::to_value(&self.note).expect("a key serialises"));
        out.insert("pageId".into(), json!(self.page_id));
        out.insert("blockId".into(), json!(self.block_id));
        out.insert("text".into(), json!(self.text));
        out.insert("kind".into(), json!(self.kind));
        if let Some(item) = &self.item {
            out.insert("item".into(), json!(item));
        }
        out
    }
}

/// `[[target|alias]]` as written → its alias or target (`shownText`).
fn wiki_shown(text: &str) -> String {
    let Some(inner) = text.strip_prefix("[[").and_then(|t| t.strip_suffix("]]")) else { return text.to_owned() };
    let (target, alias) = match inner.find('|') {
        Some(at) => (&inner[..at], Some(&inner[at + 1..])),
        None => (inner, None),
    };
    if target.contains(']') || alias.is_some_and(|a| a.contains(']')) {
        return text.to_owned();
    }
    match alias {
        Some(alias) if !alias.is_empty() => alias.to_owned(),
        _ => target.to_owned(),
    }
}

/// `occurrences(entry, {note, pageId, title}, {workspace, units})`: where in note `e` of the
/// workspace a page is linked, mentioned or embedded, and with `units` where its title appears.
pub fn occurrences(ws: &Workspace, store: &Store, e: usize, target_note: &NoteKey, target_page: &str, title: Option<&str>, units: Option<&[(&str, Option<&str>, &str, &str)]>) -> Vec<Occurrence> {
    let entry = &ws.entries[e];
    let target_id = page_node_id(target_note, target_page);
    let local_id: Option<&str> = same_note(target_note, &entry.note).then_some(target_page);
    let title: String = match title {
        Some(title) => title.to_owned(),
        None => match ws.site(&target_id) {
            Some(site) => ws.page(site).title().to_owned(),
            None => local_id.and_then(|id| entry.pages.iter().find(|p| p.page_id() == id)).map_or(String::new(), |p| p.title().to_owned()),
        },
    };
    let wanted = lower(&title);
    let matches = |link: &LinkRef<'_>| -> bool {
        if let Some(site) = ws.resolve(store, e, link.to) {
            return site.id == target_id || (local_id.is_some() && same_note(&ws.entry(site).note, &entry.note) && Some(ws.page(site).page_id()) == local_id);
        }
        match link.to {
            TargetRef::Page { page_id } => Some(page_id) == local_id,
            TargetRef::Wiki { page, .. } => !wanted.is_empty() && lower(page) == wanted,
            TargetRef::Mention { text } => !wanted.is_empty() && mention_prefixes(text).iter().any(|p| lower(p) == wanted),
            TargetRef::File { .. } => false,
        }
    };
    let shown = |link: &LinkRef<'_>, kind: &str| -> String {
        if kind == "embed" {
            return String::new();
        }
        if let TargetRef::Mention { text } = link.to {
            return match mention_prefixes(text).into_iter().find(|p| lower(p) == wanted) {
                Some(prefix) => format!("@{prefix}"),
                None => link.text.to_owned(),
            };
        }
        wiki_shown(link.text)
    };
    let mut page_at: HashMap<&str, usize> = HashMap::default();
    let mut block_at: HashMap<&str, usize> = HashMap::default();
    for (at, page) in entry.pages.iter().enumerate() {
        page_at.insert(&page.page_id(), at);
        for (b, id) in page.block_ids().enumerate() {
            block_at.insert(id, b);
        }
    }
    let position = |page: &str, block: &str| page_at.get(page).copied().unwrap_or(0) as f64 * 1e6 + block_at.get(block).copied().unwrap_or(0) as f64;
    let mut found: Vec<(f64, Occurrence)> = Vec::new();
    let mut linked: HashSet<&str> = HashSet::default();
    for page in &entry.pages {
        for (group, kind) in [(0, "link"), (1, "mention"), (2, "embed")] {
            for link in page.group(group) {
                if !matches(&link) {
                    continue;
                }
                linked.insert(link.block_id);
                found.push((position(page.page_id(), link.block_id), Occurrence { note: entry.note.clone(), page_id: page.page_id().to_owned(), block_id: link.block_id.to_owned(), text: shown(&link, kind), kind, item: link.item.map(str::to_owned) }));
            }
        }
    }
    if let Some(units) = units {
        if utf16_len(&wanted) >= 3 {
            if let Ok(Some(matcher)) = crate::pattern::Matcher::new(trim(&title), false, true, false) {
                let mut seen: HashSet<&str> = HashSet::default();
                for &(page_id, block_id, _, text) in units {
                    let Some(block_id) = block_id.filter(|b| !b.is_empty()) else { continue };
                    if Some(page_id) == local_id || linked.contains(block_id) || seen.contains(block_id) {
                        continue;
                    }
                    let mut first: Option<(usize, usize)> = None;
                    // (Words, not a pattern: they are never given up on.)
                    let _ = matcher.find_each(text, 1, crate::pattern::Patience::for_note(), |s, t| first = Some((s, t)));
                    let Some((s, t)) = first else { continue };
                    seen.insert(block_id);
                    found.push((position(page_id, block_id), Occurrence { note: entry.note.clone(), page_id: page_id.to_owned(), block_id: block_id.to_owned(), text: text[s..t].to_owned(), kind: "text", item: None }));
                }
            }
        }
    }
    found.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    found.into_iter().map(|(_, o)| o).collect()
}

/* ------------------------------------------------------------------ *
 * The graph
 * ------------------------------------------------------------------ */

/// `tagAncestors`.
fn tag_ancestors(tag: &str) -> Vec<String> {
    let clean = crate::markdown::entry::normalize_tag(tag);
    let parts: Vec<&str> = clean.split('/').filter(|p| !p.is_empty()).collect();
    (0..parts.len()).map(|i| parts[..=i].join("/")).collect()
}

/// `tagParent`.
fn tag_parent(tag: &str) -> Option<String> {
    let clean = crate::markdown::entry::normalize_tag(tag);
    match clean.rfind('/') {
        Some(at) if at > 0 => Some(clean[..at].to_owned()),
        _ => None,
    }
}

/// JavaScript's default sort order (UTF-16 code units).
fn utf16_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

fn opt_bool(options: &Value, key: &str, fallback: bool) -> bool {
    match options.get(key) {
        None | Some(Value::Null) => fallback,
        Some(value) => truthy(value),
    }
}

/// JavaScript truthiness of a JSON value.
pub fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// The graph's answer written as JSON text straight (no `Value` tree): the same bytes
/// `serde_json` gives for the objects `workspaceGraph` makes, keys in their order.
struct Out {
    buf: Vec<u8>,
    first: bool,
}

impl Out {
    fn new() -> Out {
        Out { buf: Vec::new(), first: true }
    }

    /// Starts the next item of the list being written.
    fn item(&mut self) -> &mut Vec<u8> {
        if !self.first {
            self.buf.push(b',');
        }
        self.first = false;
        &mut self.buf
    }
}

/// A string as JSON (quoted, escaped as `serde_json` escapes).
fn quoted(text: &str) -> String {
    serde_json::to_string(text).expect("a string serialises")
}

fn put_str(out: &mut Vec<u8>, text: &str) {
    serde_json::to_writer(&mut *out, text).expect("a string serialises");
}

fn put_raw(out: &mut Vec<u8>, raw: &str) {
    out.extend_from_slice(raw.as_bytes());
}

/// `num`'s JSON.
fn put_num(out: &mut Vec<u8>, n: f64) {
    serde_json::to_writer(&mut *out, &num(n)).expect("a number serialises");
}

fn put_int(out: &mut Vec<u8>, n: usize) {
    serde_json::to_writer(&mut *out, &n).expect("a number serialises");
}

fn put_bool(out: &mut Vec<u8>, b: bool) {
    put_raw(out, if b { "true" } else { "false" });
}

/// `{"from":…,"to":…,"kind":"…"` (the caller closes it), ends already JSON.
fn put_edge<'a>(edges: &'a mut Out, from: &str, to: &str, kind: &str) -> &'a mut Vec<u8> {
    let out = edges.item();
    put_raw(out, "{\"from\":");
    put_raw(out, from);
    put_raw(out, ",\"to\":");
    put_raw(out, to);
    put_raw(out, ",\"kind\":\"");
    put_raw(out, kind);
    out.push(b'"');
    out
}

/// What a page node lends the nodes of its blocks.
struct PageNode {
    level: f64,
    order: f64,
    seed: bool,
}

/// `workspaceGraph`, as JSON text.
pub fn graph(store: &mut Store, ws: &Workspace, options: &Value) -> String {
    let mode = options.get("mode").and_then(Value::as_str).unwrap_or("links");
    let depth = options.get("depth").and_then(Value::as_f64).unwrap_or(0.0).floor().clamp(0.0, 5.0) as usize;
    let with_tags = opt_bool(options, "tags", true);
    let with_tree = opt_bool(options, "tree", true);
    let max_nodes = options.get("maxNodes").and_then(Value::as_f64).unwrap_or(5000.0).max(1.0) as usize;
    let blocks = opt_bool(options, "blocks", false);
    let want_related = opt_bool(options, "related", false);
    let want_unlinked = opt_bool(options, "unlinked", false);

    let n = ws.sites.len();
    let any = ref_count(options.get("refs")) > 0;
    let seeds = any.then(|| scope_pages(ws, &parse_refs(options.get("refs")), true));
    let mut reach = vec![-1i32; n];
    let mut frontier: Vec<usize> = Vec::new();
    match &seeds {
        Some(seeds) => {
            // In the order the scope found them does not matter: the result is sorted below.
            let mut ks: Vec<usize> = seeds.iter().filter_map(|id| ws.index.get(id).map(|&k| k as usize)).collect();
            ks.sort_unstable();
            for k in ks {
                if reach[k] < 0 {
                    reach[k] = 0;
                    frontier.push(k);
                }
            }
        }
        None => {
            for (k, r) in reach.iter_mut().enumerate() {
                *r = 0;
                frontier.push(k);
            }
        }
    }
    let mut reached = frontier.clone();
    let mut step = 1;
    while step <= depth && !frontier.is_empty() {
        let mut next = Vec::new();
        for &k in &frontier {
            for a in ws.start[k]..ws.start[k + 1] {
                let other = ws.adj[a as usize] as usize;
                if reach[other] >= 0 {
                    continue;
                }
                reach[other] = step as i32;
                next.push(other);
                reached.push(other);
            }
        }
        frontier = next;
        step += 1;
    }
    let order_of = |k: usize| ws.sites[k].order;
    let mut kept_sites = reached;
    if kept_sites.len() > max_nodes {
        kept_sites.sort_by(|&a, &b| reach[a].cmp(&reach[b]).then(order_of(a).cmp(&order_of(b))));
    }
    let truncated = kept_sites.len().saturating_sub(max_nodes);
    kept_sites.truncate(max_nodes);
    kept_sites.sort_by_key(|&k| order_of(k));
    let keep: HashSet<&str> = kept_sites.iter().map(|&k| ws.sites[k].id.as_str()).collect();
    let mut keep_site = vec![false; n];
    // Each kept page's node id as JSON, written once.
    let mut ids: Vec<String> = vec![String::new(); n];
    for &k in &kept_sites {
        keep_site[k] = true;
        ids[k] = quoted(&ws.sites[k].id);
    }

    let mut edges = Out::new();
    let mut degree = vec![0u32; n];
    for i in 0..ws.from.len() {
        let (f, t) = (ws.from[i] as usize, ws.to[i] as usize);
        if !keep_site[f] || !keep_site[t] {
            continue;
        }
        put_edge(&mut edges, &ids[f], &ids[t], if ws.kind[i] != 0 { "mention" } else { "link" }).push(b'}');
        degree[f] += 1;
        degree[t] += 1;
    }
    if want_related || want_unlinked {
        let content = relations(store, ws);
        if content.pages == n {
            if want_related {
                let mut seen: HashSet<(u32, u32)> = HashSet::default();
                for i in 0..content.rel_from.len() {
                    let (f, t) = (content.rel_from[i], content.rel_to[i]);
                    if !keep_site[f as usize] || !keep_site[t as usize] {
                        continue;
                    }
                    if !seen.insert((f.min(t), f.max(t))) {
                        continue;
                    }
                    let weight = (similarity(content.rel_score[i]) * 1000.0).round() / 1000.0;
                    let out = put_edge(&mut edges, &ids[f as usize], &ids[t as usize], "related");
                    put_raw(out, ",\"weight\":");
                    serde_json::to_writer(&mut *out, &json!(weight)).expect("a number serialises");
                    out.push(b'}');
                }
            }
            if want_unlinked {
                for i in 0..content.men_from.len() {
                    let (f, t) = (content.men_from[i] as usize, content.men_to[i] as usize);
                    if keep_site[f] && keep_site[t] {
                        let out = put_edge(&mut edges, &ids[f], &ids[t], "unlinked");
                        put_raw(out, ",\"weight\":");
                        put_int(out, content.men_count[i] as usize);
                        out.push(b'}');
                    }
                }
            }
        }
    }
    if with_tree {
        for &k in &kept_sites {
            let site = &ws.sites[k];
            if let Some(parent) = ws.page(site).parent_id() {
                let parent = page_node_id(&ws.entry(site).note, parent);
                if keep.contains(parent.as_str()) {
                    put_edge(&mut edges, &quoted(&parent), &ids[k], "tree").push(b'}');
                }
            }
        }
    }

    let any_dated = kept_sites.iter().any(|&k| ws.page(&ws.sites[k]).created_from_property);
    let tag_modes = mode == "tags" || mode == "tagtree";
    let mut nodes = Out::new();
    let mut projects = Out::new();
    let mut project_seen: HashSet<usize> = HashSet::default();
    // Each kept entry's note key and group id as JSON, written once.
    let mut notes: HashMap<usize, (String, String, String)> = HashMap::default();
    let mut node_order: Vec<f64> = vec![f64::INFINITY; n];
    let mut page_nodes: Vec<PageNode> = Vec::with_capacity(kept_sites.len());
    for &k in &kept_sites {
        let site = &ws.sites[k];
        let entry = ws.entry(site);
        let page = ws.page(site);
        let (note, group, _) = notes.entry(site.entry).or_insert_with(|| {
            let group = note_group_id(&entry.note);
            (serde_json::to_string(&entry.note).expect("a key serialises"), quoted(&group), group)
        });
        if project_seen.insert(site.entry) {
            let out = projects.item();
            put_raw(out, "{\"id\":");
            put_raw(out, group);
            put_raw(out, ",\"title\":");
            put_str(out, &entry.title);
            put_raw(out, ",\"note\":");
            put_raw(out, note);
            out.push(b'}');
        }
        let time = if page.created_from_property { super::model::day_time(page.created()) } else { f64::NAN };
        let order = if any_dated { if time.is_finite() { time } else { 8.64e15 + site.order as f64 } } else { site.order as f64 };
        node_order[k] = order;
        let seed = seeds.as_ref().map_or(true, |s| s.contains(&site.id));
        let out = nodes.item();
        put_raw(out, "{\"id\":");
        put_raw(out, &ids[k]);
        put_raw(out, ",\"title\":");
        put_str(out, page.title());
        put_raw(out, ",\"level\":");
        put_num(out, page.level);
        put_raw(out, ",\"degree\":");
        put_int(out, degree[k] as usize);
        put_raw(out, ",\"kind\":\"page\",\"ref\":{\"kind\":\"page\",\"note\":");
        put_raw(out, note);
        put_raw(out, ",\"pageId\":");
        put_str(out, page.page_id());
        put_raw(out, "},\"project\":");
        put_raw(out, group);
        put_raw(out, ",\"subject\":{\"title\":");
        put_str(out, page.title());
        put_raw(out, ",\"path\":[");
        for part in page.trail() {
            put_str(out, part);
            out.push(b',');
        }
        put_str(out, page.title());
        put_raw(out, "],\"tags\":[");
        for (i, tag) in page.tags().enumerate() {
            if i > 0 {
                out.push(b',');
            }
            put_str(out, tag);
        }
        put_raw(out, "]},\"orphan\":");
        put_bool(out, if tag_modes { !page.has_tags() } else { ws.start[k + 1] == ws.start[k] });
        put_raw(out, ",\"order\":");
        put_num(out, order);
        put_raw(out, ",\"pages\":[],\"tagName\":\"\",\"parent\":");
        match page.parent_id() {
            Some(parent) => put_str(out, &page_node_id(&entry.note, parent)),
            None => put_raw(out, "null"),
        }
        put_raw(out, ",\"tags\":[");
        for (i, tag) in page.tags().enumerate() {
            if i > 0 {
                out.push(b',');
            }
            put_str(out, &tag.to_lowercase());
        }
        put_raw(out, "],\"seed\":");
        put_bool(out, seed);
        put_raw(out, ",\"noteTitle\":");
        put_str(out, &entry.title);
        out.push(b'}');
        // `node["level"].as_f64()` of `num(level)`: a level JSON cannot carry reads as 0.
        page_nodes.push(PageNode { level: if page.level.is_finite() { page.level } else { 0.0 }, order, seed });
    }
    let page_count = kept_sites.len();
    let mut tag_count = 0;

    if with_tags {
        let mut names: HashMap<String, String> = HashMap::default();
        // Pages under each tag (site numbers, first seen first), and each tag's key and ancestors, worked out once a tag.
        let mut under: HashMap<String, (Vec<usize>, HashSet<usize>)> = HashMap::default();
        let mut known: HashMap<&str, (String, Vec<(String, String)>)> = HashMap::default();
        for &k in &kept_sites {
            let site = &ws.sites[k];
            for tag in ws.page(site).tags() {
                let (node, ancestors) = known.entry(tag).or_insert_with(|| (quoted(&tag_node_id(&tag.to_lowercase())), tag_ancestors(tag).into_iter().map(|a| (a.to_lowercase(), a)).collect()));
                put_edge(&mut edges, node, &ids[k], "tag").push(b'}');
                for (ancestor_key, ancestor) in ancestors.iter() {
                    if !names.contains_key(ancestor_key) {
                        names.insert(ancestor_key.clone(), ancestor.clone());
                    }
                    let list = under.entry(ancestor_key.clone()).or_default();
                    if list.1.insert(k) {
                        list.0.push(k);
                    }
                }
            }
        }
        let mut keys: Vec<&String> = names.keys().collect();
        keys.sort_by(|a, b| utf16_cmp(a, b));
        for key in keys {
            let name = &names[key];
            let id = quoted(&tag_node_id(key));
            if let Some(parent) = tag_parent(name) {
                if names.contains_key(&parent.to_lowercase()) {
                    put_edge(&mut edges, &quoted(&tag_node_id(&parent.to_lowercase())), &id, "tagtree").push(b'}');
                }
            }
            let pages_under: &[usize] = under.get(key).map_or(&[], |u| u.0.as_slice());
            let order = pages_under.iter().fold(f64::INFINITY, |min, &k| min.min(node_order[k]));
            let title = quoted(&format!("#{name}"));
            let out = nodes.item();
            put_raw(out, "{\"id\":");
            put_raw(out, &id);
            put_raw(out, ",\"title\":");
            put_raw(out, &title);
            put_raw(out, ",\"level\":0,\"degree\":");
            put_int(out, pages_under.len());
            put_raw(out, ",\"kind\":\"tag\",\"ref\":{\"kind\":\"tag\",\"name\":");
            put_str(out, name);
            put_raw(out, "},\"project\":\"\",\"subject\":null,\"orphan\":false,\"order\":");
            if order.is_finite() {
                put_num(out, order);
            } else {
                put_raw(out, "null");
            }
            put_raw(out, ",\"pages\":[");
            for (i, &k) in pages_under.iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                put_raw(out, &ids[k]);
            }
            put_raw(out, "],\"tagName\":");
            put_raw(out, &title);
            put_raw(out, ",\"parent\":null,\"tags\":[],\"seed\":false,\"noteTitle\":\"\"}");
            tag_count += 1;
        }
    }

    if blocks {
        for (i, &k) in kept_sites.iter().enumerate() {
            let site = &ws.sites[k];
            let entry = ws.entry(site);
            let page = ws.page(site);
            let lent = &page_nodes[i];
            let (note, _, project) = &notes[&site.entry];
            for feature in page.features() {
                let node_id = quoted(&block_node_id(&entry.note, page.page_id(), feature.block_id));
                let mut targets: Vec<(usize, &'static str)> = Vec::new();
                for (group, kind) in [(0, "link"), (1, "mention")] {
                    for link in page.group(group) {
                        if link.block_id != feature.block_id || link.item.is_none() {
                            continue;
                        }
                        let Some(target) = ws.resolve(store, site.entry, link.to) else { continue };
                        if !keep.contains(target.id.as_str()) || target.id == site.id {
                            continue;
                        }
                        let to = ws.index[&target.id] as usize;
                        match targets.iter_mut().find(|(id, _)| *id == to) {
                            Some(known) => {
                                if known.1 != "link" {
                                    known.1 = kind;
                                }
                            }
                            None => targets.push((to, kind)),
                        }
                    }
                }
                let out = nodes.item();
                put_raw(out, "{\"id\":");
                put_raw(out, &node_id);
                put_raw(out, ",\"title\":");
                put_str(out, feature.title);
                put_raw(out, ",\"level\":");
                put_num(out, lent.level + 1.0);
                put_raw(out, ",\"degree\":");
                put_int(out, targets.len());
                put_raw(out, ",\"kind\":\"block\",\"ref\":{\"kind\":\"block\",\"note\":");
                put_raw(out, note);
                put_raw(out, ",\"pageId\":");
                put_str(out, page.page_id());
                put_raw(out, ",\"blockId\":");
                put_str(out, feature.block_id);
                put_raw(out, "},\"feature\":{\"kind\":");
                put_str(out, feature.kind);
                put_raw(out, ",\"items\":");
                put_num(out, feature.items);
                put_raw(out, "},\"project\":");
                put_str(out, project);
                put_raw(out, ",\"subject\":null,\"orphan\":false,\"order\":");
                put_num(out, lent.order);
                put_raw(out, ",\"pages\":[],\"tagName\":\"\",\"parent\":");
                put_raw(out, &ids[k]);
                put_raw(out, ",\"tags\":[],\"seed\":");
                put_bool(out, lent.seed);
                put_raw(out, ",\"noteTitle\":");
                put_str(out, &entry.title);
                out.push(b'}');
                put_edge(&mut edges, &ids[k], &node_id, "item").push(b'}');
                for (to, kind) in targets {
                    put_edge(&mut edges, &node_id, &ids[to], kind).push(b'}');
                }
            }
        }
    }
    let mut out: Vec<u8> = Vec::with_capacity(nodes.buf.len() + edges.buf.len() + projects.buf.len() + 128);
    put_raw(&mut out, "{\"nodes\":[");
    out.extend_from_slice(&nodes.buf);
    put_raw(&mut out, "],\"edges\":[");
    out.extend_from_slice(&edges.buf);
    put_raw(&mut out, "],\"projects\":[");
    out.extend_from_slice(&projects.buf);
    put_raw(&mut out, "],\"pageCount\":");
    put_int(&mut out, page_count);
    put_raw(&mut out, ",\"tagCount\":");
    put_int(&mut out, tag_count);
    put_raw(&mut out, ",\"truncated\":");
    put_int(&mut out, truncated);
    out.push(b'}');
    String::from_utf8(out).expect("JSON text is UTF-8")
}

/* ------------------------------------------------------------------ *
 * Page facts and text search
 * ------------------------------------------------------------------ */

/// `pageFacts`.
pub fn page_facts(ws: &Workspace, refs: Option<&Value>) -> Vec<Value> {
    let any = ref_count(refs) > 0;
    let scope = scope_pages(ws, &parse_refs(refs), any);
    let mut sites: Vec<&Site> = scope.iter().filter_map(|id| ws.site(id)).collect();
    sites.sort_by_key(|site| site.order);
    sites
        .into_iter()
        .map(|site| {
            let entry = ws.entry(site);
            let page = ws.page(site);
            json!({
                "id": site.id,
                "ref": { "kind": "page", "note": entry.note, "pageId": page.page_id() },
                "title": page.title(),
                "noteTitle": entry.title,
                "path": entry.path,
                "trail": page.trail().collect::<Vec<_>>(),
                "folder": page.folder,
            })
        })
        .collect()
}

/// `textSearchWords`.
pub fn text_search_words(query: &str) -> Vec<String> {
    fold(query).split(is_ws).filter(|w| !w.is_empty()).map(str::to_owned).collect()
}

struct TextHit {
    id: String,
    note: NoteKey,
    page_id: String,
    title: String,
    count: u32,
    block_id: Option<String>,
    snippet: Value,
}

/// `workspaceSearch` (`WorkspaceStore.textSearch`): the pages holding every word, most units first.
pub fn text_search(store: &Store, ws: &Workspace, cwd: &str, query: &str, scope: Option<&HashSet<String>>, limit: f64) -> Value {
    let wanted = text_search_words(query);
    if wanted.is_empty() {
        return json!({ "hits": [], "truncated": false });
    }
    let mut sources: Vec<(usize, u32)> = Vec::new();
    for (e, entry) in ws.entries.iter().enumerate() {
        if let Some((_, slot)) = store.note(&entry.note, cwd) {
            sources.push((e, slot));
        }
    }
    let mut hits: Vec<TextHit> = Vec::new();
    let mut at_id: HashMap<String, usize> = HashMap::default();
    let add = |e: usize, page_id: &str, count: u32, block_id: Option<String>, snippet: Value, hits: &mut Vec<TextHit>, at_id: &mut HashMap<String, usize>| {
        let entry = &ws.entries[e];
        let id = page_node_id(&entry.note, page_id);
        if let Some(&at) = at_id.get(&id) {
            hits[at].count += count;
            return;
        }
        let title = entry.pages.iter().rev().find(|p| p.page_id() == page_id).map_or(String::new(), |p| p.title().to_owned());
        at_id.insert(id.clone(), hits.len());
        hits.push(TextHit { id, note: entry.note.clone(), page_id: page_id.to_owned(), title, count, block_id, snippet });
    };
    let slots: Vec<u32> = sources.iter().map(|s| s.1).collect();
    let scopes: Option<Vec<Option<Vec<String>>>> = scope.map(|scope| sources.iter().map(|&(e, _)| Some(ws.entries[e].pages.iter().map(|p| p.page_id().to_owned()).filter(|id| scope.contains(&page_node_id(&ws.entries[e].note, id))).collect())).collect());
    match store.search.text_pages(&wanted, &slots, scopes.as_deref()) {
        Some(pages) => {
            for (place, page_id, count, block_id, piece, base, length, start, end) in pages {
                let piece: Vec<u16> = piece.encode_utf16().collect();
                let snippet = snippet_in(&piece, base as usize, length as usize, start as usize, end as usize);
                add(sources[place as usize].0, &page_id, count, block_id, snippet, &mut hits, &mut at_id);
            }
        }
        None => {
            // `addUnits`, unit by unit (words with characters the tables do not know).
            for &(e, slot) in &sources {
                let entry = &ws.entries[e];
                for (page_id, block_id, _, text) in store.search.units_of(slot) {
                    if scope.is_some_and(|scope| !scope.contains(&page_node_id(&entry.note, page_id))) {
                        continue;
                    }
                    let folded = fold(text);
                    if !wanted.iter().all(|w| folded.contains(w.as_str())) {
                        continue;
                    }
                    let id = page_node_id(&entry.note, page_id);
                    if let Some(&at) = at_id.get(&id) {
                        hits[at].count += 1;
                        continue;
                    }
                    let span = match folded.find(wanted[0].as_str()) {
                        Some(at) if utf16_len(&folded) == utf16_len(text) => {
                            let s = utf16_len(&folded[..at]);
                            (s, s + utf16_len(&wanted[0]))
                        }
                        _ => (0, 0),
                    };
                    add(e, page_id, 1, block_id.map(str::to_owned), snippet_of(text, span.0, span.1), &mut hits, &mut at_id);
                }
            }
        }
    }
    let most = limit.max(1.0);
    hits.sort_by(|a, b| b.count.cmp(&a.count));
    let truncated = hits.len() as f64 > most;
    let shown: Vec<Value> = hits
        .into_iter()
        .take(if most.is_finite() { most as usize } else { usize::MAX })
        .map(|hit| json!({ "id": hit.id, "ref": { "kind": "page", "note": hit.note, "pageId": hit.page_id }, "title": hit.title, "count": hit.count, "blockId": hit.block_id, "snippet": hit.snippet }))
        .collect();
    super::model::obj([("hits", Value::Array(shown)), ("truncated", Value::Bool(truncated))])
}
