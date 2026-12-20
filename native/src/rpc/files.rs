//! Files, settings and the recent list: bun/files.ts and the handlers
//! bun/index.ts declares for them (open, save, the in-app file dialogs,
//! the window title), and bun/openqueue.ts's `takeOpenRequests`.
//!
//! Opening reads Noter's own notes (`.noter.html`, `.noter`, `.html`,
//! `.json`) with the Rust note reader (crate::note). Where that reader
//! declines (a project plan, values it cannot carry), the answer holds
//! `docText`, the document's JSON as found in the file, and the view's
//! transport reads it with `fromHtml` (src/mainview/transport.ts,
//! `AFTER`). Markdown, canvases, folders, documents (.docx, .pdf, …) and
//! project files are work package 3's (wp3.rs): they answer a recipe (`build`).

use super::collate::locale_compare;
use super::jsfs::{self, basename, dirname, exists, join, resolve};
use super::settings::{self, default_settings, normalize_settings, Settings};
use super::{opt_str, req_str, wp3, Backend, OpenDialog, RpcError, RpcResult};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::PathBuf;

pub const APP_NAME: &str = "Noter";
const RECENT_LIMIT: usize = 10;

/// preferences.json: the recent list, the welcome flag and the settings.
pub struct Prefs {
    pub path: PathBuf,
    pub root: String,
    /// As read: JavaScript keeps whatever the file's array held.
    pub recent: Vec<Value>,
    pub seen: bool,
    pub settings: Settings,
    /// `DEFAULT_SETTINGS` for this home and user.
    pub defaults: Settings,
}

#[derive(Serialize)]
struct PrefsFile<'a> {
    recent: &'a [Value],
    seen: bool,
    settings: &'a Settings,
}

/// The OS user's name (`os.userInfo().username`), "Me" when there is none.
pub fn os_user_name() -> String {
    // SAFETY: getpwuid_r writes into the buffers given; the name is read before they go.
    unsafe {
        let mut pwd: libc::passwd = std::mem::zeroed();
        let mut buf = vec![0 as libc::c_char; 4096];
        let mut out: *mut libc::passwd = std::ptr::null_mut();
        if libc::getpwuid_r(libc::getuid(), &mut pwd, buf.as_mut_ptr(), buf.len(), &mut out) == 0 && !out.is_null() && !pwd.pw_name.is_null() {
            let name = std::ffi::CStr::from_ptr(pwd.pw_name).to_string_lossy().into_owned();
            if !name.is_empty() {
                return name;
            }
        }
    }
    "Me".into()
}

impl Prefs {
    /// `readPrefs()`.
    pub fn read(home: &std::path::Path, config: &super::Config) -> Prefs {
        let root = jsfs::join(&home.to_string_lossy(), "Noter");
        let path = PathBuf::from(jsfs::join(&root, "preferences.json"));
        let defaults = default_settings(&root, &config.user_name);
        let parsed: Option<Value> = std::fs::read(&path).ok().and_then(|bytes| String::from_utf8(bytes).ok()).and_then(|text| serde_json::from_str(&text).ok());
        match parsed {
            Some(parsed) => {
                let recent = parsed.get("recent").and_then(Value::as_array).map(|list| list.iter().take(RECENT_LIMIT).cloned().collect()).unwrap_or_default();
                let seen = parsed.get("seen").and_then(Value::as_bool) == Some(true);
                let settings = normalize_settings(parsed.get("settings"), &defaults);
                Prefs { path, root, recent, seen, settings, defaults }
            }
            None => Prefs { path, root, recent: vec![], seen: false, settings: defaults.clone(), defaults },
        }
    }

    /// `writePrefs()`: never fatal.
    pub fn write(&self) {
        let file = PrefsFile { recent: &self.recent, seen: self.seen, settings: &self.settings };
        let mut text = Vec::new();
        let formatter = serde_json::ser::PrettyFormatter::with_indent(b"  ");
        let mut ser = serde_json::Serializer::with_formatter(&mut text, formatter);
        if file.serialize(&mut ser).is_err() {
            return;
        }
        let _ = jsfs::mkdir_all(&self.root);
        let _ = std::fs::write(&self.path, text);
    }

    pub fn remember(&mut self, path: &str) {
        self.recent.retain(|entry| entry.as_str() != Some(path));
        self.recent.insert(0, Value::from(path));
        self.recent.truncate(RECENT_LIMIT);
        self.write();
    }
}

