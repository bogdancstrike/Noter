//! Replace across notes and link-safe rename on disk, with the view's help for what only the
//! view's code does: planning the matches in a document
//! (`shared/replaceplan.ts`), the link edits of a rename
//! (`shared/renameplan.ts`) and writing a note (`toHtml`). See
//! src/shared/requests.ts.
//!
//! - `planReplaceInFiles`: the candidates (scope, File mask, open notes
//!   left out) are counted here on every core; the notes with a match go
//!   to the view a part at a time (`$plan`), which plans them and asks for
//!   the next part until it has 5000 matches or none are left.
//! - `planRenameInFiles`: the notes that may hold a link to change (for a
//!   page: those the workspace index says link to it, and `[[…]]` typed
//!   with its title; for moved files: those naming a moved file or folder,
//!   and the notes that moved) go to the view (`$rename`), which plans.
//! - `replaceInFiles`: the files are checked and read here; a Noter
//!   note's document is changed and written out by the view (`$render`),
//!   then this writes every file as replacefiles.ts does: backed up first,
//!   atomically, all or nothing per file. `undoReplace`, `lastReplace` as
//!   there.

use super::model::{lower, same_note, stem_of, NoteEntry, NoteKey};
use super::store::{is_markdown, Record, Store};
use super::workspace::{occurrences, parse_refs, ref_count, scope_pages, Site, Workspace};
use crate::encode::{decode_entities, escape_html};
use crate::limits::PATTERN_SEARCH;
use crate::pattern::{Matcher, Patience};
use crate::replace::{count_files, Query, ReplaceFile, GAVE_UP, UNDECIDED};
use crate::rpc::filewrite;
use crate::rpc::jsfs::{basename, fs_error, join, mtime_ms, resolve};
use crate::rpc::RpcError;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;
use std::time::Instant;

/// One note the plan may read.
#[derive(Clone)]
pub struct Candidate {
    path: String,
    title: String,
    markdown: bool,
    page_ids: Option<Vec<String>>,
}

/// The candidates of the plan being read, between the view's requests for its parts.
pub struct PlanState {
    pub token: u32,
    candidates: Vec<Candidate>,
    /// `Err`: why the pattern cannot be searched for; None for an empty query.
    matcher: Result<Option<Matcher>, String>,
    include_links: bool,
    /// Notes not searched by then are given up on.
    until: Instant,
}

/// A part ends after this many candidates looked at, or this many bytes of notes sent.
const PART_FILES: usize = 2048;
const PART_BYTES: usize = 8 << 20;
/// The first part is small: a pattern that does not compile is reported by the first note.
const FIRST_PART: usize = 64;

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_secs_f64() * 1000.0)
}

/// A note as the planners read it: its text (a Markdown file's, or a Noter note's page) with
/// the mtime of this read; None when it cannot be read.
fn source_of(path: &str, title: &str, at: Option<usize>, page_ids: Option<&Vec<String>>) -> Option<(Value, usize)> {
    let meta = std::fs::metadata(path).ok()?;
    let mtime = mtime_ms(&meta);
    let bytes = std::fs::read(path).ok()?;
    let text = String::from_utf8_lossy(&bytes).into_owned();
    let size = text.len();
    let mut out = json!({ "path": path, "mtime": mtime, "title": title });
    if let Some(at) = at {
        out["at"] = json!(at);
    }
    if let Some(ids) = page_ids {
        out["pageIds"] = json!(ids);
    }
    if is_markdown(path) {
        out["markdown"] = Value::String(text);
    } else {
        out["docText"] = Value::from(crate::note::editable(&text)?);
    }
    Some((out, size))
}

fn spec_matcher(spec: &Value) -> (Result<Option<Matcher>, String>, bool) {
    let query = spec.get("query").and_then(Value::as_str).unwrap_or("");
    let options = spec.get("options").cloned().unwrap_or(Value::Null);
    let flag = |key: &str| options.get(key).is_some_and(super::workspace::truthy);
    let matcher = Matcher::new(query, flag("caseSensitive"), flag("wholeWord"), flag("regex"));
    (matcher, spec.get("includeLinks").is_some_and(super::workspace::truthy))
}

