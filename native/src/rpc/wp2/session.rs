//! Sessions and workspace files (shared/panes.ts
//! `normalizeSavedLayout`): the tabs open when Noter closed, kept in
//! `~/Noter/session.json`, and the same record saved where the person
//! chose as `<name>.noter-workspace`. Everything read back is checked
//! field by field (`normalizeSession`), so a damaged file gives fewer
//! tabs, never a failed start.

use super::drafts::{drafts_dir, WRITES};
use super::{full, iso_now, json_error, obj_set, parse_js, safe_key, stringify_pretty, to_j, to_value};
use crate::note::js::to_num;
use crate::note::json::J;
use crate::rpc::filewrite::{self, Written};
use crate::rpc::jsfs::{self, basename, dirname, exists, join};
use crate::rpc::{taken, Backend, RpcResult};
use serde_json::{json, Value};
use std::borrow::Cow;
use std::collections::HashMap;

/// More tabs than anyone keeps open; a bound on what a bad file can ask for.
pub const SESSION_TAB_LIMIT: usize = 100;
/// shared/panes.ts `MAX_PANES`, `MAX_DEPTH`, `MIN_RATIO`.
const MAX_PANES: usize = 16;
const MAX_DEPTH: usize = 8;
const MIN_RATIO: f64 = 0.1;

#[derive(Debug, Clone, PartialEq)]
pub struct Tab {
    pub path: Option<String>,
    pub draft: Option<String>,
    pub format: &'static str,
    pub page_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Pane {
    Leaf { tab: usize, page_id: Option<String> },
    Split { direction: &'static str, ratio: f64, a: Box<Pane>, b: Box<Pane> },
}

#[derive(Debug, Clone, PartialEq)]
pub struct Layout {
    pub root: Pane,
    pub active: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Session {
    pub active: usize,
    pub tabs: Vec<Tab>,
    pub saved_at: String,
    pub layout: Option<Layout>,
}

fn opt_str(value: Option<&str>) -> J<'static> {
    value.map_or(J::Null, |s| J::Str(Cow::Owned(s.to_string())))
}

impl Pane {
    fn to_j(&self) -> J<'static> {
        match self {
            Pane::Leaf { tab, page_id } => J::obj([("tab", J::Num(*tab as f64)), ("pageId", opt_str(page_id.as_deref()))]),
            Pane::Split { direction, ratio, a, b } => J::obj([("direction", J::s(*direction)), ("ratio", J::Num(*ratio)), ("a", a.to_j()), ("b", b.to_j())]),
        }
    }
}

impl Layout {
    fn to_j(&self) -> J<'static> {
        J::obj([("root", self.root.to_j()), ("active", J::Num(self.active as f64))])
    }
}

impl Session {
    /// The record as `JSON.stringify` lists it: version, active, tabs, savedAt, then layout when there is one.
    pub fn to_j(&self) -> J<'static> {
        let tabs = self
            .tabs
            .iter()
            .map(|tab| J::obj([("path", opt_str(tab.path.as_deref())), ("draft", opt_str(tab.draft.as_deref())), ("format", J::s(tab.format)), ("pageId", opt_str(tab.page_id.as_deref()))]))
            .collect();
        let mut fields = vec![("version", J::Num(1.0)), ("active", J::Num(self.active as f64)), ("tabs", J::Arr(tabs)), ("savedAt", J::Str(Cow::Owned(self.saved_at.clone())))];
        if let Some(layout) = &self.layout {
            fields.push(("layout", layout.to_j()));
        }
        J::obj_vec(fields)
    }
}

/// `Number.isInteger(value)` for a number field.
fn integer(value: Option<&J<'_>>) -> Option<f64> {
    match value {
        Some(J::Num(n)) if n.is_finite() && n.fract() == 0.0 => Some(*n),
        _ => None,
    }
}

/// `clampRatio(ratio)`.
fn clamp_ratio(ratio: f64) -> f64 {
    if !ratio.is_finite() {
        return 0.5;
    }
    (1.0 - MIN_RATIO).min(MIN_RATIO.max(ratio))
}

/// `normalizeSavedLayout(raw, tabCount, remap)`.
pub fn normalize_layout(raw: Option<&J<'_>>, tab_count: usize, remap: &dyn Fn(f64) -> Option<usize>) -> Option<Layout> {
    let input = raw.filter(|r| r.is_object())?;
    fn walk(value: Option<&J<'_>>, depth: usize, count: &mut usize, tab_count: usize, remap: &dyn Fn(f64) -> Option<usize>) -> Option<Pane> {
        let node = value.filter(|v| v.is_object())?;
        if depth > MAX_DEPTH || *count >= MAX_PANES {
            return None;
        }
        if let Some(J::Num(_)) = node.get("tab") {
            let tab = integer(node.get("tab"))?;
            let tab = remap(tab).filter(|t| *t < tab_count)?;
            *count += 1;
            let page_id = node.get("pageId").and_then(J::as_str).filter(|s| !s.is_empty()).map(String::from);
            return Some(Pane::Leaf { tab, page_id });
        }
        let direction = match node.get("direction").and_then(J::as_str) {
            Some("row") => "row",
            Some("column") => "column",
            _ => return None,
        };
        let a = walk(node.get("a"), depth + 1, count, tab_count, remap);
        let b = walk(node.get("b"), depth + 1, count, tab_count, remap);
        match (a, b) {
            (Some(a), Some(b)) => Some(Pane::Split { direction, ratio: clamp_ratio(to_num(node.get("ratio"))), a: Box::new(a), b: Box::new(b) }),
            (a, b) => a.or(b),
        }
    }
    let mut count = 0;
    let root = walk(input.get("root"), 0, &mut count, tab_count, remap)?;
    if count < 2 {
        return None;
    }
    let active = integer(input.get("active")).unwrap_or(0.0);
    Some(Layout { root, active: active.max(0.0).min((count - 1) as f64) as usize })
}