pub(crate) fn title_for(path: Option<&str>) -> String {
    match path {
        None => APP_NAME.into(),
        Some(path) => format!("{APP_NAME}  {}", basename(path)),
    }
}

pub(crate) fn home_directory_of(b: &Backend) -> String {
    let root = b.root_dir();
    if exists(&root) {
        root
    } else {
        b.config.home.clone()
    }
}

/* ---- settings and the recent list ---- */

pub fn file_info(b: &Backend, _: &Value) -> RpcResult {
    let prefs = b.prefs.lock().unwrap();
    let recent: Vec<&Value> = prefs.recent.iter().filter(|entry| entry.as_str().is_some_and(exists)).collect();
    Ok(json!({ "recent": recent, "firstRun": !prefs.seen }))
}

pub fn clear_recent(b: &Backend, _: &Value) -> RpcResult {
    let mut prefs = b.prefs.lock().unwrap();
    prefs.recent.clear();
    prefs.write();
    Ok(json!({ "ok": true }))
}

pub fn settings(b: &Backend, _: &Value) -> RpcResult {
    let prefs = b.prefs.lock().unwrap();
    Ok(json!({ "settings": prefs.settings, "system": b.host.system_scheme(), "fontStamp": font_stamp(&b.home) }))
}

pub fn update_settings(b: &Backend, change: &Value) -> RpcResult {
    let mut prefs = b.prefs.lock().unwrap();
    // `{ ...settings, ...change }`
    let mut merged = serde_json::to_value(&prefs.settings).expect("settings serialise");
    if let (Some(into), Some(change)) = (merged.as_object_mut(), change.as_object()) {
        for (key, value) in change {
            into.insert(key.clone(), value.clone());
        }
    }
    prefs.settings = normalize_settings(Some(&merged), &prefs.defaults);
    prefs.write();
    Ok(json!({ "settings": prefs.settings }))
}

pub fn home_directory(b: &Backend, _: &Value) -> RpcResult {
    Ok(json!({ "path": home_directory_of(b) }))
}

/* ---- the in-app file dialogs ---- */

/// `looksLikeNote(name)`.
pub fn looks_like_note(name: &str) -> bool {
    let lower = name.to_lowercase();
    [".noter", ".noter.html", ".html", ".noter.json", ".json", ".xml", ".csv", ".xlsx", ".xlsm"].iter().any(|ext| lower.ends_with(ext))
        || settings::constants().project_extensions.iter().any(|ext| lower.ends_with(ext.as_str()))
}

pub fn list_directory(b: &Backend, params: &Value) -> RpcResult {
    let wanted = opt_str(params, "path").filter(|p| !crate::js::trim(p).is_empty());
    let kind = opt_str(params, "kind").unwrap_or("notes");
    let target = resolve(&b.config.cwd, &wanted.map(String::from).unwrap_or_else(|| home_directory_of(b)));
    let parent_path = dirname(&target);
    let parent = if parent_path == target { Value::Null } else { Value::from(parent_path) };
    let Ok(dir) = std::fs::read_dir(&target) else {
        return Ok(json!({ "path": target, "parent": parent, "entries": [] }));
    };
    let mut folders: Vec<(String, String)> = Vec::new();
    let mut notes: Vec<(String, String)> = Vec::new();
    for entry in dir.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let full = join(&target, &name);
        let Ok(meta) = std::fs::metadata(&full) else { continue };
        if meta.is_dir() {
            folders.push((name, full));
        } else if if kind == "workspaces" { name.to_lowercase().ends_with(".noter-workspace") } else { looks_like_note(&name) } {
            notes.push((name, full));
        }
    }
    folders.sort_by(|a, b| locale_compare(&a.0, &b.0));
    notes.sort_by(|a, b| locale_compare(&a.0, &b.0));
    let entries: Vec<Value> = folders
        .into_iter()
        .map(|(name, path)| json!({ "name": name, "path": path, "isDirectory": true }))
        .chain(notes.into_iter().map(|(name, path)| json!({ "name": name, "path": path, "isDirectory": false })))
        .collect();
    Ok(json!({ "path": target, "parent": parent, "entries": entries }))
}

/* ---- native panels ---- */

/// `dialogFilter(extensions)` on Linux: each extension as a GTK glob, lower and upper case.
pub fn dialog_filter(extensions: &[&str]) -> String {
    let mut bare: Vec<String> = Vec::new();
    for ext in extensions {
        let e = ext.trim_start_matches('.').to_lowercase();
        if !bare.contains(&e) {
            bare.push(e);
        }
    }
    bare.iter().flat_map(|e| [format!("*.{e}"), format!("*.{}", e.to_uppercase())]).collect::<Vec<_>>().join(",")
}

