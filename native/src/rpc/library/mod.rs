//! Work package 4: the workspace index, Find in notes, Replace across
//! notes.
//!
//! The store (`store.rs`) is kept per home folder, for the life of the
//! process: the notes under the vault folder and ~/Noter (any depth) and
//! the recent list, each read once and read again only when its file
//! changes, the index kept on disk between runs. Every request that reads
//! it first brings it up to date, (`afterRefresh`): Find in notes and the Replace plans always walk the
//! disk; the workspace queries reuse a walk younger than `FRESH_MS`, so a
//! burst of them walks it once. A refresh that ends while a request waits
//! for the store counts as that request's own.

mod mask;
pub mod model;
pub mod replace;
pub mod search;
pub mod store;
pub mod tasks;
pub mod workspace;
#[cfg(test)]
mod slow_tests;
#[cfg(test)]
mod tests;

use super::{Backend, RpcError, RpcResult};
use model::{page_node_id, NoteKey};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};
use store::{Sources, Store};
use workspace::{current, parse_refs, ref_count, scope_pages, similarity};

/// How long a walk of the disk is good for, between workspace queries (workspacerpc.ts `FRESH_MS`).
pub const FRESH_MS: u64 = 1500;
/// How long after a change the index on disk is written (changes in between share one write).
const SAVE_DELAY: Duration = Duration::from_secs(2);
const DEFAULT_OCCURRENCES: f64 = 500.0;
const DEFAULT_MENTIONS: f64 = 200.0;

/// One home's store.
pub struct Library {
    store: Arc<Mutex<Store>>,
    /// The files the task list looked at (tasks.rs).
    looked: Mutex<tasks::Looked>,
    /// The same for the vault's databases: their rows, and with their words.
    looked_rows: Mutex<tasks::Looked>,
    looked_words: Mutex<tasks::Looked>,
    /// How many searches were asked for: the last one's number.
    searches: AtomicU64,
}

/// The library of a back end's home (one per home for the life of the process).
pub fn library(b: &Backend) -> Arc<Library> {
    static LIBRARIES: OnceLock<Mutex<Vec<(String, Arc<Library>)>>> = OnceLock::new();
    let all = LIBRARIES.get_or_init(|| Mutex::new(Vec::new()));
    let mut all = all.lock().expect("the libraries");
    let home = b.config.home.clone();
    if let Some((_, found)) = all.iter().find(|(h, _)| *h == home) {
        return found.clone();
    }
    let made = Arc::new(Library { store: Arc::new(Mutex::new(Store::new(Some(cache_dir(&home))))), looked: Mutex::default(), looked_rows: Mutex::default(), looked_words: Mutex::default(), searches: AtomicU64::new(0) });
    all.push((home, made.clone()));
    made
}

/// `~/.cache/noter/index` (`$XDG_CACHE_HOME` when it is absolute), as `noterCacheDir()`.
pub fn cache_dir(home: &str) -> String {
    let base = match std::env::var("XDG_CACHE_HOME") {
        Ok(xdg) if super::jsfs::is_absolute(&xdg) => xdg,
        _ => super::jsfs::join(home, ".cache"),
    };
    super::jsfs::join(&super::jsfs::join(&base, "noter"), "index")
}

/// Where the notes are: the vault folder and ~/Noter, the recent list, the templates left out.
pub fn sources(b: &Backend) -> Sources {
    let prefs = b.prefs.lock().expect("the preferences");
    let root = b.root_dir();
    Sources {
        roots: vec![prefs.settings.vault_folder.clone(), root.clone()],
        files: prefs.recent.iter().filter_map(Value::as_str).filter(|p| super::jsfs::exists(p)).map(str::to_owned).collect(),
        skip: vec![super::jsfs::join(&root, "templates")],
    }
}