/// The draft key as `drafts.ts` makes it a file name.
fn draft_key(value: Option<&J<'_>>) -> Option<String> {
    let safe = safe_key(value?.as_str()?);
    (!safe.is_empty()).then_some(safe)
}

/// `remap` for a map of old tab index → new.
fn remapper(kept: &HashMap<usize, usize>) -> impl Fn(f64) -> Option<usize> + '_ {
    move |tab: f64| if tab >= 0.0 && tab < usize::MAX as f64 { kept.get(&(tab as usize)).copied() } else { None }
}

/// `normalizeSession(raw)`.
pub fn normalize_session(raw: &J<'_>) -> Session {
    let list = raw.get("tabs").and_then(J::as_arr).unwrap_or(&[]);
    let raw_active = integer(raw.get("active")).unwrap_or(0.0);
    let mut tabs: Vec<Tab> = Vec::new();
    let mut paths: Vec<String> = Vec::new();
    let mut kept: HashMap<usize, usize> = HashMap::new();
    let mut active = 0;
    for (index, entry) in list.iter().enumerate() {
        if tabs.len() >= SESSION_TAB_LIMIT || !entry.is_object() {
            continue;
        }
        let path = entry.get("path").and_then(J::as_str).filter(|p| !crate::js::trim(p).is_empty()).map(String::from);
        let draft = draft_key(entry.get("draft"));
        if path.is_none() && draft.is_none() {
            continue;
        }
        if let Some(path) = &path {
            if paths.contains(path) && draft.is_none() {
                continue;
            }
            paths.push(path.clone());
        }
        if index as f64 <= raw_active {
            active = tabs.len();
        }
        kept.insert(index, tabs.len());
        let format = if entry.get("format").and_then(J::as_str) == Some("mspdi") { "mspdi" } else { "noter" };
        let page_id = entry.get("pageId").and_then(J::as_str).filter(|s| !s.is_empty()).map(String::from);
        tabs.push(Tab { path, draft, format, page_id });
    }
    let layout = normalize_layout(raw.get("layout"), tabs.len(), &remapper(&kept));
    let active = if tabs.is_empty() { 0 } else { active.min(tabs.len() - 1) };
    let saved_at = raw.get("savedAt").and_then(J::as_str).unwrap_or("").to_string();
    Session { active, tabs, saved_at, layout }
}

/// `pruneSession(session, exists, hasDraft)`: the session left and the paths that went missing.
pub fn prune_session(session: &Session, exists: &dyn Fn(&str) -> bool, has_draft: &dyn Fn(&str) -> bool) -> (Session, Vec<String>) {
    let mut missing = Vec::new();
    let mut tabs = Vec::new();
    let mut kept: HashMap<usize, usize> = HashMap::new();
    let mut active = 0;
    for (index, tab) in session.tabs.iter().enumerate() {
        let draft = tab.draft.clone().filter(|key| has_draft(key));
        let path_there = tab.path.as_deref().is_some_and(exists);
        if draft.is_none() && !path_there {
            if let Some(path) = &tab.path {
                missing.push(path.clone());
            }
            continue;
        }
        if index <= session.active {
            active = tabs.len();
        }
        kept.insert(index, tabs.len());
        tabs.push(Tab { draft, ..tab.clone() });
    }
    let old = session.layout.as_ref().map(Layout::to_j);
    let layout = normalize_layout(old.as_ref(), tabs.len(), &remapper(&kept));
    let active = if tabs.is_empty() { 0 } else { active.min(tabs.len() - 1) };
    (Session { active, tabs, saved_at: session.saved_at.clone(), layout }, missing)
}

/// What a session's file holds: the tabs, and when.
fn session_text(session: Option<&Value>) -> String {
    // `{ ...session, savedAt: new Date().toISOString() }`
    let mut fields = match session.map(to_j) {
        Some(J::Obj(fields)) => fields,
        _ => Vec::new(),
    };
    obj_set(&mut fields, Cow::Borrowed("savedAt"), J::Str(Cow::Owned(iso_now())));
    stringify_pretty(&normalize_session(&J::Obj(fields)).to_j())
}

pub fn session_path(b: &Backend) -> String {
    join(&b.root_dir(), "session.json")
}