fn chosen(paths: Vec<String>) -> Vec<String> {
    paths.into_iter().filter(|p| !p.is_empty()).collect()
}

/// index.ts `pickFolder()`.
pub fn pick_folder_path(b: &Backend) -> Option<String> {
    let options = OpenDialog { starting_folder: home_directory_of(b), allowed_file_types: None, can_choose_files: false, can_choose_directory: true, allows_multiple_selection: false };
    chosen(b.host.open_dialog(&options)).into_iter().next()
}

pub fn pick_folder(b: &Backend, _: &Value) -> RpcResult {
    Ok(json!({ "path": pick_folder_path(b) }))
}

/* ---- opening ---- */

/// What a file opened as: a document (as JSON text the view parses), one the view must read itself,
/// or a recipe the view builds the note from (work package 3, shared/importbuild.ts `buildDoc`).
pub(crate) enum Read {
    Doc(String),
    /// The note reader declined; the document's JSON as found in the file.
    Text(String),
    /// Markdown, a canvas, a folder, a document or a plan: what the readers found, for the view to make the note of.
    Build(Value),
}

/// `readAny`'s answer.
pub(crate) struct Opened {
    /// The note's path: None for a new note (an import, Markdown, a plan from .mpp).
    pub path: Option<String>,
    pub read: Read,
    pub format: Option<&'static str>,
    pub message: Option<String>,
    /// False where the view's build is known to throw (the Bun side's `readAny` would have): no title is set.
    pub succeeds: bool,
    /// The note's title where the read does not carry it (a recipe's).
    pub title: Option<String>,
}

/// `readDoc(path)`: the note's document, or why not. Remembers it in the recent list.
pub(crate) fn read_doc(b: &Backend, path: &str, remember: bool) -> Result<Read, String> {
    let bytes = jsfs::read(path)?;
    let missing = || format!("{} does not carry a Noter document.", basename(path));
    let read = match std::str::from_utf8(&bytes) {
        Ok(text) => match crate::note::read_text(text) {
            Ok(json) if json == "null" => return Err(missing()),
            Ok(json) => Read::Doc(json),
            Err(_) => declined(text).ok_or_else(missing)?,
        },
        Err(_) => declined(&String::from_utf8_lossy(&bytes)).ok_or_else(missing)?,
    };
    if remember {
        b.prefs.lock().unwrap().remember(&resolve(&b.config.cwd, path));
    }
    Ok(read)
}

/// A note the Rust reader declines: its JSON for the view to read, or None where `fromHtml` gives null.
fn declined(text: &str) -> Option<Read> {
    let json = crate::note::doc_text(text)?;
    let value: Value = serde_json::from_str(json).ok()?;
    let object = value.as_object()?;
    // `normalizeDoc`: pages, or a version 1 drawing's elements.
    if object.get("pages").is_some_and(Value::is_array) || object.get("elements").is_some_and(Value::is_array) {
        Some(Read::Text(json.to_string()))
    } else {
        None
    }
}

/// index.ts `readAny(path, planOnly)`.
pub(crate) fn read_any(b: &Backend, path: &str, plan_only: bool) -> Result<Opened, RpcError> {
    let full = resolve(&b.config.cwd, path);
    if wp3::is_vault_source(&full) {
        return wp3::open_vault_source(b, &full);
    }
    if !plan_only && wp3::is_importable(&full) {
        return wp3::open_import(b, &full);
    }
    if wp3::is_project_file(&full) {
        return wp3::open_project_file(b, &full);
    }
    let read = read_doc(b, &full, true).map_err(RpcError::Failed)?;
    Ok(Opened { path: Some(full), read, format: None, message: None, succeeds: true, title: None })
}

pub(crate) fn with_doc(mut out: serde_json::Map<String, Value>, read: Read) -> Value {
    match read {
        Read::Doc(json) => out.insert("doc".into(), serde_json::from_str(&json).expect("the note reader writes JSON")),
        Read::Text(text) => out.insert("docText".into(), Value::from(text)),
        Read::Build(recipe) => out.insert("build".into(), recipe),
    };
    Value::Object(out)
}

