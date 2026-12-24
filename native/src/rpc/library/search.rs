//! Find in Notes over the library (`searchLibrary`, `WorkspaceStore.search`).
//!
//! In three steps, so that the store is not held while the notes are searched and the other
//! requests are answered meanwhile: `ask` picks the notes under the store's lock, `Asked::run`
//! searches them (searchstore/find.rs), `answer` reads the titles of those with a match.
//!
//! A pattern that does not compile is reported with JavaScript's own message, which the view adds
//! to the request (`patternError`, src/shared/requests.ts). Files that could not be read, and
//! notes the pattern is too slow for, are named in the answer (`unread`, `gaveUp`).

use super::mask::Mask;
use super::model::page_node_id;
use super::store::Store;
use super::workspace::{in_refs, parse_refs, ref_count, scope_pages, snippet_in, Workspace};
use crate::searchstore::{Found, Search, Snapshot};
use rustc_hash::FxHashMap as HashMap;
use serde_json::{json, Value};

/// `rowsOf`'s names for a note: each page's title and trail.
fn names_of(outline: &super::model::Outline) -> HashMap<&str, (String, Vec<String>)> {
    let mut out: HashMap<&str, (String, Vec<String>)> = HashMap::default();
    let mut stack: Vec<String> = Vec::new();
    for page in &outline.pages {
        let level = page.level.as_f64().unwrap_or(0.0).max(0.0) as usize;
        stack.truncate(level);
        let title = if page.title.is_empty() { "Untitled page".to_owned() } else { page.title.clone() };
        out.insert(&page.id, (title.clone(), stack.clone()));
        stack.push(title);
    }
    out
}

/// A search with the notes it is over, free of the store.
pub struct Asked {
    search: Result<Option<Search>, String>,
    notes: Snapshot,
    paths: Vec<String>,
    /// The pages in scope, note by note (None: no scope).
    scopes: Option<Vec<Option<Vec<String>>>>,
    limit: f64,
    unread: Vec<String>,
}

/// The notes `searchLibrary(query, options, exclude, limit, mask, refs)` is over.
pub fn ask(store: &Store, ws: &Workspace, params: &Value, cwd: &str) -> Asked {
    let query = params.get("query").and_then(Value::as_str).unwrap_or("");
    let flag = |key: &str| params.get("options").and_then(|options| options.get(key)).is_some_and(super::workspace::truthy);
    let skip: Vec<String> = params.get("exclude").and_then(Value::as_array).map(|items| items.iter().filter_map(Value::as_str).map(|p| super::super::jsfs::resolve(cwd, p)).collect()).unwrap_or_default();
    let mask = Mask::of(params.get("mask"));
    let wanted = |path: &str| !skip.iter().any(|p| p == path) && mask.passes(path);
    let refs = parse_refs(params.get("refs"));
    let in_scope = (ref_count(params.get("refs")) > 0).then(|| scope_pages(ws, &refs, true));
    let (mut paths, mut slots, mut scopes) = (Vec::new(), Vec::new(), Vec::new());
    for record in store.records().filter(|record| wanted(&record.path)) {
        if let Some(scope) = &in_scope {
            let ids: Vec<String> = record.entry.pages.iter().filter(|page| scope.contains(&page_node_id(&record.entry.note, page.page_id()))).map(|page| page.page_id().to_owned()).collect();
            if ids.is_empty() {
                continue;
            }
            scopes.push(Some(ids));
        }
        paths.push(record.path.clone());
        slots.push(record.slot);
    }
    Asked {
        search: match params.get("patternError").and_then(Value::as_str) {
            Some(error) => Err(error.to_owned()),
            None => Search::new(query, flag("caseSensitive"), flag("wholeWord"), flag("regex")),
        },
        notes: store.search.snapshot(&slots),
        paths,
        scopes: in_scope.is_some().then_some(scopes),
        limit: super::limit_of(params, "limit", 500.0),
        unread: store.unread.iter().filter(|path| wanted(path) && (in_scope.is_none() || in_refs(&refs, path))).cloned().collect(),
    }
}

/// `query`'s answer without a match.
fn nothing(file_count: usize) -> serde_json::Map<String, Value> {
    super::model::obj([("rows", json!([])), ("matchCount", json!(0)), ("fileCount", json!(file_count)), ("truncated", json!(false))]).as_object().cloned().unwrap_or_default()
}

impl Asked {
    /// Searches the notes; `stop` ends it early (a newer search has begun).
    pub fn run(&self, stop: &(dyn Fn() -> bool + Sync)) -> Option<Found> {
        let search = self.search.as_ref().ok()?.as_ref()?;
        // Whole hits up to the first whole number at or past `limit` (as `query` keeps hits while fewer than its limit).
        let keep = if self.limit.is_nan() { 0 } else { self.limit.max(0.0).ceil().min(u32::MAX as f64) as usize };
        Some(self.notes.find(search, self.scopes.as_deref(), keep, stop))
    }

    /// The rows of what was found; `store` gives the titles.
    pub fn answer(&self, found: Option<Found>, store: &Store) -> Value {
        let mut out = nothing(self.paths.len());
        if let (Err(error), false) = (&self.search, self.paths.is_empty()) {
            // Reported by the first note looked at (as `query` would).
            out.insert("fileCount".into(), json!(1));
            out.insert("error".into(), json!(error));
        }
        if let Some(found) = found.filter(|_| !self.paths.is_empty()) {
            let rows = self.rows(&found, store);
            // `query`'s own rule, note by note: some note was cut short once the rows reach the limit.
            out.insert("truncated".into(), json!(rows.len() as f64 >= self.limit));
            out.insert("rows".into(), Value::Array(rows));
            out.insert("matchCount".into(), json!(found.matches));
            if !found.gave_up.is_empty() {
                out.insert("gaveUp".into(), found.gave_up.iter().map(|&place| json!(self.paths[place as usize])).collect());
            }
        }
        if !self.unread.is_empty() {
            out.insert("unread".into(), json!(self.unread));
        }
        Value::Object(out)
    }

    fn rows(&self, found: &Found, store: &Store) -> Vec<Value> {
        let mut rows: Vec<Value> = Vec::with_capacity(found.hits.len());
        let mut titles = None;
        for hit in &found.hits {
            let path = &self.paths[hit.place as usize];
            let outline = store.record(path).map(|record| &record.outline);
            if titles.as_ref().map_or(true, |(place, _)| *place != hit.place) {
                titles = Some((hit.place, outline.map(names_of).unwrap_or_default()));
            }
            let Some((page_id, block_id, kind, piece, base, length, start16, end16)) = self.notes.hit_parts(hit) else { continue };
            let piece: Vec<u16> = piece.encode_utf16().collect();
            let snippet = snippet_in(&piece, base as usize, length as usize, start16 as usize, end16 as usize);
            let (page_title, trail) = titles.as_ref().and_then(|(_, names)| names.get(page_id).cloned()).unwrap_or_default();
            let note_title = outline.map(|outline| outline.title.as_str()).filter(|title| !title.is_empty()).unwrap_or("Untitled note");
            rows.push(json!({
                "source": path,
                "path": path,
                "noteTitle": note_title,
                "pageId": page_id,
                "pageTitle": page_title,
                "trail": trail,
                "blockId": block_id,
                "kind": kind,
                "snippet": snippet,
                "count": hit.count,
            }));
        }
        rows
    }
}