fn skip_list(params: &Value, cwd: &str) -> HashSet<String> {
    params.get("exclude").and_then(Value::as_array).map(|items| items.iter().filter_map(Value::as_str).map(|p| resolve(cwd, p)).collect()).unwrap_or_default()
}

/// `planReplaceInFiles`: the notes to look at (`planReplaceInRecords` up to the planner).
pub fn plan_replace(store: &mut Store, ws: &Workspace, params: &Value, cwd: &str) -> Arc<PlanState> {
    let skip = skip_list(params, cwd);
    let mask = super::mask::Mask::of(params.get("mask"));
    let any = ref_count(params.get("refs")) > 0;
    let in_scope = any.then(|| scope_pages(ws, &parse_refs(params.get("refs")), true));
    let mut candidates: Vec<Candidate> = Vec::new();
    for record in store.records() {
        if skip.contains(&record.path) || !mask.passes(&record.path) {
            continue;
        }
        let mut page_ids = None;
        if let Some(scope) = &in_scope {
            let ids: Vec<String> = record.entry.pages.iter().filter(|p| scope.contains(&super::model::page_node_id(&record.entry.note, &p.page_id()))).map(|p| p.page_id().to_owned()).collect();
            if ids.is_empty() {
                continue;
            }
            // Every page of the note: the whole file.
            let distinct: HashSet<&String> = ids.iter().collect();
            if distinct.len() != record.entry.pages.len() {
                let mut seen = HashSet::new();
                page_ids = Some(ids.into_iter().filter(|id| seen.insert(id.clone())).collect());
            }
        }
        candidates.push(Candidate { path: record.path.clone(), title: record.entry.title.clone(), markdown: is_markdown(&record.path), page_ids });
    }
    let (matcher, include_links) = spec_matcher(params.get("spec").unwrap_or(&Value::Null));
    static TOKENS: AtomicU32 = AtomicU32::new(1);
    let token = TOKENS.fetch_add(1, Ordering::Relaxed);
    let plan = Arc::new(PlanState { token, candidates, matcher, include_links, until: Instant::now() + PATTERN_SEARCH });
    store.plan = Some(plan.clone());
    plan
}

/// The answer for a plan another one took the place of.
pub fn lost_plan(token: u64) -> Value {
    json!({ "$plan": { "token": token, "total": 0, "next": null, "sources": [], "lost": true } })
}

/// One part of the plan: from candidate `from` on, the notes with a match (or undecided), and
/// whether it was the last. Reads and searches the files: call it with the store let go.
pub fn plan_part(state: &PlanState, from: usize) -> (Value, bool) {
    let total = state.candidates.len();
    let mut sources: Vec<Value> = Vec::new();
    let mut gave_up: Vec<&str> = Vec::new();
    let mut bytes = 0usize;
    let mut at = from.min(total);
    let mut batch = if from == 0 { FIRST_PART } else { 256 };
    let mut looked = 0usize;
    while at < total && looked < PART_FILES && bytes < PART_BYTES {
        let end = (at + batch).min(total);
        let part = &state.candidates[at..end];
        let counts: Vec<u32> = match &state.matcher {
            Ok(Some(matcher)) => {
                let files: Vec<ReplaceFile> = part.iter().map(|c| ReplaceFile { path: c.path.clone(), markdown: c.markdown, page_ids: c.page_ids.as_ref().map(|ids| ids.iter().cloned().collect()) }).collect();
                count_files(&Query { matcher, include_links: state.include_links, patience: Patience::for_note(), until: state.until }, &files, None)
            }
            _ => vec![UNDECIDED; part.len()],
        };
        for (i, (candidate, count)) in part.iter().zip(counts).enumerate() {
            if count == GAVE_UP {
                gave_up.push(&candidate.path);
            }
            if count == 0 || count == GAVE_UP {
                continue;
            }
            if let Some((source, size)) = source_of(&candidate.path, &candidate.title, Some(at + i), candidate.page_ids.as_ref()) {
                bytes += size;
                sources.push(source);
            }
        }
        looked += end - at;
        at = end;
        batch = (batch * 2).min(1024);
        if !matches!(state.matcher, Ok(Some(_))) && !sources.is_empty() {
            break; // the planner reports why the pattern does not compile
        }
    }
    let next = if at < total { json!(at) } else { Value::Null };
    let mut part = json!({ "token": state.token, "total": total, "next": next, "sources": sources });
    if !gave_up.is_empty() {
        part["gaveUp"] = json!(gave_up);
    }
    // JavaScript reads some patterns this back end does not: the view's planner has no error to tell then.
    if let (Err(error), false) = (&state.matcher, state.candidates.is_empty()) {
        part["error"] = json!(error);
    }
    (json!({ "$plan": part }), at >= total)
}

