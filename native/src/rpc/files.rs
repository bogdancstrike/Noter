//! Files, settings and the recent list: their handlers (open, save, the
//! in-app file dialogs, the window title) and `takeOpenRequests`.
//!
//! Opening finds the document in one of Noter's own notes (`.noter.html`,
//! `.noter`, `.html`, `.json`) and answers its JSON as the file holds it
//! (`docText`, crate::note::editable); the window reads it
//! (src/shared/requests.ts, `fromHtml`), the one reader of what is
//! edited. Markdown, canvases, folders, documents (.docx, .pdf, …) and
//! project files are work package 3's (wp3.rs): they answer a recipe (`build`).

use super::collate::locale_compare;
use super::jsfs::{self, basename, dirname, exists, join, resolve};
use super::settings::{self, default_settings, normalize_settings, Settings};
use super::filetypes::{clean_extension, save_rendered, stem_without, write_rendered};
use super::filewrite::{self, Existing, Written};
use super::{opt_str, req_str, taken, wp3, Backend, OpenDialog, RpcError, RpcResult};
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
#[cfg(windows)]
pub fn os_user_name() -> String {
    std::env::var("USERNAME").ok().filter(|name| !name.is_empty()).unwrap_or_else(|| "Me".into())
}

/// The OS user's name (`os.userInfo().username`), "Me" when there is none.
#[cfg(unix)]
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
        let _ = filewrite::save(&self.path.to_string_lossy(), &text);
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

/// What a file opened as. The view makes the note of both (src/shared/requests.ts).
pub(crate) enum Read {
    /// A Noter note: the document's JSON as found in the file.
    Note(String),
    /// Markdown, a canvas, a folder, a document or a plan: what the readers found (shared/importbuild.ts `buildDoc`).
    Build(Value),
}

/// `readAny`'s answer.
pub(crate) struct Opened {
    /// The note's path: None for a new note (an import, Markdown, a plan from .mpp).
    pub path: Option<String>,
    pub read: Read,
    pub format: Option<&'static str>,
    pub message: Option<String>,
}

/// `readDoc(path)`: the note's document, or why not. Remembers it in the recent list.
pub(crate) fn read_doc(b: &Backend, path: &str, remember: bool) -> Result<Read, String> {
    let bytes = jsfs::read(path)?;
    let read = read_note_bytes(&bytes).ok_or_else(|| format!("{} does not carry a Noter document.", basename(path)))?;
    if remember {
        b.prefs.lock().unwrap().remember(&resolve(&b.config.cwd, path));
    }
    Ok(read)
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
    Ok(Opened { path: Some(full), read, format: None, message: None })
}

pub(crate) fn with_doc(mut out: serde_json::Map<String, Value>, read: Read) -> Value {
    match read {
        Read::Note(text) => out.insert("docText".into(), Value::from(text)),
        Read::Build(recipe) => out.insert("build".into(), recipe),
    };
    Value::Object(out)
}

