//! The workspace store (`WorkspaceStore`): one walk
//! of the roots that keeps, per note file, its search units (in the
//! search store, `searchstore.rs`), its outline and its workspace entry,
//! plus the live copies of the notes open in the view.
//!
//! - **Files.** `refresh` walks the roots (any depth; each folder once by
//!   its real path; hidden folders, `node_modules` and the skipped folders
//!   left out), `stat`s every note file and reads again only those whose
//!   modification time or size changed, a batch at a time on every core;
//!   files that are gone are dropped. Records keep the order they were
//!   first kept in (a JavaScript `Map`'s), which the search's rows follow.
//! - **Open notes.** `set_open` indexes the view's copy of an open note
//!   (`index_doc` on its document); it stands in for the file at its path.
//! - **The index on disk.** What was read is kept in `CACHE_SHARDS` shard
//!   files (entries as JSON, units in the search store's units format), so
//!   a start reads them back and only reads the notes that changed since.
//!   Written two seconds after a change, by a thread of its own.
//!
//! A note the readers decline is read leniently where the decline is a
//! project plan (its tasks as stored; TypeScript reschedules the plan on
//! reading, which changes dates, not words) and otherwise left out.

use super::model::{date_page, day_of, lower, norm_path, stem_of, NoteEntry, NoteKey, Outline, PageEntry, ReadNote, TargetRef};
use crate::kb;
use crate::searchstore::SearchStore;
use rayon::prelude::*;
use rustc_hash::{FxHashMap as HashMap, FxHashSet as HashSet};
use std::sync::Arc;
use std::time::Instant;

/// A note bigger than this is mostly pictures (`DEFAULT_LIMITS`).
pub const MAX_BYTES: u64 = 40 * 1024 * 1024;
pub const CACHE_SHARDS: u32 = 256;
/// Bumped when what a shard holds changes.
const CACHE_FORMAT: u32 = 1;

/// Where the notes are: the roots walked, single files (the recent list), folders left out.
#[derive(Clone, Debug, Default)]
pub struct Sources {
    pub roots: Vec<String>,
    pub files: Vec<String>,
    pub skip: Vec<String>,
}

/// One note file as read.
pub struct Record {
    pub path: String,
    pub mtime: f64,
    pub size: f64,
    pub outline: Outline,
    pub entry: Arc<NoteEntry>,
    /// Its units' slot in the search store.
    pub slot: u32,
    /// Its link facts' slot in the link mirror.
    pub kb: u32,
}

/// An open note's live copy.
pub struct Open {
    pub entry: Arc<NoteEntry>,
    pub slot: u32,
    pub kb: u32,
}

#[derive(Default, Debug, Clone, serde::Serialize)]
pub struct RefreshStats {
    pub files: usize,
    pub read: usize,
    pub unchanged: usize,
    pub removed: usize,
    pub failed: usize,
    pub ms: f64,
}

/// The link mirror: every note's link facts, interned (kb.rs).
#[derive(Default)]
pub struct LinkMirror {
    pub(crate) strings: kb::Interner,
    pub(crate) notes: Vec<Option<kb::Note>>,
    free: Vec<u32>,
}

impl LinkMirror {
    fn put(&mut self, entry: &NoteEntry) -> u32 {
        let note = encode_note(entry, &mut self.strings);
        let slot = match self.free.pop() {
            Some(slot) => slot,
            None => {
                self.notes.push(None);
                (self.notes.len() - 1) as u32
            }
        };
        self.notes[slot as usize] = Some(note);
        slot
    }

    fn remove(&mut self, slot: u32) {
        if let Some(note) = self.notes.get_mut(slot as usize) {
            if note.take().is_some() {
                self.free.push(slot);
            }
        }
    }
}

/// `encodeTarget`, interned.
pub(crate) fn encode_target(to: TargetRef<'_>, strings: &mut kb::Interner) -> kb::Target {
    match to {
        TargetRef::Page { page_id } => kb::Target::Page(strings.intern(page_id)),
        TargetRef::File { path, page_id } => kb::Target::File(strings.intern(&norm_path(path)), page_id.filter(|id| !id.is_empty()).map(|id| strings.intern(id))),
        TargetRef::Wiki { note: Some(note), page } => kb::Target::Wiki(Some(strings.intern(&lower(note))), strings.intern(&lower(page))),
        TargetRef::Wiki { note: None, page } => kb::Target::Wiki(None, strings.intern(&lower(page))),
        TargetRef::Mention { text } => kb::Target::Mention(super::model::mention_prefixes(text).iter().map(|p| strings.intern(&lower(p))).collect()),
    }
}