/* ------------------------------------------------------------------ *
 * Rename
 * ------------------------------------------------------------------ */

/// `encodeURIComponent`.
fn encode_component(text: &str) -> String {
    crate::markdown::js::encode_component(text)
}

/// `encodeURI`: as `encodeURIComponent`, but leaving the characters a whole address may hold.
fn encode_uri(text: &str) -> String {
    let mut out = String::new();
    for ch in text.chars() {
        if ch.is_ascii_alphanumeric() || "-_.!~*'();/?:@&=+$,#".contains(ch) {
            out.push(ch);
        } else {
            let mut buf = [0u8; 4];
            for b in ch.encode_utf8(&mut buf).bytes() {
                out.push_str(&format!("%{b:02X}"));
            }
        }
    }
    out
}

/// What a note's text must hold (any of them, case ignored) to name one of the moved files: each
/// moved path's last part and its stem, as written, encoded, or escaped in an attribute.
fn move_needles(moves: &[(String, String)]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for (from, _) in moves {
        let flat = from.replace('\\', "/");
        let name = flat.trim_end_matches('/').rsplit('/').next().unwrap_or("").to_owned();
        let stem = super::model::stem_of(Some(&name));
        for part in [name, stem] {
            if part.is_empty() {
                continue;
            }
            for form in [part.clone(), encode_component(&part), encode_uri(&part), escape_html(&part), escape_html(&encode_uri(&part)), escape_html(&encode_component(&part))] {
                let form = form.to_lowercase();
                if !out.contains(&form) {
                    out.push(form);
                }
            }
        }
    }
    out
}

/// `movedPath`: where a path is after the moves, or None.
fn moved_path(path: &str, moves: &[(String, String)]) -> Option<String> {
    let clean = path.replace('\\', "/");
    for (from, to) in moves {
        let from = from.replace('\\', "/");
        let from = from.trim_end_matches('/');
        let to = to.replace('\\', "/");
        let to = to.trim_end_matches('/');
        if clean == from {
            return Some(to.to_owned());
        }
        if let Some(rest) = clean.strip_prefix(&format!("{from}/")) {
            return Some(format!("{to}/{rest}"));
        }
    }
    None
}

/// The text a needle is looked for in: lower case, also with attributes unescaped (JSON escapes
/// read back when the note is a page).
fn may_name(text: &str, needles: &[String]) -> bool {
    let lowered = text.to_lowercase();
    if needles.iter().any(|n| lowered.contains(n.as_str())) {
        return true;
    }
    // A Noter note's document escapes some characters in its JSON (`\u003c`, `\/`): read it back.
    if let Some(json) = crate::note::doc_text(text) {
        if let Ok(value) = serde_json::from_str::<Value>(json) {
            let mut found = false;
            visit_strings(&value, &mut |s| {
                if !found {
                    let s = s.to_lowercase();
                    let unescaped = decode_entities(&s);
                    found = needles.iter().any(|n| s.contains(n.as_str()) || unescaped.contains(n.as_str()));
                }
            });
            return found;
        }
    }
    false
}