/// A note's own bytes read as `readDoc` does, or None where they carry no document (an import reads them as HTML).
pub(crate) fn read_note_bytes(bytes: &[u8]) -> Option<Read> {
    let text = String::from_utf8_lossy(bytes);
    match crate::note::read_text(&text) {
        Ok(json) if json == "null" => None,
        Ok(json) => Some(Read::Doc(json)),
        Err(_) => declined(&text),
    }
}

fn cancelled(message: &str) -> Value {
    json!({ "cancelled": true, "path": null, "doc": null, "message": message })
}

/// index.ts `pickNotes(multiple)`.
pub(crate) fn pick_notes(b: &Backend, multiple: bool) -> Vec<String> {
    pick_notes_with(b, multiple, &[])
}

/// The open panel, also offering the extensions plugins' file types read in the view.
pub(crate) fn pick_notes_with(b: &Backend, multiple: bool, extra: &[String]) -> Vec<String> {
    let mut openable: Vec<&str> = vec![".noter.html", ".noter", ".html", ".htm", ".noter.json", ".json", ".md", ".markdown", ".canvas", ".docx", ".doc", ".rtf", ".pdf", ".csv", ".tsv", ".xlsx", ".xlsm"];
    let projects = &settings::constants().project_extensions;
    openable.extend(projects.iter().map(String::as_str));
    openable.push(".xml");
    openable.extend(extra.iter().map(String::as_str));
    let options = OpenDialog { starting_folder: home_directory_of(b), allowed_file_types: Some(dialog_filter(&openable)), can_choose_files: true, can_choose_directory: false, allows_multiple_selection: multiple };
    chosen(b.host.open_dialog(&options))
}

pub fn open_file(b: &Backend, params: &Value) -> RpcResult {
    let view_types = super::filetypes::view_extensions(params);
    let picked = match opt_str(params, "path") {
        Some(path) => Some(path.to_string()),
        None => pick_notes_with(b, false, &view_types).into_iter().next(),
    };
    let Some(path) = picked else { return Ok(cancelled("")) };
    match super::filetypes::read_any_or_view(b, &path, &view_types) {
        Ok(opened) => {
            if opened.succeeds {
                b.host.set_title(&title_for(opened.path.as_deref()));
            }
            let mut out = serde_json::Map::new();
            out.insert("cancelled".into(), Value::Bool(false));
            out.insert("path".into(), opened.path.map(Value::from).unwrap_or(Value::Null));
            if let Some(format) = opened.format {
                out.insert("format".into(), Value::from(format));
            }
            out.insert("message".into(), Value::from(opened.message.unwrap_or_else(|| format!("Opened {}", basename(&path)))));
            Ok(with_doc(out, opened.read))
        }
        Err(RpcError::Failed(message)) => Ok(cancelled(&message)),
        Err(other) => Err(other),
    }
}