/// `encodeTarget` for a lookup: a string the mirror never saw matches nothing (u32::MAX).
pub(crate) fn lookup_target(to: TargetRef<'_>, strings: &kb::Interner) -> kb::Target {
    let get = |s: &str| strings.get(s).unwrap_or(u32::MAX);
    match to {
        TargetRef::Page { page_id } => kb::Target::Page(get(page_id)),
        TargetRef::File { path, page_id } => kb::Target::File(get(&norm_path(path)), page_id.filter(|id| !id.is_empty()).map(get)),
        TargetRef::Wiki { note: Some(note), page } => kb::Target::Wiki(Some(get(&lower(note))), get(&lower(page))),
        TargetRef::Wiki { note: None, page } => kb::Target::Wiki(None, get(&lower(page))),
        TargetRef::Mention { text } => kb::Target::Mention(super::model::mention_prefixes(text).iter().map(|p| get(&lower(p))).collect()),
    }
}

/// `encodeNote`, interned.
fn encode_note(entry: &NoteEntry, strings: &mut kb::Interner) -> kb::Note {
    let mut names: Vec<String> = Vec::new();
    for name in [lower(&entry.title), lower(&stem_of(entry.path.as_deref()))] {
        if !name.is_empty() && !names.contains(&name) {
            names.push(name);
        }
    }
    let mut note = kb::Note { path: entry.path.as_ref().map(|path| strings.intern(&norm_path(path))), names: names.iter().map(|n| strings.intern(n)).collect(), pages: Vec::with_capacity(entry.pages.len()) };
    for page in &entry.pages {
        let mut p = kb::Page { id: strings.intern(page.page_id()), title: strings.intern(&lower(page.title())), ..kb::Page::default() };
        p.headings = page.headings().map(|h| strings.intern(&lower(h.text))).collect();
        p.groups[0] = page.links().map(|link| encode_target(link.to, strings)).collect();
        p.groups[1] = page.embeds().map(|link| encode_target(link.to, strings)).collect();
        p.groups[2] = page.mentions().map(|link| encode_target(link.to, strings)).collect();
        note.pages.push(p);
    }
    note
}

/// Whether a file name is a note the workspace reads.
pub fn is_workspace_note(name: &str) -> bool {
    let lower = name.to_lowercase();
    lower.ends_with(".noter.html") || lower.ends_with(".md") || lower.ends_with(".markdown")
}

pub fn is_markdown(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown")
}

/// A note's units as the search store keeps them: (page id, block id, kind, text).
pub type Units = Vec<(String, Option<String>, String, String)>;

/// What reading one file gave.
struct Read {
    note: ReadNote,
    units: Units,
}

fn read_markdown(path: &str) -> Option<Read> {
    let (json, page_id, units) = crate::markdown::read_path_units(path).ok()?;
    if units.iter().any(|unit| crate::searchstore::has_unassigned(&unit.text)) {
        return None;
    }
    let note: ReadNote = serde_json::from_str(&json).ok()?;
    let units = units.into_iter().map(|unit| (page_id.clone(), unit.block_id, unit.kind, unit.text)).collect();
    Some(Read { note, units })
}

/// A `.noter.html` note's text indexed (note/index.rs), leniently for a plan (see the module's comment).
pub fn index_note_text(source: &str, path: &str) -> Option<(String, Units)> {
    let mut units: Units = Vec::new();
    let mut each = |page: &str, block: Option<&str>, kind: &str, text: &str| units.push((page.to_owned(), block.map(str::to_owned), kind.to_owned(), text.to_owned()));
    if let Ok(json) = crate::note::index::index_source(source, path, false, &mut each) {
        return Some((json, units));
    }
    units.clear();
    let json = index_with_plans(source, path, &mut units)?;
    Some((json, units))
}