fn visit_strings(value: &Value, found: &mut dyn FnMut(&str)) {
    match value {
        Value::String(s) => found(s),
        Value::Array(items) => items.iter().for_each(|item| visit_strings(item, found)),
        Value::Object(map) => map.values().for_each(|item| visit_strings(item, found)),
        _ => {}
    }
}

/// The notes a rename may have to change: (path, title).
pub struct RenamePick {
    notes: Vec<(String, String)>,
    /// For a page: where `[[its title]]` leads (renameplan.ts `TitleInVault`).
    vault: Value,
    /// For moved files: only the notes that moved or name one of them.
    moves: Vec<(String, String)>,
}

/// `planRenameInFiles`, what the index knows: for a page the notes that link to it or have its
/// title typed as a link, for moved files every note (their text says).
pub fn pick_rename(store: &Store, ws: &Workspace, params: &Value, cwd: &str) -> RenamePick {
    let skip = skip_list(params, cwd);
    let (mut moves, mut vault) = (Vec::new(), Value::Null);
    let records: Vec<&Record> = store.records().filter(|r| !skip.contains(&r.path)).collect();
    let kind = params.get("kind").and_then(Value::as_str).unwrap_or("");
    let mut chosen: Vec<&Record> = Vec::new();
    if kind == "page" {
        let target = params.get("target").cloned().unwrap_or(Value::Null);
        let note: NoteKey = target.get("note").and_then(|n| serde_json::from_value(n.clone()).ok()).unwrap_or_default();
        let page_id = target.get("pageId").and_then(Value::as_str).unwrap_or("");
        let old = params.get("oldTitle").and_then(Value::as_str).unwrap_or("");
        let wanted = crate::markdown::js::trim(old).to_lowercase();
        vault = title_in_vault(ws, &note, page_id, old);
        let mut entry_at: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
        for (e, entry) in ws.entries.iter().enumerate() {
            if let Some(path) = entry.path.as_deref() {
                entry_at.entry(path).or_insert(e);
            }
        }
        for record in &records {
            let e = entry_at.get(record.path.as_str()).copied();
            let linked = match e {
                Some(e) => !occurrences(ws, store, e, &note, page_id, Some(old), None).is_empty(),
                None => false,
            };
            let typed = || store.search.units_of(record.slot).iter().any(|u| u.3.contains("[[") && u.3.to_lowercase().contains(&wanted));
            if linked || typed() {
                chosen.push(record);
            }
        }
        // The page's own note, for its title, when it is a file that is not open.
        if let Some(path) = note.path.as_ref().filter(|p| !p.is_empty()) {
            let path = resolve(cwd, path);
            if let Some(own) = records.iter().find(|r| r.path == path) {
                if !chosen.iter().any(|r| std::ptr::eq(*r, *own)) {
                    chosen.push(own);
                }
            }
        }
    } else {
        moves = params
            .get("moves")
            .and_then(Value::as_array)
            .map(|items| items.iter().map(|m| (m.get("from").and_then(Value::as_str).unwrap_or("").to_owned(), m.get("to").and_then(Value::as_str).unwrap_or("").to_owned())).filter(|(from, to)| from.replace('\\', "/") != to.replace('\\', "/")).collect())
            .unwrap_or_default();
        if !moves.is_empty() {
            chosen = records;
        }
    }
    RenamePick { notes: chosen.iter().map(|r| (r.path.clone(), r.entry.title.clone())).collect(), vault, moves }
}