/// A note's own bytes read as `readDoc` does, or None where they carry no document (an import reads them as HTML).
pub(crate) fn read_note_bytes(bytes: &[u8]) -> Option<Read> {
    let text = String::from_utf8_lossy(bytes);
    crate::note::editable(&text).map(|json| Read::Note(json.to_string()))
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
    // Taken before the file is read: written in between, it reads as changed, never as seen.
    let stamp = filewrite::stamp_file(&resolve(&b.config.cwd, &path));
    match super::filetypes::read_any_or_view(b, &path, &view_types) {
        Ok(opened) => {
            let mut out = serde_json::Map::new();
            out.insert("cancelled".into(), Value::Bool(false));
            out.insert("path".into(), opened.path.map(Value::from).unwrap_or(Value::Null));
            if let Some(format) = opened.format {
                out.insert("format".into(), Value::from(format));
            }
            if let Some(stamp) = stamp {
                out.insert("stamp".into(), Value::from(stamp));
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
    // Each file in turn: what it opened as, or why not. The view makes the notes and words the message.
    let mut opened: Vec<Value> = Vec::new();
    for candidate in &picked {
        // A project file or a document says why it did not read: Java, tools/mpp, a missing converter.
        let says_why = wp3::is_project_file(candidate) || wp3::is_importable(candidate) || super::filetypes::is_view_type(candidate, &view_types);
        let mut out = serde_json::Map::new();
        out.insert("name".into(), Value::from(basename(candidate)));
        out.insert("saysWhy".into(), Value::Bool(says_why));
        let stamp = filewrite::stamp_file(&resolve(&b.config.cwd, candidate));
        opened.push(match super::filetypes::read_any_or_view(b, candidate, &view_types) {
            Ok(one) => {
                out.insert("path".into(), one.path.map(Value::from).unwrap_or(Value::Null));
                if let Some(format) = one.format {
                    out.insert("format".into(), Value::from(format));
                }
                if let Some(message) = one.message {
                    out.insert("message".into(), Value::from(message));
                }
                if let Some(stamp) = stamp {
                    out.insert("stamp".into(), Value::from(stamp));
                }
                with_doc(out, one.read)
            }
            Err(RpcError::Failed(why)) => {
                out.insert("error".into(), Value::from(why));
                Value::Object(out)
            }
            Err(other) => return Err(other),
        });
    }
    Ok(json!({ "cancelled": false, "opened": opened }))
}

/* ---- saving ---- */

/// `withExtension(path)`.
pub fn with_extension(path: &str) -> String {
    let c = settings::constants();
    let lower = path.to_lowercase();
    if lower.ends_with(&c.file_ext) || lower.ends_with(&c.noter_ext) {
        return path.to_string();
    }
    let (folder, name) = path.split_at(path.rfind('/').map_or(0, |slash| slash + 1));
    format!("{folder}{}{}", stem_without(name, &c.file_ext), c.file_ext)
}

/// The page the view rendered for the note (`toHtml(doc)`, shared/requests.ts `saveFile`).
fn page_of(params: &Value) -> Result<&str, RpcError> {
    opt_str(params, "html").ok_or_else(|| RpcError::BadParams("`html` (the page, from the view's transport) is missing".into()))
}

/// Written, and the note in front has this file now.
pub(crate) fn saved(b: &Backend, path: &str) -> Value {
    b.prefs.lock().unwrap().remember(path);
    b.host.set_title(&title_for(Some(path)));
    json!({ "cancelled": false, "path": path, "message": format!("Saved {}", basename(path)) })
}

fn failed(message: &str) -> Value {
    json!({ "cancelled": true, "path": null, "message": message })
}

/// A save's answer with the stamp of what is in the file now, for the next save's `seen`. One a later
/// write to the file overtook is `overtaken`: the window knows whether that was the note's own.
fn stamped(mut answer: Value) -> Value {
    if answer.get("message").and_then(Value::as_str).is_some_and(|message| message.contains(filewrite::OVERTAKEN)) {
        answer["overtaken"] = Value::from(true);
        return answer;
    }
    if let Some(stamp) = answer.get("path").and_then(Value::as_str).and_then(filewrite::stamp_file) {
        answer["stamp"] = Value::from(stamp);
    }
    answer
}

/// `saveFile`: writes the note over its file. With `seen` (the stamp the note was read with), a file
/// that holds something else by now is left as it is, and `changed` is its stamp. One that is gone
/// is written again: there is nothing to lose.
pub fn save_file(b: &Backend, params: &Value) -> RpcResult {
    let _asked = filewrite::asked();
    let Some(path) = opt_str(params, "path") else {
        return Ok(json!({ "cancelled": true, "path": null, "message": "", "needsSaveAs": true }));
    };
    if let Some(seen) = opt_str(params, "seen") {
        let full = resolve(&b.config.cwd, path);
        let other_format = params.get("rendered").is_some_and(|r| !r.is_null()) || opt_str(params, "format") == Some("mspdi");
        let target = if other_format { full } else { with_extension(&full) };
        if let Some(now) = filewrite::stamp_file(&target).filter(|now| now != seen) {
            return Ok(json!({ "cancelled": true, "path": null, "message": "", "changed": now }));
        }
    }
    write_note(b, params, path).map(stamped)
}

/// `filesChanged`: the files that no longer hold what their stamp names, each with its stamp now
/// (null: it is gone). One whose size and time are those of the last look is not read again.
pub fn files_changed(b: &Backend, params: &Value) -> RpcResult {
    let mut changed: Vec<Value> = Vec::new();
    for file in params.get("files").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]) {
        let (Some(path), Some(stamp)) = (opt_str(file, "path"), opt_str(file, "stamp")) else { continue };
        let now = b.stamps.of(&resolve(&b.config.cwd, path));
        if now.as_deref() != Some(stamp) {
            changed.push(json!({ "path": path, "stamp": now }));
        }
    }
    Ok(json!({ "changed": changed }))
}

/// What files held at the last look.
#[derive(Default)]
pub struct Stamps(std::sync::Mutex<std::collections::HashMap<String, (std::time::SystemTime, u64, String)>>);

impl Stamps {
    fn of(&self, path: &str) -> Option<String> {
        let meta = std::fs::metadata(path).ok().filter(|meta| meta.is_file())?;
        let time = meta.modified().ok()?;
        let mut known = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((_, _, stamp)) = known.get(path).filter(|(at, size, _)| *at == time && *size == meta.len()) {
            return Some(stamp.clone());
        }
        let stamp = filewrite::stamp_file(path)?;
        // Written a moment ago, it may be written again within the clock's step: looked at anew next time.
        if time.elapsed().is_ok_and(|age| age.as_secs() >= 2) {
            known.insert(path.to_string(), (time, meta.len(), stamp.clone()));
        }
        Some(stamp)
    }
}

/// Writes the note in the format it is saved in.
fn write_note(b: &Backend, params: &Value, path: &str) -> RpcResult {
    // A note in a plugin's file type (a Word or CSV file opened here): written back as that format.
    if params.get("rendered").is_some_and(|r| !r.is_null()) {
        return save_rendered(b, params, path);
    }
    if opt_str(params, "format") == Some("mspdi") {
        return wp3::save_mspdi(b, params, path);
    }
    let html = page_of(params)?;
    let own = resolve(&b.config.cwd, path);
    let full = with_extension(&own);
    // Under another ending than its own (a note read from .json) it may meet a file that is not the note's.
    let existing = if full == own || opt_str(params, "seen").is_some_and(|seen| filewrite::stamp_file(&full).as_deref() == Some(seen)) { Existing::Replace } else { taken::existing(params) };
    Ok(match filewrite::make_folder(&dirname(&full)).and_then(|()| filewrite::write(&full, html.as_bytes(), existing)) {
        Ok(Written::Done) => saved(b, &full),
        Ok(Written::Taken) => taken::answer(&full, &settings::constants().file_ext),
        Err(message) => failed(&message),
    })
}

/// `saveFileAs`: a note's page, a plugin's format or MS Project XML, under a name chosen now.
pub fn save_file_as(b: &Backend, params: &Value) -> RpcResult {
    let rendered = params.get("rendered").is_some_and(|r| !r.is_null());
    let mspdi = !rendered && opt_str(params, "format") == Some("mspdi");
    let html = if mspdi || rendered { "" } else { page_of(params)? };
    let folder = match opt_str(params, "directory") {
        Some(dir) => Some(dir.to_string()),
        None => pick_folder_path(b),
    };
    let _asked = filewrite::asked();
    let Some(folder) = folder else { return Ok(json!({ "cancelled": true, "path": null, "message": "" })) };
    let title = params.get("doc").and_then(|d| d.get("title")).and_then(Value::as_str).unwrap_or("");
    let given = crate::js::trim(opt_str(params, "filename").unwrap_or(""));
    let name = if !given.is_empty() { given } else if !title.is_empty() { title } else { "note" };
    let ending = if rendered {
        clean_extension(opt_str(params, "extension").unwrap_or(""))
    } else if mspdi {
        ".xml".to_string()
    } else if name.to_lowercase().ends_with(&settings::constants().noter_ext) {
        settings::constants().noter_ext.clone()
    } else {
        settings::constants().file_ext.clone()
    };
    let full = resolve(&b.config.cwd, &join(&folder, &format!("{}{ending}", stem_without(name, &ending))));
    let folder = dirname(&full);
    let write = |path: &str, existing: Existing| -> Result<Written, String> {
        filewrite::make_folder(&folder)?;
        if rendered {
            write_rendered(b, &params["rendered"], path, existing)
        } else if mspdi {
            filewrite::write(path, wp3::mspdi_text(params, path)?.as_bytes(), existing)
        } else {
            filewrite::write(path, html.as_bytes(), existing)
        }
    };
    // `free`: beside what is there, never over it (`Name 2`, `Name 3`…).
    let written = if params.get("free").and_then(Value::as_bool) == Some(true) {
        let base = basename(&full);
        filewrite::first_free(&folder, base.strip_suffix(ending.as_str()).unwrap_or(&base), &ending, |path| write(path, Existing::Refuse)).map(Some)
    } else {
        write(&full, taken::existing(params)).map(|written| (written == Written::Done).then(|| full.clone()))
    };
    Ok(match written {
        Ok(Some(path)) => stamped(saved(b, &path)),
        Ok(None) => taken::answer(&full, &ending),
        Err(message) => stamped(failed(&message)),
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

/// What was asked to be opened: files, and the folder that becomes the vault.
#[derive(Debug, Default, PartialEq)]
pub struct OpenRequests {
    pub paths: Vec<String>,
    pub folder: Option<String>,
}

impl OpenRequests {
    /// Sorts what was named into files (each once) and a folder (the last one named); what is not there is dropped.
    pub fn sorted(cwd: &str, named: impl IntoIterator<Item = String>) -> OpenRequests {
        let mut out = OpenRequests::default();
        for name in named {
            let full = resolve(cwd, &name);
            let Ok(meta) = std::fs::metadata(&full) else { continue };
            if meta.is_dir() {
                out.folder = Some(full);
            } else if meta.is_file() && !out.paths.contains(&full) {
                out.paths.push(full);
            }
        }
        out
    }

    pub fn is_empty(&self) -> bool {
        self.paths.is_empty() && self.folder.is_none()
    }

    /// `more` too: its files each once, its folder over this one's.
    pub fn add(&mut self, more: OpenRequests) {
        for path in more.paths {
            if !self.paths.contains(&path) {
                self.paths.push(path);
            }
        }
        self.folder = more.folder.or(self.folder.take());
    }

    /// The `openPaths` message and `takeOpenRequests`'s answer; `folder` only when there is one.
    pub fn to_json(&self) -> Value {
        match &self.folder {
            Some(folder) => json!({ "paths": self.paths, "folder": folder }),
            None => json!({ "paths": self.paths }),
        }
    }
}

/// The files and folders a command line names: `file_args`, and any argument that is a folder.
pub fn named_args(cwd: &str, argv: &[String]) -> Vec<String> {
    let files = file_args(argv);
    let is_folder = |arg: &String| std::fs::metadata(resolve(cwd, arg)).is_ok_and(|m| m.is_dir());
    argv.iter().skip(2).filter(|arg| files.contains(*arg) || (!arg.is_empty() && !arg.starts_with('-') && is_folder(arg))).cloned().collect()
}

/// How long a program may take from opening the queue to having written its line.
const QUEUE_WRITE: std::time::Duration = std::time::Duration::from_millis(20);

/// The lines of the open queue, which is gone after. It is taken aside before it is read: a line
/// written meanwhile makes a new queue, and none is lost between the reading and the emptying.
/// Who had it open already still writes to the one aside, so that is read a moment later.
fn take_queue(root: &str) -> Vec<String> {
    let aside = join(root, &format!("open.queue.{}-{}", std::process::id(), super::wp3::tools::now_base36()));
    if std::fs::rename(join(root, "open.queue"), &aside).is_err() {
        return Vec::new(); // nothing is queued
    }
    std::thread::sleep(QUEUE_WRITE);
    let text = std::fs::read(&aside).unwrap_or_default();
    let _ = std::fs::remove_file(&aside);
    String::from_utf8_lossy(&text).split('\n').map(|line| crate::js::trim(line).to_string()).filter(|line| !line.is_empty()).collect()
}

/// openqueue.ts `takeOpenRequests(includeArgs)`.
pub fn take_open_requests_from(b: &Backend, include_args: bool) -> OpenRequests {
    let mut paths = take_queue(&b.root_dir());
    if include_args {
        paths.extend(named_args(&b.config.cwd, &b.config.argv));
    }
    OpenRequests::sorted(&b.config.cwd, paths)
}

pub fn take_open_requests(b: &Backend, _: &Value) -> RpcResult {
    let mut asked = take_open_requests_from(b, true);
    asked.add(super::shell::kept_open_requests(b));
    Ok(asked.to_json())
}

pub fn set_title(b: &Backend, params: &Value) -> RpcResult {
    let title = req_str(params, "title")?;
    b.host.set_title(if title.is_empty() { APP_NAME } else { title });
    Ok(json!({ "ok": true }))
}

pub fn window_frame(b: &Backend, _: &Value) -> RpcResult {
    Ok(json!({ "native": b.host.native_frame() }))
}

/// The folders fonts live in.
#[cfg(target_os = "macos")]
fn font_folders(home: &std::path::Path) -> Vec<std::path::PathBuf> {
    vec!["/System/Library/Fonts".into(), "/Library/Fonts".into(), home.join("Library/Fonts")]
}

/// The folders fonts live in: the system's and the user's own.
#[cfg(windows)]
fn font_folders(home: &std::path::Path) -> Vec<std::path::PathBuf> {
    let windows = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:/Windows".into());
    vec![std::path::Path::new(&windows).join("Fonts"), home.join("AppData/Local/Microsoft/Windows/Fonts")]
}

/// The folders fonts and fontconfig's caches live in (`fontFolders`, Linux).
#[cfg(not(any(target_os = "macos", windows)))]
fn font_folders(home: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut folders: Vec<std::path::PathBuf> = ["/usr/share/fonts", "/usr/local/share/fonts", "/var/cache/fontconfig"].iter().map(std::path::PathBuf::from).collect();
    folders.push(home.join(".local").join("share").join("fonts"));
    folders.push(home.join(".fonts"));
    folders.push(home.join(".cache").join("fontconfig"));
    folders
}

/// A stamp of the fonts on this machine (`fontStamp`): the folders' modification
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