impl Library {
    /// The store, brought up to date unless a walk younger than `max_age` (or one that ended
    /// while this waited) will do.
    pub fn fresh(&self, b: &Backend, max_age: Duration) -> MutexGuard<'_, Store> {
        let asked = Instant::now();
        model::sync_time_zone();
        let mut store = self.store.lock().unwrap_or_else(|e| e.into_inner());
        let reuse = store.refreshed_at.is_some_and(|done| done >= asked || (!max_age.is_zero() && asked.duration_since(done) < max_age));
        if !reuse {
            store.refresh(&sources(b), &b.config.cwd);
            if !store.dirty.is_empty() {
                self.schedule_save(&mut store);
            }
        }
        store
    }

    /// The store as it is (no walk).
    pub fn now(&self) -> MutexGuard<'_, Store> {
        self.store.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn schedule_save(&self, store: &mut Store) {
        if store.save_scheduled {
            return;
        }
        store.save_scheduled = true;
        let shared = self.store.clone();
        std::thread::spawn(move || {
            std::thread::sleep(SAVE_DELAY);
            let mut store = shared.lock().unwrap_or_else(|e| e.into_inner());
            store.save_scheduled = false;
            store.save();
        });
    }

    /// Writes what is waiting to be written now (tests).
    pub fn flush(&self) {
        self.now().save();
    }
}

/// Indexes the library in the background, a moment after start (1.5 s in),
/// so the first Find in notes or graph does not wait for a big vault.
pub fn warm_up(b: &Arc<Backend>) {
    let b = b.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1500));
        let lib = library(&b);
        drop(lib.fresh(&b, Duration::from_millis(FRESH_MS)));
    });
}

fn limit_of(params: &Value, key: &str, fallback: f64) -> f64 {
    match params.get(key) {
        None => fallback,
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::Null) => 0.0,
        Some(_) => f64::NAN,
    }
}

fn note_key(value: Option<&Value>) -> NoteKey {
    value.and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default()
}

/* ------------------------------------------------------------------ *
 * The handlers
 * ------------------------------------------------------------------ */

pub fn search_library(b: &Backend, params: &Value) -> RpcResult {
    let lib = library(b);
    // Nobody waits for the answer to an older search: it stops at its next note.
    let mine = lib.searches.fetch_add(1, Ordering::SeqCst) + 1;
    let asked = {
        let mut store = lib.fresh(b, Duration::ZERO);
        let ws = current(&mut store);
        search::ask(&store, &ws, params, &b.config.cwd)
    };
    let found = asked.run(&|| lib.searches.load(Ordering::SeqCst) != mine);
    let answer = asked.answer(found, &lib.now());
    Ok(answer)
}

pub fn workspace_update(b: &Backend, params: &Value) -> RpcResult {
    let lib = library(b);
    let mut store = lib.now();
    if let Some(Value::Array(open)) = params.get("open") {
        let ids: Vec<String> = open.iter().filter_map(Value::as_str).map(str::to_owned).collect();
        store.keep_open(&ids);
    }
    let note = note_key(params.get("note"));
    store.set_open(&note, params.get("doc"), &b.config.cwd);
    Ok(json!({ "ok": true }))
}

/// Answered as JSON text (`TEXT_HANDLERS`): the graph is the biggest answer.
pub fn workspace_graph(b: &Backend, params: &Value) -> Result<String, RpcError> {
    let lib = library(b);
    let mut store = lib.fresh(b, Duration::from_millis(FRESH_MS));
    let ws = current(&mut store);
    if !params.get("refs").is_some_and(Value::is_array) {
        return Err(RpcError::Failed("undefined is not an object (evaluating 'options.refs.length')".into()));
    }
    Ok(workspace::graph(&mut store, &ws, params))
}