/// Whether the first page of a title in the vault is this one, and whether another note has the title for its name.
fn title_in_vault(ws: &Workspace, note: &NoteKey, page_id: &str, title: &str) -> Value {
    let wanted = lower(title);
    // (The index may still have the page's title of a moment ago.)
    let renamed = |site: &Site| same_note(&ws.entry(site).note, note) && ws.page(site).page_id() == page_id;
    let page_first = ws.all.iter().find(|site| lower(ws.page(site).title()) == wanted || renamed(site)).is_none_or(renamed);
    let named = |entry: &NoteEntry| lower(&entry.title) == wanted || lower(&stem_of(entry.path.as_deref())) == wanted;
    let note_named = ws.entries.iter().any(|entry| !same_note(&entry.note, note) && named(entry));
    json!({ "pageFirst": page_first, "noteNamed": note_named })
}

/// `planRenameInFiles`: the notes the view's planner reads. Reads the files: call it with the store let go.
pub fn plan_rename(picked: RenamePick) -> Value {
    use rayon::prelude::*;
    let RenamePick { notes, vault, moves } = picked;
    let needles = move_needles(&moves);
    let concerned = |path: &str| {
        let named = || std::fs::read(path).map_or(true, |bytes| may_name(&String::from_utf8_lossy(&bytes), &needles));
        moves.is_empty() || moved_path(path, &moves).is_some() || named()
    };
    let sources: Vec<Value> = notes.par_iter().filter(|(path, _)| concerned(path)).filter_map(|(path, title)| source_of(path, title, None, None).map(|(source, _)| source)).collect();
    if vault.is_null() {
        return json!({ "$rename": { "sources": sources } });
    }
    json!({ "$rename": { "sources": sources, "vault": vault } })
}

/* ------------------------------------------------------------------ *
 * Writing, backups, undo (replacefiles.ts)
 * ------------------------------------------------------------------ */

const KEEP_BATCHES: usize = 30;
/// Modification times are compared to the millisecond (some file systems round).
const MTIME_SLACK: f64 = 1.0;

#[derive(serde::Serialize, serde::Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ManifestFile {
    path: String,
    backup: String,
    #[serde(serialize_with = "js_number")]
    mtime_after: f64,
    #[serde(serialize_with = "js_number")]
    size_after: f64,
    #[serde(serialize_with = "js_number")]
    count: f64,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Manifest {
    id: String,
    created: String,
    label: String,
    files: Vec<ManifestFile>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    undone: Option<bool>,
}

/// A number as `JSON.stringify` writes it (`1`, not `1.0`).
fn js_number<S: serde::Serializer>(n: &f64, s: S) -> Result<S::Ok, S::Error> {
    if n.fract() == 0.0 && n.abs() < 9.0e15 {
        s.serialize_i64(*n as i64)
    } else {
        s.serialize_f64(*n)
    }
}

fn manifest_text(manifest: &Manifest) -> String {
    let mut text = Vec::new();
    let formatter = serde_json::ser::PrettyFormatter::with_indent(b"  ");
    let mut ser = serde_json::Serializer::with_formatter(&mut text, formatter);
    serde::Serialize::serialize(manifest, &mut ser).expect("a manifest serialises");
    String::from_utf8(text).expect("JSON is UTF-8")
}

fn to_base36(mut n: u64) -> String {
    const DIGITS: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if n == 0 {
        return "0".into();
    }
    let mut out = Vec::new();
    while n > 0 {
        out.push(DIGITS[(n % 36) as usize]);
        n /= 36;
    }
    out.reverse();
    String::from_utf8(out).expect("ASCII")
}

/// `new Date().toISOString()`.
fn iso_now() -> String {
    let ms = now_ms().floor() as i64;
    let (secs, millis) = (ms.div_euclid(1000), ms.rem_euclid(1000));
    let (days, rest) = (secs.div_euclid(86400), secs.rem_euclid(86400));
    // Civil from days (Howard Hinnant's algorithm).
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{millis:03}Z", rest / 3600, rest % 3600 / 60, rest % 60)
}