/// The reader declines a plan (TypeScript reschedules it): the rest of the note normalised, each
/// plan block kept as stored, then indexed.
fn index_with_plans(source: &str, path: &str, units: &mut Units) -> Option<String> {
    use crate::note::json::{parse, J};
    let text = crate::note::doc_text(source)?;
    let mut raw = parse(text).ok()?;
    let mut plans: Vec<(String, J<'_>)> = Vec::new();
    let J::Obj(fields) = &mut raw else { return None };
    let pages = fields.iter_mut().find(|(k, _)| k == "pages").map(|(_, v)| v)?;
    let J::Arr(pages) = pages else { return None };
    for page in pages.iter_mut() {
        let J::Obj(page) = page else { continue };
        let Some((_, J::Arr(blocks))) = page.iter_mut().find(|(k, _)| k == "blocks") else { continue };
        for block in blocks.iter_mut() {
            if block.get("kind").and_then(J::as_str) != Some("project") {
                continue;
            }
            let Some(id) = block.get("id").and_then(J::as_str).filter(|id| !id.is_empty()).map(str::to_owned) else { return None };
            let placeholder = J::Obj(vec![("kind".into(), J::s("divider")), ("id".into(), J::s(id.clone()))]);
            plans.push((id, std::mem::replace(block, placeholder)));
        }
    }
    if plans.is_empty() {
        return None;
    }
    let mut doc = crate::note::norm::normalize_doc(&raw).ok()??;
    let J::Obj(fields) = &mut doc else { return None };
    let Some((_, J::Arr(pages))) = fields.iter_mut().find(|(k, _)| k == "pages") else { return None };
    let mut placed = 0;
    for page in pages.iter_mut() {
        let J::Obj(page) = page else { continue };
        let Some((_, J::Arr(blocks))) = page.iter_mut().find(|(k, _)| k == "blocks") else { continue };
        for block in blocks.iter_mut() {
            if block.get("kind").and_then(J::as_str) != Some("divider") {
                continue;
            }
            let Some(id) = block.get("id").and_then(J::as_str) else { continue };
            if let Some(at) = plans.iter().position(|(plan, _)| plan == id) {
                *block = plans.swap_remove(at).1;
                placed += 1;
            }
        }
    }
    if !plans.is_empty() || placed == 0 {
        return None;
    }
    let (json, found) = crate::note::index::index_doc(&doc, path, false).ok()?;
    let page_list = crate::note::js::list(doc.get("pages"));
    let id_of = |page: &J<'_>| page.get("id").and_then(J::as_str).unwrap_or("").to_owned();
    for unit in &found {
        units.push((id_of(&page_list[unit.page]), unit.block_id.map(str::to_owned), unit.kind.to_owned(), unit.text.to_string()));
    }
    Some(json)
}

fn read_note_file(path: &str) -> Option<Read> {
    let bytes = std::fs::read(path).ok()?;
    let source = std::str::from_utf8(&bytes).ok()?;
    let (json, units) = index_note_text(source, path)?;
    let note: ReadNote = serde_json::from_str(&json).ok()?;
    Some(Read { note, units })
}

fn read_file(path: &str) -> Option<Read> {
    if is_markdown(path) {
        read_markdown(path)
    } else {
        read_note_file(path)
    }
}

/// An entry from a reader's note, its pages dated (`nativeRecord`).
fn entry_of(note: ReadNote, key: NoteKey, path: Option<String>, mtime: f64, size: f64) -> NoteEntry {
    let file_day = day_of(mtime);
    // Not collected in place: the wire pages' buffer is several times the size.
    let mut pages = Vec::with_capacity(note.pages.len());
    for mut page in note.pages {
        date_page(&mut page, &file_day);
        pages.push(PageEntry::pack(&page));
    }
    NoteEntry { note: key, title: note.title, path, mtime, size, pages }
}

/// One note as a shard keeps it.
#[derive(serde::Serialize, serde::Deserialize)]
struct CachedFile {
    path: String,
    mtime: f64,
    size: f64,
    outline: Outline,
    entry: NoteEntry,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct CacheShard {
    stamp: String,
    token: u32,
    files: Vec<CachedFile>,
}

/// `shardOf`: FNV-1a over the path's UTF-16 units.
fn shard_of(path: &str) -> u32 {
    let mut hash: u32 = 0x811c9dc5;
    for unit in path.encode_utf16() {
        hash = (hash ^ unit as u32).wrapping_mul(0x01000193);
    }
    hash % CACHE_SHARDS
}

fn cache_stamp() -> String {
    // The build: what reads the notes may have changed (the executable, or the module the tests load).
    let build = std::env::current_exe().ok().and_then(|exe| std::fs::metadata(exe).ok()).and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis());
    format!("rust:{CACHE_FORMAT}:{}:{build}", env!("CARGO_PKG_VERSION"))
}

pub struct Store {
    records: Vec<Option<Record>>,
    at: HashMap<String, usize>,
    /// Open notes by session id, in the order they were first kept.
    open: Vec<(String, Open)>,
    pub search: SearchStore,
    pub links: LinkMirror,
    /// The resolved workspace, until something changes.
    pub built: Option<Arc<super::workspace::Workspace>>,
    /// The content relations of `built` (kbtext.rs), found when first asked for.
    pub content: Option<super::workspace::Content>,
    /// When the last refresh ended.
    pub refreshed_at: Option<Instant>,
    cache_dir: Option<String>,
    cache_loaded: bool,
    pub dirty: HashSet<u32>,
    pub save_scheduled: bool,
    /// The files the last refresh could not read (or that are too big), told by Find in Notes.
    pub unread: Vec<String>,
    /// The plan of the last Replace across notes being read (replace.rs).
    pub plan: Option<Arc<super::replace::PlanState>>,
}

impl Store {
    pub fn new(cache_dir: Option<String>) -> Store {
        Store {
            records: Vec::new(),
            at: HashMap::default(),
            open: Vec::new(),
            search: SearchStore::new(),
            links: LinkMirror::default(),
            built: None,
            content: None,
            refreshed_at: None,
            cache_dir,
            cache_loaded: false,
            dirty: HashSet::default(),
            save_scheduled: false,
            unread: Vec::new(),
            plan: None,
        }
    }

    /// The files as last refreshed, in order.
    pub fn records(&self) -> impl Iterator<Item = &Record> {
        self.records.iter().flatten()
    }

    pub fn record(&self, path: &str) -> Option<&Record> {
        self.at.get(path).and_then(|&i| self.records[i].as_ref())
    }

    pub fn open_notes(&self) -> impl Iterator<Item = &Open> {
        self.open.iter().map(|(_, open)| open)
    }

    fn changed(&mut self) {
        self.built = None;
        self.content = None;
    }

    fn keep(&mut self, record: Record) {
        self.dirty.insert(shard_of(&record.path));
        self.changed();
        match self.at.get(&record.path) {
            Some(&i) => {
                if let Some(old) = self.records[i].replace(record) {
                    self.search.forget(old.slot);
                    self.links.remove(old.kb);
                }
            }
            None => {
                self.at.insert(record.path.clone(), self.records.len());
                self.records.push(Some(record));
            }
        }
    }

    fn drop_path(&mut self, path: &str) -> bool {
        let Some(i) = self.at.remove(path) else { return false };
        let Some(old) = self.records[i].take() else { return false };
        self.search.forget(old.slot);
        self.links.remove(old.kb);
        self.dirty.insert(shard_of(path));
        self.changed();
        // Compact now and then, keeping the order.
        if self.records.len() > 64 && self.at.len() * 2 < self.records.len() {
            let kept: Vec<Record> = self.records.drain(..).flatten().collect();
            self.at.clear();
            for record in kept {
                self.at.insert(record.path.clone(), self.records.len());
                self.records.push(Some(record));
            }
        }
        true
    }

    /* ------------------------------ the walk ------------------------------ */

    /// Every note file under the roots plus the extra files, as absolute paths (`listFiles`).
    pub fn list_files(sources: &Sources, cwd: &str) -> Vec<String> {
        let skip: HashSet<String> = sources.skip.iter().map(|p| super::super::jsfs::resolve(cwd, p)).collect();
        let mut found: Vec<String> = Vec::new();
        let mut known: HashSet<String> = HashSet::default();
        let mut seen: HashSet<std::path::PathBuf> = HashSet::default();
        let mut roots: Vec<String> = Vec::new();
        for root in &sources.roots {
            let root = super::super::jsfs::resolve(cwd, root);
            if !roots.contains(&root) {
                roots.push(root);
            }
        }
        for root in roots {
            walk(&root, &skip, &mut found, &mut known, &mut seen);
        }
        for path in &sources.files {
            if is_workspace_note(path) {
                let path = super::super::jsfs::resolve(cwd, path);
                if known.insert(path.clone()) {
                    found.push(path);
                }
            }
        }
        found
    }

    /// Brings the files up to date (`refresh`).
    pub fn refresh(&mut self, sources: &Sources, cwd: &str) -> RefreshStats {
        let started = Instant::now();
        self.load_cache();
        self.unread.clear();
        let mut stats = RefreshStats::default();
        let paths = Store::list_files(sources, cwd);
        let present: HashSet<&str> = paths.iter().map(String::as_str).collect();
        let gone: Vec<String> = self.records().filter(|r| !present.contains(r.path.as_str())).map(|r| r.path.clone()).collect();
        for path in gone {
            self.drop_path(&path);
            stats.removed += 1;
        }
        let infos: Vec<Option<(f64, u64)>> = paths.par_iter().map(|path| std::fs::metadata(path).ok().map(|m| (super::super::jsfs::mtime_ms(&m), m.len()))).collect();
        let mut pending: Vec<(String, f64, f64)> = Vec::new();
        for (path, info) in paths.iter().zip(infos) {
            let Some((mtime, size)) = info else {
                if self.drop_path(path) {
                    stats.removed += 1;
                }
                continue;
            };
            if let Some(known) = self.record(path) {
                if known.mtime == mtime && known.size == size as f64 {
                    stats.unchanged += 1;
                    continue;
                }
            }
            if size > MAX_BYTES {
                self.drop_path(path);
                self.unread.push(path.clone());
                stats.failed += 1;
                continue;
            }
            pending.push((path.clone(), mtime, size as f64));
        }
        for batch in pending.chunks(512) {
            // Read, dated and packed on every core; kept in order.
            let read: Vec<Option<(Outline, NoteEntry, Units)>> = batch
                .par_iter()
                .map(|(path, mtime, size)| {
                    let Read { mut note, units } = read_file(path)?;
                    let mut outline = std::mem::take(&mut note.outline);
                    outline.pages.shrink_to_fit();
                    Some((outline, entry_of(note, NoteKey { path: Some(path.clone()), note_id: String::new() }, Some(path.clone()), *mtime, *size), units))
                })
                .collect();
            for ((path, mtime, size), read) in batch.iter().zip(read) {
                match read {
                    Some((outline, entry, units)) => {
                        let slot = self.search.put_owned(&units);
                        let kb = self.links.put(&entry);
                        self.keep(Record { path: path.clone(), mtime: *mtime, size: *size, outline, entry: Arc::new(entry), slot, kb });
                        stats.read += 1;
                    }
                    None => {
                        self.drop_path(path);
                        self.unread.push(path.clone());
                        stats.failed += 1;
                    }
                }
            }
        }
        stats.files = self.at.len();
        self.refreshed_at = Some(Instant::now());
        stats.ms = started.elapsed().as_secs_f64() * 1000.0;
        stats
    }

    /* ------------------------------ open notes ------------------------------ */

    fn let_go_open(&mut self, note_id: &str) -> bool {
        let Some(at) = self.open.iter().position(|(id, _)| id == note_id) else { return false };
        let (_, open) = self.open.remove(at);
        self.search.forget(open.slot);
        self.links.remove(open.kb);
        true
    }

    /// `setOpen`: the view's live copy of an open note (None: it was closed).
    pub fn set_open(&mut self, note: &NoteKey, doc: Option<&serde_json::Value>, cwd: &str) {
        if note.note_id.is_empty() {
            return;
        }
        self.changed();
        self.let_go_open(&note.note_id);
        let Some(doc) = doc.filter(|doc| !doc.is_null()) else { return };
        let path = note.path.as_ref().filter(|p| !p.is_empty()).map(|p| super::super::jsfs::resolve(cwd, p));
        let key = NoteKey { path: path.clone(), note_id: note.note_id.clone() };
        let size = path.as_deref().and_then(|p| self.record(p)).map_or(0.0, |r| r.size);
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64);
        let Some((read, units)) = index_open_doc(doc, path.as_deref()) else { return };
        let entry = entry_of(read, key, path, now, size);
        let slot = self.search.put_owned(&units);
        let kb = self.links.put(&entry);
        self.open.push((note.note_id.clone(), Open { entry: Arc::new(entry), slot, kb }));
    }

    /// `keepOpen`: lets go of every open note not in `ids`.
    pub fn keep_open(&mut self, ids: &[String]) {
        let gone: Vec<String> = self.open.iter().filter(|(id, _)| !ids.contains(id)).map(|(id, _)| id.clone()).collect();
        for id in gone {
            self.let_go_open(&id);
            self.changed();
        }
    }

    /// `entries`: the open notes' copies, then the files no open note stands in for; with each
    /// one's search slot and link slot.
    pub fn entries(&self) -> Vec<(Arc<NoteEntry>, u32, u32)> {
        let shadowed: HashSet<&str> = self.open.iter().filter_map(|(_, open)| open.entry.path.as_deref()).collect();
        let mut out: Vec<(Arc<NoteEntry>, u32, u32)> = self.open.iter().map(|(_, open)| (open.entry.clone(), open.slot, open.kb)).collect();
        out.extend(self.records().filter(|r| !shadowed.contains(r.path.as_str())).map(|r| (r.entry.clone(), r.slot, r.kb)));
        out
    }

    /// `note`: a note's entry and search slot, open copy first.
    pub fn note(&self, key: &NoteKey, cwd: &str) -> Option<(Arc<NoteEntry>, u32)> {
        if let Some((_, open)) = self.open.iter().find(|(_, open)| super::model::same_note(&open.entry.note, key)) {
            return Some((open.entry.clone(), open.slot));
        }
        let path = key.path.as_ref().filter(|p| !p.is_empty()).map(|p| super::super::jsfs::resolve(cwd, p))?;
        let record = self.record(&path)?;
        if self.open.iter().any(|(_, open)| open.entry.path.as_deref() == Some(record.path.as_str())) {
            return None;
        }
        Some((record.entry.clone(), record.slot))
    }

    /* ------------------------------ the cache ------------------------------ */

    fn shard_path(&self, shard: u32, ext: &str) -> Option<String> {
        self.cache_dir.as_ref().map(|dir| format!("{dir}/rust-workspace-{shard}.{ext}"))
    }

    fn load_cache(&mut self) {
        if self.cache_loaded || self.cache_dir.is_none() {
            return;
        }
        self.cache_loaded = true;
        let stamp = cache_stamp();
        let shards: Vec<Option<CacheShard>> = (0..CACHE_SHARDS)
            .into_par_iter()
            .map(|shard| {
                let text = std::fs::read(self.shard_path(shard, "json")?).ok()?;
                let cached: CacheShard = serde_json::from_slice(&text).ok()?;
                (cached.stamp == stamp).then_some(cached)
            })
            .collect();
        for (shard, cached) in shards.into_iter().enumerate() {
            let Some(cached) = cached else { continue };
            let Some(units) = self.shard_path(shard as u32, "units") else { continue };
            let Some(slots) = self.search.load_units(&units, cached.token) else { continue };
            if slots.len() != cached.files.len() {
                for slot in slots {
                    self.search.forget(slot);
                }
                continue;
            }
            for (mut file, slot) in cached.files.into_iter().zip(slots) {
                if self.at.contains_key(&file.path) || shard_of(&file.path) != shard as u32 {
                    self.search.forget(slot);
                    continue;
                }
                file.entry.pages.shrink_to_fit();
                file.outline.pages.shrink_to_fit();
                let kb = self.links.put(&file.entry);
                self.at.insert(file.path.clone(), self.records.len());
                self.records.push(Some(Record { path: file.path, mtime: file.mtime, size: file.size, outline: file.outline, entry: Arc::new(file.entry), slot, kb }));
            }
            self.changed();
        }
    }

    /// Writes the shards that changed (`save`).
    pub fn save(&mut self) {
        let Some(dir) = self.cache_dir.clone() else { return };
        if self.dirty.is_empty() || std::fs::create_dir_all(&dir).is_err() {
            return;
        }
        let stamp = cache_stamp();
        let mut by_shard: HashMap<u32, Vec<&Record>> = HashMap::default();
        for record in self.records() {
            let shard = shard_of(&record.path);
            if self.dirty.contains(&shard) {
                by_shard.entry(shard).or_default().push(record);
            }
        }
        for &shard in &self.dirty {
            let records = by_shard.remove(&shard).unwrap_or_default();
            let token: u32 = rand_u32();
            let slots: Vec<u32> = records.iter().map(|r| r.slot).collect();
            let (Some(json_path), Some(units_path)) = (self.shard_path(shard, "json"), self.shard_path(shard, "units")) else { continue };
            // The units file first: the JSON names it by its token, so a crash between the two leaves a pair that is ignored.
            if !self.search.save_units(&units_path, token, &slots) {
                continue;
            }
            let shard_json = CacheShard {
                stamp: stamp.clone(),
                token,
                files: records.iter().map(|r| CachedFile { path: r.path.clone(), mtime: r.mtime, size: r.size, outline: r.outline.clone(), entry: (*r.entry).clone() }).collect(),
            };
            let Ok(text) = serde_json::to_vec(&shard_json) else { continue };
            let _ = crate::rpc::filewrite::save_cache(&json_path, &text);
        }
        self.dirty.clear();
    }

    /// Takes the entries and the link mirror out, for the heap profile (tests.rs).
    #[cfg(test)]
    pub(super) fn take_parts(&mut self) -> (Vec<Arc<NoteEntry>>, Vec<Outline>, LinkMirror) {
        let entries = self.records.iter_mut().flatten().map(|r| std::mem::replace(&mut r.entry, Arc::new(NoteEntry { note: NoteKey::default(), title: String::new(), path: None, mtime: 0.0, size: 0.0, pages: Vec::new() }))).collect();
        let outlines = self.records.iter_mut().flatten().map(|r| std::mem::take(&mut r.outline)).collect();
        (entries, outlines, std::mem::take(&mut self.links))
    }

    /// (notes, bytes) the search store holds (benchmarks).
    pub fn held(&self) -> (u32, usize) {
        self.search.held()
    }
}