pub fn workspace_occurrences(b: &Backend, params: &Value) -> RpcResult {
    let lib = library(b);
    let mut store = lib.fresh(b, Duration::from_millis(FRESH_MS));
    let ws = current(&mut store);
    let target = params.get("target").cloned().unwrap_or(Value::Null);
    let target_note = note_key(target.get("note"));
    let target_page = target.get("pageId").and_then(Value::as_str).unwrap_or("").to_owned();
    let text = params.get("text").is_some_and(workspace::truthy);
    let limit = limit_of(params, "limit", DEFAULT_OCCURRENCES);
    let target_id = page_node_id(&target_note, &target_page);
    let title = ws.site(&target_id).map(|site| ws.page(site).title().to_owned());
    let allowed = (ref_count(params.get("scope")) > 0).then(|| scope_pages(&ws, &parse_refs(params.get("scope")), true));
    // Without plain-text matches, only notes with a link to the page can hold an occurrence.
    let mut linking = vec![false; ws.entries.len()];
    if let Some(&site) = ws.index.get(&target_id) {
        for i in 0..ws.to.len() {
            if ws.to[i] == site {
                linking[ws.sites[ws.from[i] as usize].entry] = true;
            }
        }
    }
    let mut out: Vec<Value> = Vec::new();
    for (e, entry) in ws.entries.iter().enumerate() {
        if !text && !linking[e] {
            continue;
        }
        let slot = store.note(&entry.note, &b.config.cwd).map(|(_, slot)| slot);
        let units = slot.map(|slot| store.search.units_of(slot));
        let found = workspace::occurrences(&ws, &store, e, &target_note, &target_page, title.as_deref(), if text { units.as_deref() } else { None });
        for item in found {
            if allowed.as_ref().is_some_and(|allowed| !allowed.contains(&page_node_id(&entry.note, &item.page_id))) {
                continue;
            }
            if out.len() as f64 >= limit {
                return Ok(model::obj([("occurrences", Value::Array(out)), ("truncated", Value::Bool(true))]));
            }
            let page_title = entry.pages.iter().find(|p| p.page_id() == item.page_id).map_or(String::new(), |p| p.title().to_owned());
            let mut row = item.to_json();
            row.insert("noteTitle".into(), json!(entry.title));
            row.insert("pageTitle".into(), json!(page_title));
            if let Some(snippet) = units.as_ref().and_then(|units| workspace::block_snippet(units, &item.block_id, &item.text)) {
                row.insert("snippet".into(), snippet);
            }
            out.push(Value::Object(row));
        }
    }
    Ok(model::obj([("occurrences", Value::Array(out)), ("truncated", Value::Bool(false))]))
}

pub fn workspace_related(b: &Backend, params: &Value) -> RpcResult {
    let lib = library(b);
    let mut store = lib.fresh(b, Duration::from_millis(FRESH_MS));
    let ws = current(&mut store);
    let target = params.get("target").cloned().unwrap_or(Value::Null);
    let target_note = note_key(target.get("note"));
    let target_page = target.get("pageId").and_then(Value::as_str).unwrap_or("").to_owned();
    let limit = limit_of(params, "limit", DEFAULT_MENTIONS);
    let Some(&site) = ws.index.get(&page_node_id(&target_note, &target_page)) else {
        return Ok(json!({ "related": [], "mentions": [], "truncated": false }));
    };
    let (rel, men) = {
        let content = workspace::relations(&mut store, &ws);
        let rel: Vec<(u32, u32)> = (0..content.rel_from.len()).filter(|&i| content.rel_from[i] == site).map(|i| (content.rel_to[i], content.rel_score[i])).collect();
        let men: Vec<u32> = (0..content.men_from.len()).filter(|&i| content.men_to[i] == site).map(|i| content.men_from[i]).collect();
        (rel, men)
    };
    let mut related: Vec<Value> = Vec::new();
    for (to, score) in rel {
        let other = &ws.sites[to as usize];
        let entry = ws.entry(other);
        let page = ws.page(other);
        related.push(json!({ "note": entry.note, "pageId": page.page_id(), "title": page.title(), "noteTitle": entry.title, "score": similarity(score), "terms": store.search.content_reasons(site, to) }));
    }
    // The pages whose text names this one's title, note by note; each place in them, with its words around it.
    let title = ws.page(&ws.sites[site as usize]).title().to_owned();
    let mut naming: Vec<(usize, Vec<String>)> = Vec::new();
    for from in men {
        let other = &ws.sites[from as usize];
        let page_id = ws.page(other).page_id().to_owned();
        match naming.iter_mut().find(|(e, _)| *e == other.entry) {
            Some((_, pages)) => {
                if !pages.contains(&page_id) {
                    pages.push(page_id);
                }
            }
            None => naming.push((other.entry, vec![page_id])),
        }
    }
    let mut mentions: Vec<Value> = Vec::new();
    for (e, pages) in naming {
        let entry = &ws.entries[e];
        let slot = store.note(&entry.note, &b.config.cwd).map(|(_, slot)| slot);
        let units = slot.map(|slot| store.search.units_of(slot));
        let found: Vec<workspace::Occurrence> = workspace::occurrences(&ws, &store, e, &target_note, &target_page, Some(&title), units.as_deref()).into_iter().filter(|item| item.kind == "text" && pages.contains(&item.page_id)).collect();
        for page_id in &pages {
            let mut here: Vec<&workspace::Occurrence> = found.iter().filter(|item| item.page_id == *page_id).collect();
            let page_title = entry.pages.iter().find(|p| p.page_id() == *page_id).map_or(String::new(), |p| p.title().to_owned());
            // Words the index counts that the title's pattern does not (punctuation inside a title): the page itself.
            let fallback = workspace::Occurrence { note: entry.note.clone(), page_id: page_id.clone(), block_id: String::new(), text: title.clone(), kind: "text", item: None };
            if here.is_empty() {
                here.push(&fallback);
            }
            for item in here {
                if mentions.len() as f64 >= limit {
                    return Ok(model::obj([("related", Value::Array(related)), ("mentions", Value::Array(mentions)), ("truncated", Value::Bool(true))]));
                }
                let mut row = item.to_json();
                row.insert("noteTitle".into(), json!(entry.title));
                row.insert("pageTitle".into(), json!(page_title));
                if !item.block_id.is_empty() {
                    if let Some(snippet) = units.as_ref().and_then(|units| workspace::block_snippet(units, &item.block_id, &item.text)) {
                        row.insert("snippet".into(), snippet);
                    }
                }
                mentions.push(Value::Object(row));
            }
        }
    }
    Ok(model::obj([("related", Value::Array(related)), ("mentions", Value::Array(mentions)), ("truncated", Value::Bool(false))]))
}