/// `newId`: a batch id that sorts in the order batches were made.
fn new_id() -> String {
    static SEQUENCE: AtomicU32 = AtomicU32::new(0);
    let iso = iso_now();
    // 2026-12-20T10:11:12.345Z → 20261220-101112-345
    let stamp = format!("{}-{}-{}", iso[..10].replace('-', ""), iso[11..19].replace(':', ""), &iso[20..23]);
    let sequence = (SEQUENCE.fetch_add(1, Ordering::Relaxed) + 1) % 10000;
    let random = {
        use std::hash::{BuildHasher, Hasher};
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(now_ms().to_bits());
        let mut tail = to_base36(h.finish() % 60_466_176);
        while tail.len() < 5 {
            tail.insert(0, '0');
        }
        tail
    };
    format!("{stamp}-{sequence:04}-{random}")
}

/// `applyTextChanges`.
fn apply_text_changes(text: &str, changes: &[Value]) -> Option<String> {
    let mut out = text.to_owned();
    for change in changes {
        if change.pointer("/loc/path/0").and_then(Value::as_str) != Some("$text") {
            return None;
        }
        if change.get("before").and_then(Value::as_str) != Some(out.as_str()) {
            return None;
        }
        out = change.get("after").and_then(Value::as_str)?.to_owned();
    }
    Some(out)
}

/// A file's text, as a short stamp (the view's part of a replace checks it is still what it read).
fn stamp_of(text: &str) -> String {
    filewrite::stamp(text.as_bytes())
}

enum Next {
    Refused(String),
    Write { before: String, after: String },
    /// A Noter note whose document the view must change and write out.
    Render { text: String },
}

/// `plan` of replacefiles.ts, for one edit (`rendered`: the view's part for a Noter note).
fn plan_file(edit: &Value, path: &str, rendered: Option<&Value>) -> Result<Next, String> {
    let Ok(meta) = std::fs::metadata(path) else { return Ok(Next::Refused("The file is no longer there.".into())) };
    if let Some(expected) = edit.get("mtime").and_then(Value::as_f64) {
        if (mtime_ms(&meta) - expected).abs() > MTIME_SLACK {
            return Ok(Next::Refused("The file changed since the preview. Search again to see it as it is now.".into()));
        }
    }
    let bytes = std::fs::read(path).map_err(|e| fs_error(&e, "open", path))?;
    // Written back, a byte that is not UTF-8 would be lost.
    let Ok(before) = String::from_utf8(bytes) else { return Ok(Next::Refused("The file is not UTF-8 text, so writing it would lose characters.".into())) };
    let changes = edit.get("changes").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    if edit.get("format").and_then(Value::as_str) == Some("md") || is_markdown(path) {
        return Ok(match apply_text_changes(&before, changes) {
            Some(after) => Next::Write { before, after },
            None => Next::Refused("The file's text is not what the preview read.".into()),
        });
    }
    let Some(rendered) = rendered else { return Ok(Next::Render { text: before }) };
    if rendered.get("stamp").and_then(Value::as_str) != Some(stamp_of(&before).as_str()) {
        return Ok(Next::Refused("The file changed since the preview. Search again to see it as it is now.".into()));
    }
    if let Some(reason) = rendered.get("reason").and_then(Value::as_str) {
        return Ok(Next::Refused(reason.to_owned()));
    }
    match rendered.get("html").and_then(Value::as_str) {
        Some(html) => Ok(Next::Write { before, after: html.to_owned() }),
        None => Ok(Next::Refused("The file does not carry a Noter document.".into())),
    }
}