pub fn open_files(b: &Backend, params: &Value) -> RpcResult {
    let given: Vec<String> = params.get("paths").and_then(Value::as_array).map(|list| list.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default();
    let view_types = super::filetypes::view_extensions(params);
    let picked = if given.is_empty() { pick_notes_with(b, true, &view_types) } else { given };
    if picked.is_empty() {
        return Ok(json!({ "cancelled": true, "opened": [], "message": "" }));
    }
    let mut opened: Vec<Value> = Vec::new();
    let mut titles: Vec<String> = Vec::new();
    let mut failures: Vec<String> = Vec::new();
    let mut last_path: Option<Option<String>> = None;
    let mut single = String::new();
    let mut builds = false;
    let mut failed_at: Vec<usize> = Vec::new();
    for candidate in &picked {
        // A project file or a document says why it did not read: Java, tools/mpp, a missing converter.
        let says_why = wp3::is_project_file(candidate) || wp3::is_importable(candidate) || super::filetypes::is_view_type(candidate, &view_types);
        match super::filetypes::read_any_or_view(b, candidate, &view_types) {
            Ok(one) => {
                let mut out = serde_json::Map::new();
                out.insert("path".into(), one.path.clone().map(Value::from).unwrap_or(Value::Null));
                if let Some(format) = one.format {
                    out.insert("format".into(), Value::from(format));
                }
                // `normalizeDoc`'s title: the file's, or "Untitled note".
                let title = match &one.read {
                    Read::Doc(json) | Read::Text(json) => serde_json::from_str::<Value>(json).ok().and_then(|d| d.get("title").and_then(Value::as_str).map(String::from)),
                    Read::Build(_) => {
                        builds = true;
                        // The view builds it and tells whether it read (`messageParts`); it names the file if not.
                        out.insert("name".into(), Value::from(basename(candidate)));
                        out.insert("saysWhy".into(), Value::Bool(says_why));
                        one.title.clone()
                    }
                };
                if let (false, Some(said)) = (one.succeeds, &one.message) {
                    out.insert("said".into(), Value::from(said.clone()));
                }
                if !one.succeeds {
                    // The build will throw: the view moves it to the failures with its error (`messageParts`).
                    out.insert("fails".into(), Value::Bool(true));
                    opened.push(with_doc(out, one.read));
                    continue;
                }
                titles.push(title.filter(|t| !t.is_empty()).unwrap_or_else(|| "Untitled note".into()));
                if let Some(said) = &one.message {
                    single = said.clone();
                    if builds {
                        out.insert("said".into(), Value::from(said.clone()));
                    }
                }
                opened.push(with_doc(out, one.read));
                last_path = Some(one.path);
            }
            Err(RpcError::Failed(why)) => {
                failures.push(if says_why { format!("{} ({why})", basename(candidate)) } else { basename(candidate) });
                failed_at.push(opened.len());
            }
            Err(other) => return Err(other),
        }
    }
    if let Some(path) = &last_path {
        b.host.set_title(&title_for(path.as_deref()));
    }
    let failed = if failures.is_empty() { String::new() } else { format!(" \u{b7} could not read {}", failures.join(", ")) };
    let message = if titles.is_empty() {
        format!("Could not read {}", failures.join(", "))
    } else if titles.len() == 1 && !single.is_empty() {
        format!("{single}{failed}")
    } else if titles.len() == 1 {
        format!("Opened {}{failed}", titles[0])
    } else {
        format!("Opened {} notes{failed}", titles.len())
    };
    let mut answer = json!({ "cancelled": false, "opened": opened, "message": message });
    if builds {
        // The view's transport builds the recipes and words the message again from these (shared/rpcshims.ts).
        // Each failure with the number of entries in `opened` before it, so the view keeps the order.
        let placed: Vec<Value> = failed_at.iter().zip(&failures).map(|(at, text)| json!([at, text])).collect();
        answer["messageParts"] = json!({ "failures": placed });
    }
    Ok(answer)
}

/* ---- saving ---- */

/// `withExtension(path)`.
pub fn with_extension(path: &str) -> String {
    let c = settings::constants();
    let lower = path.to_lowercase();
    if lower.ends_with(&c.file_ext) || lower.ends_with(&c.noter_ext) {
        return path.to_string();
    }
    let ext = jsfs::extname(path);
    let stem = &path[..path.len() - ext.len()];
    let stem = if stem.to_lowercase().ends_with(".noter") { &stem[..stem.len() - 6] } else { stem };
    format!("{stem}{}", c.file_ext)
}

/// The page the view rendered for the note (`toHtml(doc)`, transport.ts `BEFORE`).
fn page_of(params: &Value) -> Result<&str, RpcError> {
    opt_str(params, "html").ok_or_else(|| RpcError::BadParams("`html` (the page, from the view's transport) is missing".into()))
}

/// `writeDoc(doc, path)`: the path it landed on.
fn write_doc(b: &Backend, html: &str, path: &str) -> Result<String, String> {
    let full = with_extension(&resolve(&b.config.cwd, path));
    jsfs::mkdir_all(&dirname(&full))?;
    jsfs::write(&full, html.as_bytes())?;
    b.prefs.lock().unwrap().remember(&full);
    Ok(full)
}

fn failed(message: &str) -> Value {
    json!({ "cancelled": true, "path": null, "message": message })
}

pub fn save_file(b: &Backend, params: &Value) -> RpcResult {
    let Some(path) = opt_str(params, "path") else {
        return Ok(json!({ "cancelled": true, "path": null, "message": "", "needsSaveAs": true }));
    };
    // A note in a plugin's file type (a Word or CSV file opened here): written back as that format.
    if params.get("rendered").is_some_and(|r| !r.is_null()) {
        return super::filetypes::save_rendered(b, params, path);
    }
    if opt_str(params, "format") == Some("mspdi") {
        return wp3::save_mspdi(b, params, path);
    }
    let html = page_of(params)?;
    Ok(match write_doc(b, html, path) {
        Ok(written) => {
            b.host.set_title(&title_for(Some(&written)));
            json!({ "cancelled": false, "path": written, "message": format!("Saved {}", basename(&written)) })
        }
        Err(message) => failed(&message),
    })
}

pub fn save_file_as(b: &Backend, params: &Value) -> RpcResult {
    let rendered = params.get("rendered").is_some_and(|r| !r.is_null());
    let mspdi = !rendered && opt_str(params, "format") == Some("mspdi");
    let html = if mspdi || rendered { "" } else { page_of(params)? };
    let folder = match opt_str(params, "directory") {
        Some(dir) => Some(dir.to_string()),
        None => pick_folder_path(b),
    };
    let Some(folder) = folder else { return Ok(json!({ "cancelled": true, "path": null, "message": "" })) };
    let title = params.get("doc").and_then(|d| d.get("title")).and_then(Value::as_str).unwrap_or("");
    let given = crate::js::trim(opt_str(params, "filename").unwrap_or(""));
    let name = if !given.is_empty() { given } else if !title.is_empty() { title } else { "note" };
    if rendered {
        return super::filetypes::save_rendered_as(b, params, &folder, name);
    }
    if mspdi {
        return wp3::save_mspdi_as(b, params, &folder, name);
    }
    Ok(match write_doc(b, html, &with_extension(&join(&folder, name))) {
        Ok(written) => {
            b.host.set_title(&title_for(Some(&written)));
            json!({ "cancelled": false, "path": written, "message": format!("Saved {}", basename(&written)) })
        }
        Err(message) => failed(&message),
    })
}

/* ---- the desktop ---- */

/// openqueue.ts `fileArgs(argv)`.
pub fn file_args(argv: &[String]) -> Vec<String> {
    argv.iter()
        .skip(2)
        .filter(|arg| {
            if arg.starts_with('-') {
                return false;
            }
            let lower = arg.to_lowercase();
            let Some(dot) = lower.rfind('.') else { return false };
            let ext = &lower[dot + 1..];
            (2..=6).contains(&ext.len()) && ext.bytes().all(|c| c.is_ascii_lowercase()) && !["js", "mjs", "cjs", "ts"].contains(&ext)
        })
        .cloned()
        .collect()
}

/// openqueue.ts `takeOpenRequests(includeArgs)`.
pub fn take_open_requests_from(b: &Backend, include_args: bool) -> Vec<String> {
    let queue = join(&b.root_dir(), "open.queue");
    let mut paths: Vec<String> = Vec::new();
    if exists(&queue) {
        if let Ok(text) = std::fs::read_to_string(&queue) {
            paths.extend(text.split('\n').map(|line| crate::js::trim(line).to_string()).filter(|line| !line.is_empty()));
            let _ = std::fs::write(&queue, "");
        }
    }
    if include_args {
        paths.extend(file_args(&b.config.argv));
    }
    let mut out: Vec<String> = Vec::new();
    for path in paths {
        let full = resolve(&b.config.cwd, &path);
        if !out.contains(&full) {
            out.push(full);
        }
    }
    out.retain(|path| std::fs::metadata(path).is_ok_and(|m| m.is_file()));
    out
}

pub fn take_open_requests(b: &Backend, _: &Value) -> RpcResult {
    Ok(json!({ "paths": take_open_requests_from(b, true) }))
}

pub fn set_title(b: &Backend, params: &Value) -> RpcResult {
    let title = req_str(params, "title")?;
    b.host.set_title(if title.is_empty() { APP_NAME } else { title });
    Ok(json!({ "ok": true }))
}

pub fn window_frame(b: &Backend, _: &Value) -> RpcResult {
    Ok(json!({ "native": b.host.native_frame() }))
}

/// The folders fonts and fontconfig's caches live in (bun/fonts.ts `fontFolders`, Linux).
fn font_folders(home: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut folders: Vec<std::path::PathBuf> = ["/usr/share/fonts", "/usr/local/share/fonts", "/var/cache/fontconfig"].iter().map(std::path::PathBuf::from).collect();
    folders.push(home.join(".local").join("share").join("fonts"));
    folders.push(home.join(".fonts"));
    folders.push(home.join(".cache").join("fontconfig"));
    folders
}

/// A stamp of the fonts on this machine (bun/fonts.ts `fontStamp`): the folders' modification
/// times in whole milliseconds, "-" for a folder that is not there, joined by commas. The view
/// asks the engine again which font families are missing only when it changes.
pub fn font_stamp(home: &std::path::Path) -> String {
    font_folders(home)
        .iter()
        .map(|folder| match std::fs::metadata(folder) {
            Ok(meta) => format!("{}", super::jsfs::mtime_ms(&meta).round() as i64),
            Err(_) => "-".to_string(),
        })
        .collect::<Vec<_>>()
        .join(",")
}