fn rand_u32() -> u32 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos()));
    h.finish() as u32
}

/// `walk`: a folder's notes, depth first, each folder once by its real path.
fn walk(dir: &str, skip: &HashSet<String>, out: &mut Vec<String>, known: &mut HashSet<String>, seen: &mut HashSet<std::path::PathBuf>) {
    let Ok(real) = std::fs::canonicalize(dir) else { return };
    if !seen.insert(real) {
        return;
    }
    let Ok(items) = std::fs::read_dir(dir) else { return };
    let items: Vec<std::fs::DirEntry> = items.flatten().collect();
    for item in items {
        let name = item.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || name == "node_modules" {
            continue;
        }
        let full = super::super::jsfs::join(dir, &name);
        if skip.contains(&full) {
            continue;
        }
        if is_workspace_note(&name) {
            if known.insert(full.clone()) {
                out.push(full);
            }
            continue;
        }
        let Ok(kind) = item.file_type() else { continue };
        let folder = if kind.is_symlink() { std::fs::metadata(&full).is_ok_and(|m| m.is_dir()) } else { kind.is_dir() };
        if folder {
            walk(&full, skip, out, known, seen);
        }
    }
}

/// An open note's document (as the view holds it, normalised) indexed: its entry's parts and units.
fn index_open_doc(doc: &serde_json::Value, path: Option<&str>) -> Option<(ReadNote, Units)> {
    let text = serde_json::to_string(doc).ok()?;
    let parsed = crate::note::json::parse(&text).ok()?;
    let (json, found) = crate::note::index::index_doc(&parsed, path.unwrap_or(""), false).ok()?;
    let pages = crate::note::js::list(parsed.get("pages"));
    let id_of = |page: &crate::note::json::J<'_>| page.get("id").and_then(crate::note::json::J::as_str).unwrap_or("").to_owned();
    let units: Units = found.iter().map(|unit| (id_of(&pages[unit.page]), unit.block_id.map(str::to_owned), unit.kind.to_owned(), unit.text.to_string())).collect();
    let note: ReadNote = serde_json::from_str(&json).ok()?;
    Some((note, units))
}