/// `replaceInFiles`: each file all or nothing, backed up first. Without the view's part
/// (`$rendered`) and with a Noter note among the edits, the notes' texts go to the view first.
pub fn replace_in_files(home: &str, params: &Value, cwd: &str) -> Result<Value, RpcError> {
    let edits = params.get("edits").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]);
    let label = params.get("label").and_then(Value::as_str).unwrap_or("Replace across notes");
    let rendered: Option<Vec<Value>> = params.get("$rendered").and_then(Value::as_array).cloned();
    let root = undo_root(home);

    if rendered.is_none() {
        // First the reads: a Noter note's document is the view's to change.
        let mut render: Vec<Value> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        for (index, edit) in edits.iter().enumerate() {
            let Some(path) = edit.get("path").and_then(Value::as_str).filter(|p| !p.is_empty()) else { continue };
            let path = resolve(cwd, path);
            if !seen.insert(path.clone()) {
                continue;
            }
            if let Ok(Next::Render { text }) = plan_file(edit, &path, None) {
                let mut item = json!({ "index": index, "stamp": stamp_of(&text) });
                if let Some(doc) = crate::note::editable(&text) {
                    item["docText"] = Value::from(doc);
                }
                render.push(item);
            }
        }
        if !render.is_empty() {
            return Ok(super::model::obj([("$render", Value::Array(render))]));
        }
    }
    let by_index = |index: usize| rendered.as_ref().and_then(|list| list.iter().find(|r| r.get("index").and_then(Value::as_u64) == Some(index as u64)));

    let id = new_id();
    let dir = join(&root, &id);
    let mut applied: Vec<Value> = Vec::new();
    let mut refused: Vec<Value> = Vec::new();
    let mut manifest = Manifest { id: id.clone(), created: iso_now(), label: label.to_owned(), files: Vec::new(), undone: None };
    let mut seen: HashSet<String> = HashSet::new();
    for (index, edit) in edits.iter().enumerate() {
        let Some(path) = edit.get("path").and_then(Value::as_str).filter(|p| !p.is_empty()) else { continue };
        let path = resolve(cwd, path);
        let count = edit.get("count").and_then(Value::as_f64).unwrap_or(0.0);
        if !seen.insert(path.clone()) {
            refused.push(json!({ "path": path, "reason": "The file was named twice in one replace." }));
            continue;
        }
        let rendered = by_index(index).cloned().unwrap_or_else(|| json!({ "reason": "The file does not carry a Noter document.", "stamp": "" }));
        let next = match plan_file(edit, &path, Some(&rendered)) {
            Ok(next) => next,
            Err(reason) => Next::Refused(reason),
        };
        let (before, after) = match next {
            Next::Refused(reason) | Next::Render { text: reason } => {
                refused.push(json!({ "path": path, "reason": reason }));
                continue;
            }
            Next::Write { before, after } => (before, after),
        };
        if after == before {
            continue;
        }
        let mut written = false;
        let attempt = (|| -> Result<(), String> {
            let backup = join(&dir, &format!("{}-{}", manifest.files.len() + 1, basename(&path)));
            filewrite::save(&backup, before.as_bytes())?;
            // Written before the note, so a crash between the two still leaves a way back.
            manifest.files.push(ManifestFile { path: path.clone(), backup, mtime_after: 0.0, size_after: 0.0, count });
            filewrite::save(&join(&dir, "manifest.json"), manifest_text(&manifest).as_bytes())?;
            filewrite::save(&path, after.as_bytes())?;
            written = true;
            let meta = std::fs::metadata(&path).map_err(|e| fs_error(&e, "stat", &path))?;
            let last = manifest.files.last_mut().expect("just pushed");
            last.mtime_after = mtime_ms(&meta);
            last.size_after = meta.len() as f64;
            Ok(())
        })();
        match attempt {
            Ok(()) => applied.push(json!({ "path": path, "count": count })),
            Err(reason) => {
                if written {
                    applied.push(json!({ "path": path, "count": count }));
                } else {
                    manifest.files.retain(|file| file.path != path);
                    refused.push(json!({ "path": path, "reason": reason }));
                }
            }
        }
    }
    let mut out_id = Value::Null;
    if !manifest.files.is_empty() {
        let _ = filewrite::save(&join(&dir, "manifest.json"), manifest_text(&manifest).as_bytes());
        out_id = json!(id);
        prune(&root);
    } else if std::path::Path::new(&dir).exists() {
        let _ = std::fs::remove_dir_all(&dir);
    }
    Ok(json!({ "id": out_id, "applied": applied, "refused": refused }))
}