pub fn workspace_pages(b: &Backend, params: &Value) -> RpcResult {
    let lib = library(b);
    let mut store = lib.fresh(b, Duration::from_millis(FRESH_MS));
    let ws = current(&mut store);
    Ok(model::obj([("pages", Value::Array(workspace::page_facts(&ws, params.get("refs"))))]))
}

pub fn workspace_search(b: &Backend, params: &Value) -> RpcResult {
    let lib = library(b);
    let mut store = lib.fresh(b, Duration::from_millis(FRESH_MS));
    let ws = current(&mut store);
    let query = params.get("query").and_then(Value::as_str).unwrap_or("");
    let scope = (ref_count(params.get("refs")) > 0).then(|| scope_pages(&ws, &parse_refs(params.get("refs")), true));
    let limit = match params.get("limit") {
        None | Some(Value::Null) => 500.0,
        Some(v) => v.as_f64().unwrap_or(f64::NAN),
    };
    Ok(workspace::text_search(&store, &ws, &b.config.cwd, query, scope.as_ref(), limit))
}

pub fn plan_replace_in_files(b: &Backend, params: &Value) -> RpcResult {
    let lib = library(b);
    let (plan, from) = match params.get("$continue") {
        Some(cont) => {
            let number = |key: &str| cont.get(key).and_then(Value::as_u64).unwrap_or(0);
            let known = lib.now().plan.clone().filter(|plan| plan.token as u64 == number("token"));
            let Some(plan) = known else { return Ok(replace::lost_plan(number("token"))) };
            (plan, number("from") as usize)
        }
        None => {
            let mut store = lib.fresh(b, Duration::ZERO);
            let ws = current(&mut store);
            (replace::plan_replace(&mut store, &ws, params, &b.config.cwd), 0)
        }
    };
    let (answer, ended) = replace::plan_part(&plan, from);
    if ended {
        let mut store = lib.now();
        if store.plan.as_ref().is_some_and(|known| known.token == plan.token) {
            store.plan = None;
        }
    }
    Ok(answer)
}

pub fn plan_rename_in_files(b: &Backend, params: &Value) -> RpcResult {
    let lib = library(b);
    let picked = {
        let mut store = lib.fresh(b, Duration::ZERO);
        let ws = current(&mut store);
        replace::pick_rename(&store, &ws, params, &b.config.cwd)
    };
    Ok(replace::plan_rename(picked))
}

pub fn replace_in_files(b: &Backend, params: &Value) -> RpcResult {
    // The library reads the changed files again on its next refresh (their mtimes moved).
    replace::replace_in_files(&b.config.home, params, &b.config.cwd)
}

pub fn undo_replace(b: &Backend, params: &Value) -> RpcResult {
    Ok(replace::undo_replace(&b.config.home, params.get("id").and_then(Value::as_str)))
}

pub fn last_replace(b: &Backend, _: &Value) -> RpcResult {
    Ok(json!({ "id": replace::last_replace_id(&b.config.home) }))
}