pub fn save_session(b: &Backend, params: &Value) -> RpcResult {
    let _one = WRITES.lock().unwrap_or_else(|e| e.into_inner());
    match filewrite::save(&full(b, &session_path(b)), session_text(params.get("session")).as_bytes()) {
        Ok(()) => Ok(json!({ "ok": true })),
        Err(message) => {
            eprintln!("Could not write the session: {message}");
            Ok(json!({ "ok": false }))
        }
    }
}

fn answer(session: Option<&Session>, missing: &[String]) -> Value {
    json!({ "session": session.map_or(Value::Null, |s| to_value(&s.to_j())), "missing": missing })
}

pub fn load_session(b: &Backend, _: &Value) -> RpcResult {
    let Some(raw) = std::fs::read(full(b, &session_path(b))).ok().and_then(|bytes| parse_js(&String::from_utf8_lossy(&bytes))) else {
        return Ok(answer(None, &[]));
    };
    let drafts = drafts_dir(b);
    let (session, missing) = prune_session(&normalize_session(&raw), &|file| exists(&full(b, file)), &|key| exists(&full(b, &join(&drafts, &format!("{key}.json")))));
    Ok(answer(Some(&session), &missing))
}

/// A workspace file's extension.
pub const WORKSPACE_EXTENSION: &str = ".noter-workspace";

/// `text` without `suffix` at its end, ASCII case ignored.
fn strip_suffix_ci<'t>(text: &'t str, suffix: &str) -> &'t str {
    let n = suffix.len();
    if text.len() >= n && text.is_char_boundary(text.len() - n) && text[text.len() - n..].eq_ignore_ascii_case(suffix) {
        &text[..text.len() - n]
    } else {
        text
    }
}

/// `workspaceFileName(name)`.
pub fn workspace_file_name(name: &str) -> Result<String, String> {
    let base = basename(crate::js::trim(name));
    let stem = strip_suffix_ci(strip_suffix_ci(&base, WORKSPACE_EXTENSION), ".json");
    if stem.is_empty() {
        return Err("A workspace needs a name.".into());
    }
    Ok(format!("{stem}{WORKSPACE_EXTENSION}"))
}

/// The session's tabs with their drafts left out (`{ ...tab, draft: null }`).
fn without_drafts(session: Option<&Value>) -> Result<Value, String> {
    let mut session = session.filter(|s| s.is_object()).cloned().ok_or("The workspace has no tabs to save.")?;
    let tabs = session.get_mut("tabs").and_then(Value::as_array_mut).ok_or("The workspace has no tabs to save.")?;
    for tab in tabs.iter_mut() {
        if !tab.is_object() {
            *tab = json!({});
        }
        tab.as_object_mut().unwrap().insert("draft".into(), Value::Null);
    }
    Ok(session)
}

/// The path, and whether it was written there.
fn write_workspace(b: &Backend, params: &Value) -> Result<(String, Written), String> {
    let directory = params.get("directory").and_then(Value::as_str).unwrap_or("");
    if directory.is_empty() {
        return Err("No folder to save in.".into());
    }
    let filename = params.get("filename").and_then(Value::as_str).unwrap_or("");
    let path = join(directory, &workspace_file_name(filename)?);
    let session = without_drafts(params.get("session"))?;
    let full = full(b, &path);
    filewrite::make_folder(&dirname(&full))?;
    let written = filewrite::write(&full, session_text(Some(&session)).as_bytes(), taken::existing(params))?;
    Ok((path, written))
}

pub fn save_workspace(b: &Backend, params: &Value) -> RpcResult {
    Ok(match write_workspace(b, params) {
        Ok((path, Written::Done)) => json!({ "ok": true, "path": path, "message": format!("Saved the workspace {}", basename(&path)) }),
        Ok((path, Written::Taken)) => json!({ "ok": false, "path": null, "message": taken::message(&path), "taken": taken::taken(&full(b, &path), WORKSPACE_EXTENSION) }),
        Err(message) => json!({ "ok": false, "path": null, "message": format!("Could not save the workspace: {message}") }),
    })
}

pub fn open_workspace(b: &Backend, params: &Value) -> RpcResult {
    let path = params.get("path").and_then(Value::as_str).unwrap_or("");
    let failed = |why: String| json!({ "session": null, "missing": [], "message": format!("Could not read {}: {why}", basename(path)) });
    let text = match jsfs::read(&full(b, path)) {
        Ok(bytes) => String::from_utf8_lossy(&bytes).into_owned(),
        // `readFileSync` names the path as it was given.
        Err(message) => return Ok(failed(message.replace(&full(b, path), path))),
    };
    let Some(raw) = parse_js(&text) else { return Ok(failed(json_error(&text))) };
    let mut clean = normalize_session(&raw);
    for tab in &mut clean.tabs {
        tab.draft = None;
    }
    let (session, missing) = prune_session(&clean, &|file| exists(&full(b, file)), &|_| false);
    let mut out = answer(Some(&session), &missing);
    out["message"] = Value::from("");
    Ok(out)
}