/// `UNDO_ROOT`: `~/.cache/noter/replace-undo`.
pub fn undo_root(home: &str) -> String {
    join(home, ".cache/noter/replace-undo")
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn read_manifest(root: &str, id: &str) -> Option<Manifest> {
    if !valid_id(id) {
        return None;
    }
    let text = std::fs::read(join(&join(root, id), "manifest.json")).ok()?;
    serde_json::from_slice(&text).ok()
}

fn batch_ids(root: &str) -> Vec<String> {
    let Ok(items) = std::fs::read_dir(root) else { return Vec::new() };
    let mut ids: Vec<String> = items.flatten().map(|item| item.file_name().to_string_lossy().into_owned()).filter(|name| valid_id(name)).collect();
    ids.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    ids
}

/// `lastReplaceId`: the newest batch not yet undone.
pub fn last_replace_id(home: &str) -> Option<String> {
    let root = undo_root(home);
    batch_ids(&root).into_iter().rev().find(|id| read_manifest(&root, id).is_some_and(|m| m.undone != Some(true) && !m.files.is_empty()))
}

/// `undoReplace`.
pub fn undo_replace(home: &str, id: Option<&str>) -> Value {
    let root = undo_root(home);
    let batch = match id {
        Some(id) => Some(id.to_owned()),
        None => last_replace_id(home),
    };
    let Some(mut manifest) = batch.and_then(|batch| read_manifest(&root, &batch)) else {
        return json!({ "ok": false, "restored": [], "refused": [], "message": "There is no replace to undo." });
    };
    if manifest.undone == Some(true) {
        return json!({ "ok": false, "restored": [], "refused": [], "message": "That replace was already undone." });
    }
    let mut restored: Vec<String> = Vec::new();
    let mut refused: Vec<Value> = Vec::new();
    for file in &manifest.files {
        if !std::path::Path::new(&file.backup).exists() {
            refused.push(json!({ "path": file.path, "reason": "Its backup is missing." }));
            continue;
        }
        match std::fs::metadata(&file.path) {
            Ok(now) => {
                if (mtime_ms(&now) - file.mtime_after).abs() > MTIME_SLACK || now.len() as f64 != file.size_after {
                    refused.push(json!({ "path": file.path, "reason": format!("It was changed after the replace; its backup is kept at {}.", file.backup) }));
                    continue;
                }
            }
            Err(_) => {
                refused.push(json!({ "path": file.path, "reason": format!("It is no longer there; its backup is kept at {}.", file.backup) }));
                continue;
            }
        }
        let result = std::fs::read(&file.backup).map_err(|e| fs_error(&e, "open", &file.backup)).and_then(|bytes| filewrite::save(&file.path, String::from_utf8_lossy(&bytes).as_bytes()));
        match result {
            Ok(()) => restored.push(file.path.clone()),
            Err(reason) => refused.push(json!({ "path": file.path, "reason": reason })),
        }
    }
    manifest.undone = Some(true);
    let _ = filewrite::save(&join(&join(&root, &manifest.id), "manifest.json"), manifest_text(&manifest).as_bytes());
    let plural = |n: usize| if n == 1 { "" } else { "s" };
    let message = if refused.is_empty() {
        format!("Restored {} file{}.", restored.len(), plural(restored.len()))
    } else {
        format!("Restored {} file{}; {} could not be restored.", restored.len(), plural(restored.len()), refused.len())
    };
    json!({ "ok": !restored.is_empty() || manifest.files.is_empty(), "restored": restored, "refused": refused, "message": message })
}

/// Keeps the newest batches only.
fn prune(root: &str) {
    let ids = batch_ids(root);
    let old = ids.len().saturating_sub(KEEP_BATCHES);
    for id in &ids[..old] {
        let _ = std::fs::remove_dir_all(join(root, id));
    }
}
