//! Work package 3: opening, importing and exporting the formats Noter
//! does not write itself — bun/index.ts's `openFile`/`openFiles` for
//! documents, plans, Markdown, canvases and folders, `importFile`,
//! `openDocument`, `openProject`, `saveFile`/`saveFileAs` as MS Project
//! XML, `exportFile`, `exportImage`, `pickImage`, `projectTools`,
//! `renderPlantUml`, and bun/vaultrpc.ts's `readForImport`,
//! `pickVaultSource`, `exportMarkdown`, `exportCanvas`.
//!
//! The readers are the native ones (crate::importdocx, importrtf,
//! importpdf, importsheet, the Markdown reader, the folder walk); what
//! they find goes to the view as a *recipe* (`build`), and the view's
//! transport makes the note with the same factories the Bun side uses
//! (shared/importbuild.ts `buildDoc`, through `AFTER` in
//! shared/rpcshims.ts), so ids, defaults and plans come out the same.
//! Exports the other way round: the view renders (HTML, SVG, JSON, the
//! Word and Excel parts, MS Project XML, Markdown plans) in `BEFORE`, and
//! this side picks the folder, finds the name, zips, prints the PDF and
//! writes. The programs outside the app are in wp3tools.rs.

#[path = "wp3tools.rs"]
pub mod tools;
#[path = "wp3vault.rs"]
pub mod vault;

use super::files::{self, Opened, Read};
use super::jsfs::{self, basename, dirname, exists, extname, join, resolve};
use super::{opt_str, Backend, OpenDialog, RpcError, RpcResult};
use serde_json::{json, Map, Value};

/* ------------------------------------------------------------------ *
 * Base64 (Buffer's: lenient on the way in)
 * ------------------------------------------------------------------ */

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn base64_encode(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16) | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8) | u32::from(*chunk.get(2).unwrap_or(&0));
        out.push(B64[(n >> 18) as usize & 63] as char);
        out.push(B64[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { B64[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { B64[n as usize & 63] as char } else { '=' });
    }
    out
}

/// `Buffer.from(text, "base64")`: both alphabets, anything else skipped, up to the first `=`.
pub fn base64_decode(text: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let mut acc = 0u32;
    let mut bits = 0;
    for c in text.bytes() {
        let value = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' => break,
            _ => continue,
        };
        acc = (acc << 6) | u32::from(value);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    out
}

/* ------------------------------------------------------------------ *
 * What a file is
 * ------------------------------------------------------------------ */

pub const DOCUMENT_EXTENSIONS: [&str; 4] = [".docx", ".doc", ".rtf", ".pdf"];
pub const TABLE_EXTENSIONS: [&str; 3] = [".csv", ".xlsx", ".xlsm"];
const MSPDI_NAME_TOKEN: &str = "@@noter-mspdi-name@@";

/// importfile.ts `isImportable(name)`.
pub fn is_importable(name: &str) -> bool {
    let ext = extname(name).to_lowercase();
    DOCUMENT_EXTENSIONS.contains(&ext.as_str()) || TABLE_EXTENSIONS.contains(&ext.as_str())
}

fn is_binary_project(name: &str) -> bool {
    let ext = extname(name).to_lowercase();
    super::settings::constants().project_extensions.iter().any(|known| *known == ext)
}

/// The first `units` UTF-16 units of a text.
fn head(text: &str, units: usize) -> &str {
    let mut count = 0;
    for (at, c) in text.char_indices() {
        count += c.len_utf16();
        if count > units {
            return &text[..at];
        }
    }
    text
}

/// mspdi.ts `looksLikeMspdi(text)`.
pub fn looks_like_mspdi(text: &str) -> bool {
    let first = head(text, 2000);
    let opens_project = first.match_indices("<Project").any(|(at, _)| first[at + 8..].chars().next().is_some_and(|c| c == '>' || crate::js::is_js_space(c)));
    opens_project && (first.contains("http://schemas.microsoft.com/project") || head(text, 20000).contains("<Tasks>") || head(text, 20000).contains("<SaveVersion>"))
}

/// projectfiles.ts `isProjectFile(path)`: an `.xml` only when it really is MS Project's.
pub fn is_project_file(path: &str) -> bool {
    let ext = extname(path).to_lowercase();
    if is_binary_project(path) || ext == ".csv" || ext == ".xlsx" || ext == ".xlsm" {
        return true;
    }
    if ext != ".xml" {
        return false;
    }
    match jsfs::read(path) {
        Ok(bytes) => looks_like_mspdi(head(&String::from_utf8_lossy(&bytes), 20000)),
        Err(_) => false,
    }
}

/// vault.ts `isVaultSource(path)`.
pub fn is_vault_source(path: &str) -> bool {
    vault::is_markdown(path) || vault::is_canvas(path) || std::fs::metadata(path).is_ok_and(|m| m.is_dir())
}

/* ------------------------------------------------------------------ *
 * Documents: importfile.ts `importBytes`
 * ------------------------------------------------------------------ */

pub struct Imported {
    pub build: Value,
    /// "mspdi" when the file turned out to be a plan.
    pub plan: bool,
    pub notes: Vec<String>,
}

fn blocks_recipe(name: &str, out: crate::importcommon::Out) -> Value {
    let json = out.json();
    let pictures: Vec<String> = out.blocks.iter().filter_map(|block| match block {
        crate::importcommon::Block::Image { data, .. } => Some(base64_encode(data)),
        _ => None,
    }).collect();
    json!({ "kind": "blocks", "name": name, "json": json, "pictures": pictures })
}

fn blank(out: &crate::importcommon::Out) -> bool {
    out.blocks.iter().all(|block| matches!(block, crate::importcommon::Block::Paragraph { html } if crate::js::trim(html).is_empty()))
}

/// A native reader's decline: an input only the script reader reproduces, which this back end does not carry.
fn declined(error: String, name: &str) -> String {
    if error == crate::js::FALLBACK {
        format!("{name} could not be read here: it holds something only the script reader takes in.")
    } else {
        error
    }
}

fn read_docx(b: &Backend, bytes: &[u8], name: &str, notes: &mut Vec<String>) -> Result<Value, String> {
    let _ = b;
    let out = crate::importdocx::read_docx(bytes, name).map_err(|e| declined(e, name))?;
    notes.extend(out.notes.iter().cloned());
    Ok(blocks_recipe(name, out))
}

fn import_doc(b: &Backend, bytes: &[u8], name: &str, notes: &mut Vec<String>) -> Result<Value, String> {
    // Often a .doc is really RTF or a .docx under the old name.
    if bytes.starts_with(b"{\\rtf") {
        let out = crate::importrtf::read_rtf(bytes, name).map_err(|e| declined(e, name))?;
        notes.extend(out.notes.iter().cloned());
        return Ok(blocks_recipe(name, out));
    }
    if bytes.starts_with(b"PK") {
        return read_docx(b, bytes, name, notes);
    }
    tools::with_scratch(bytes, name, |path| {
        if let Some(docx) = tools::convert_to_docx(b, path) {
            return read_docx(b, &docx, name, notes);
        }
        let catdoc = tools::import_tool(b, "catdoc");
        if let Some(catdoc) = &catdoc {
            let result = tools::run(b, &[catdoc.clone(), "-w".into(), "-d".into(), "utf-8".into(), path.into()], tools::RunOptions { timeout: Some(tools::CATDOC_TIMEOUT), stdout: true, ..Default::default() });
            let text = result.stdout_text();
            if result.code == 0 && !crate::js::trim(&text).is_empty() {
                notes.push("read as plain text (install LibreOffice to keep headings, lists and tables)".into());
                return Ok(json!({ "kind": "text", "name": name, "text": text }));
            }
        }
        Err(if tools::libre_office(b).is_some() || catdoc.is_some() {
            format!("{name} could not be read: it may be damaged or protected.")
        } else {
            "Opening old Word files (.doc) needs LibreOffice or catdoc installed. Install one of them, or save the file as .docx.".into()
        })
    })?
}

fn import_rtf(b: &Backend, bytes: &[u8], name: &str, notes: &mut Vec<String>) -> Result<Value, String> {
    let read = crate::importrtf::read_rtf(bytes, name);
    let (doc, problem) = match read {
        Ok(out) => {
            notes.extend(out.notes.iter().cloned());
            if !blank(&out) {
                return Ok(blocks_recipe(name, out));
            }
            (Some(out), None)
        }
        Err(error) => (None, Some(error)),
    };
    // The built-in reader found nothing: LibreOffice reads more of RTF.
    if let Some(converted) = tools::with_scratch(bytes, name, |path| tools::convert_to_docx(b, path))? {
        return read_docx(b, &converted, name, notes);
    }
    if let Some(out) = doc {
        return Ok(blocks_recipe(name, out));
    }
    Err(declined(problem.unwrap_or_else(|| format!("{name} could not be read.")), name))
}

/// importpdf.ts `splitPdftotext(output)`: pages end in a form feed.
fn split_pdftotext(output: &str) -> Vec<String> {
    let mut pages: Vec<String> = output.split('\u{c}').map(String::from).collect();
    if pages.len() > 1 && crate::js::trim(pages.last().unwrap()).is_empty() {
        pages.pop();
    }
    pages
}

fn import_pdf(b: &Backend, bytes: &[u8], name: &str) -> Result<Value, String> {
    if let Some(pdftotext) = tools::import_tool(b, "pdftotext") {
        let result = tools::with_scratch(bytes, name, |path| tools::run(b, &[pdftotext.clone(), "-enc".into(), "UTF-8".into(), path.into(), "-".into()], tools::RunOptions { timeout: Some(tools::PDFTOTEXT_TIMEOUT), stdout: true, ..Default::default() }))?;
        let text = result.stdout_text();
        if result.code == 0 && !crate::js::trim(&text).is_empty() {
            let blocks = crate::importpdf::pdf_text_blocks(&split_pdftotext(&text));
            return Ok(blocks_recipe(name, crate::importcommon::Out { blocks, notes: Vec::new() }));
        }
    }
    let out = crate::importpdf::read_pdf(bytes, name).map_err(|e| declined(e, name))?;
    Ok(blocks_recipe(name, out))
}

fn rows_recipe(name: &str, sheet: &crate::importsheet::Sheet) -> Value {
    let mut recipe = serde_json::to_value(sheet).expect("a sheet serialises");
    let object = recipe.as_object_mut().expect("a sheet is an object");
    object.insert("kind".into(), Value::from("rows"));
    object.insert("name".into(), Value::from(name));
    recipe
}

/// `importBytes(bytes, name)`; the error is the message to show (it names the file).
pub fn import_bytes(b: &Backend, bytes: &[u8], name: &str) -> Result<Imported, String> {
    let ext = extname(name).to_lowercase();
    let mut notes: Vec<String> = Vec::new();
    let read: Result<(Value, bool), String> = match ext.as_str() {
        ".docx" => read_docx(b, bytes, name, &mut notes).map(|v| (v, false)),
        ".doc" => import_doc(b, bytes, name, &mut notes).map(|v| (v, false)),
        ".rtf" => import_rtf(b, bytes, name, &mut notes).map(|v| (v, false)),
        ".pdf" => import_pdf(b, bytes, name).map(|v| (v, false)),
        ".csv" => {
            let rows = crate::importsheet::csv_rows(bytes);
            if crate::importsheet::looks_like_plan(&rows) {
                Ok((json!({ "kind": "rows", "name": tools::stem_of(name), "rows": rows }), true))
            } else {
                let out = crate::importsheet::read_csv(bytes, name);
                notes.extend(out.notes.iter().cloned());
                Ok((blocks_recipe(name, out), false))
            }
        }
        ".xlsx" | ".xlsm" => (|| {
            // `workbookIsPlan`: a workbook that does not read is not a plan (the note reader then says why).
            let plan = match crate::importsheet::workbook_parts(bytes, name).and_then(|parts| crate::importsheet::read_workbook(&parts)) {
                Ok(sheet) => Some(sheet).filter(|sheet| crate::importsheet::looks_like_plan(&sheet.rows)),
                Err(e) if e == crate::js::FALLBACK => return Err(declined(e, name)),
                Err(_) => None,
            };
            if let Some(sheet) = plan {
                return Ok((rows_recipe(&tools::stem_of(name), &sheet), true));
            }
            let out = crate::importsheet::read_xlsx(bytes, name).map_err(|e| declined(e, name))?;
            notes.extend(out.notes.iter().cloned());
            Ok((blocks_recipe(name, out), false))
        })(),
        _ => Err(format!("Noter does not open {} files.", if ext.is_empty() { "files without an extension" } else { ext.as_str() })),
    };
    match read {
        Ok((build, plan)) => Ok(Imported { build, plan, notes }),
        Err(message) => Err(if message.contains(name) { message } else { format!("Could not open {name}: {message}") }),
    }
}

/// `importMessage(name, imported)`: what opened, and anything worth knowing.
pub fn import_message(name: &str, imported: &Imported) -> String {
    let opened = if imported.plan { format!("Opened {name} as a plan.") } else { format!("Opened {name} as a new note. Save it to keep it.") };
    if imported.notes.is_empty() {
        return opened;
    }
    let notes: Vec<String> = imported.notes.iter().map(|note| {
        let mut chars = note.chars();
        match chars.next() {
            Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
            None => String::new(),
        }
    }).collect();
    format!("{opened} {}.", notes.join(". "))
}

/// `importPath(path)`.
fn import_path(b: &Backend, path: &str) -> Result<Imported, String> {
    let bytes = jsfs::read(path).map_err(|e| format!("Could not open {}: {e}", basename(path)))?;
    import_bytes(b, &bytes, &basename(path))
}

/* ------------------------------------------------------------------ *
 * Plans: projectfiles.ts `readProject`
 * ------------------------------------------------------------------ */

/// projectfiles.ts `stem(name)`: the name without its last extension.
fn plan_stem(name: &str) -> String {
    let base = basename(name);
    match base.rfind('.') {
        Some(dot) if dot + 1 < base.len() => base[..dot].to_string(),
        _ => base,
    }
}

/// An MS Project XML text for the view's reader, and whether it will take it (`projectFromMspdi`'s first
/// checks: XML that parses, a `Project` root); where not, the view's build throws its own words.
fn mspdi_recipe(xml: String, name: String) -> (Value, bool) {
    let reads = crate::xml::parse(&xml).is_ok_and(|doc| doc.root().name() == "Project");
    (json!({ "kind": "mspdi", "name": name, "xml": xml }), reads)
}

/// `readProject(path)` as a recipe, and whether the view's build will read it.
pub fn read_project(b: &Backend, path: &str) -> Result<(Value, bool), String> {
    let ext = extname(path).to_lowercase();
    let name = plan_stem(path);
    if ext == ".csv" {
        let text = String::from_utf8_lossy(&jsfs::read(path)?).into_owned();
        return Ok((json!({ "kind": "csvPlan", "name": name, "text": text }), true));
    }
    if ext == ".xlsx" || ext == ".xlsm" {
        let bytes = jsfs::read(path)?;
        let sheet = crate::importsheet::workbook_parts(&bytes, &name).and_then(|parts| crate::importsheet::read_workbook(&parts)).map_err(|e| declined(e, &name))?;
        if sheet.rows.len() < 2 {
            return Err(format!("The sheet {} in {name} has no tasks under its header.", sheet.name));
        }
        return Ok((rows_recipe(&name, &sheet), true));
    }
    if ext == ".xml" {
        let text = String::from_utf8_lossy(&jsfs::read(path)?).into_owned();
        if !looks_like_mspdi(&text) {
            return Err(format!("{} is XML, but not an MS Project file.", basename(path)));
        }
        return Ok(mspdi_recipe(text, name));
    }
    Ok(mspdi_recipe(tools::convert_with_mpxj(b, path)?, name))
}

/* ------------------------------------------------------------------ *
 * readAny's other kinds (files.rs `read_any` hands them over)
 * ------------------------------------------------------------------ */

/// Markdown, a canvas or a folder as a new note with no path (`readVaultSource`).
pub(crate) fn open_vault_source(b: &Backend, full: &str) -> Result<Opened, RpcError> {
    let (bundle, succeeds, remember) = if vault::is_markdown(full) {
        (vault::markdown_bundle(full).map_err(RpcError::Failed)?, true, true)
    } else if vault::is_canvas(full) {
        let (bundle, reads) = vault::canvas_bundle(full).map_err(RpcError::Failed)?;
        (bundle, reads, reads)
    } else {
        let (bundle, readable) = vault::folder_bundle(full);
        (bundle, readable, false)
    };
    if remember {
        b.prefs.lock().unwrap().remember(full);
    }
    // The note's title (`noteOf`): the file's stem, the folder's name.
    let title = if vault::is_markdown(full) || vault::is_canvas(full) { vault::stem(full) } else { basename(full) };
    Ok(Opened { path: None, read: Read::Build(json!({ "kind": "vault", "bundle": bundle })), format: None, message: None, succeeds, title: Some(if title.is_empty() { "Untitled note".into() } else { title }) })
}

/// A document (Word, RTF, PDF, CSV, Excel) as a new note, or a plan (`importPath`), remembered.
pub(crate) fn open_import(b: &Backend, full: &str) -> Result<Opened, RpcError> {
    let imported = import_path(b, full).map_err(RpcError::Failed)?;
    b.prefs.lock().unwrap().remember(full);
    let message = import_message(&basename(full), &imported);
    Ok(Opened { path: None, read: Read::Build(imported.build), format: imported.plan.then_some("mspdi"), message: Some(message), succeeds: true, title: None })
}

/// A project file as a plan; MS Project XML keeps its path (saving writes it back).
pub(crate) fn open_project_file(b: &Backend, full: &str) -> Result<Opened, RpcError> {
    let (build, succeeds) = read_project(b, full).map_err(RpcError::Failed)?;
    let keeps_path = full.to_lowercase().ends_with(".xml");
    if succeeds {
        b.prefs.lock().unwrap().remember(full);
    }
    Ok(Opened { path: keeps_path.then(|| full.to_string()), read: Read::Build(build), format: Some("mspdi"), message: None, succeeds, title: None })
}

fn answer_of(cancelled: bool, path: Option<String>, opened: Read, format: Option<&str>, message: String) -> Value {
    let mut out = Map::new();
    out.insert("cancelled".into(), Value::Bool(cancelled));
    out.insert("path".into(), path.map(Value::from).unwrap_or(Value::Null));
    if let Some(format) = format {
        out.insert("format".into(), Value::from(format));
    }
    out.insert("message".into(), Value::from(message));
    files::with_doc(out, opened)
}

fn failed_open(message: String) -> Value {
    json!({ "cancelled": true, "path": null, "doc": null, "message": message })
}

/* ------------------------------------------------------------------ *
 * The requests
 * ------------------------------------------------------------------ */

/// `importFile`: an HTML page (or a note) as a new, untitled note.
pub fn import_file(b: &Backend, params: &Value) -> RpcResult {
    let chosen = match opt_str(params, "path") {
        Some(path) => Some(path.to_string()),
        None => files::pick_notes(b, false).into_iter().next(),
    };
    let Some(chosen) = chosen else { return Ok(failed_open(String::new())) };
    let bytes = match jsfs::read(&chosen) {
        Ok(bytes) => bytes,
        Err(message) => return Ok(failed_open(message)),
    };
    let read = match files::read_note_bytes(&bytes) {
        Some(read) => read,
        None => {
            let name = basename(&chosen);
            let title = match name.rfind('.') {
                Some(dot) if dot + 1 < name.len() => name[..dot].to_string(),
                _ => name.clone(),
            };
            Read::Build(json!({ "kind": "html", "name": name, "title": title, "html": String::from_utf8_lossy(&bytes) }))
        }
    };
    // An import is a new note: it keeps no path, so the first save asks where to put it.
    b.host.set_title(files::APP_NAME);
    Ok(answer_of(false, None, read, None, format!("Imported {}. Save it to keep it.", basename(&chosen))))
}

/// `openDocument`: a document dropped on the window, its bytes in base64.
pub fn open_document(b: &Backend, params: &Value) -> RpcResult {
    let bytes = base64_decode(opt_str(params, "bytes").unwrap_or(""));
    let name = basename(opt_str(params, "name").unwrap_or(""));
    Ok(match import_bytes(b, &bytes, &name) {
        Ok(imported) => {
            let message = import_message(&name, &imported);
            answer_of(false, None, Read::Build(imported.build), imported.plan.then_some("mspdi"), message)
        }
        Err(message) => failed_open(message),
    })
}

/// What the "Project file" panel shows.
fn plan_files() -> Vec<String> {
    let mut out: Vec<String> = super::settings::constants().project_extensions.clone();
    out.extend([".xml", ".xlsx", ".xlsm", ".csv"].map(String::from));
    out
}

/// `openProject`: a plan from a path, the panel, or dropped bytes.
pub fn open_project(b: &Backend, params: &Value) -> RpcResult {
    if let Some(bytes) = opt_str(params, "bytes") {
        let given = opt_str(params, "name");
        let file = basename(given.unwrap_or("plan.mpp"));
        let read = (|| {
            let scratch = tools::scratch_dir("noter-drop-")?;
            let path = join(&scratch, if file.is_empty() { "plan.mpp" } else { &file });
            let outcome = jsfs::write(&path, &base64_decode(bytes)).and_then(|()| read_project(b, &path));
            let _ = std::fs::remove_dir_all(&scratch);
            outcome
        })();
        return Ok(match read {
            Ok((build, _)) => answer_of(false, None, Read::Build(build), Some("mspdi"), format!("Opened {}. Saving writes MS Project XML.", given.unwrap_or("the plan"))),
            Err(message) => failed_open(message),
        });
    }
    let chosen = match opt_str(params, "path") {
        Some(path) => Some(path.to_string()),
        None => {
            let extensions = plan_files();
            let refs: Vec<&str> = extensions.iter().map(String::as_str).collect();
            let options = OpenDialog { starting_folder: files::home_directory_of(b), allowed_file_types: Some(files::dialog_filter(&refs)), can_choose_files: true, can_choose_directory: false, allows_multiple_selection: false };
            b.host.open_dialog(&options).into_iter().find(|p| !p.is_empty())
        }
    };
    let Some(chosen) = chosen else { return Ok(failed_open(String::new())) };
    match files::read_any(b, &chosen, true) {
        Ok(opened) => {
            if opened.succeeds {
                b.host.set_title(&files::title_for(opened.path.as_deref()));
            }
            let message = if opened.path.is_some() { format!("Opened {}", basename(&chosen)) } else { format!("Opened {}. Saving writes MS Project XML beside it.", basename(&chosen)) };
            Ok(answer_of(false, opened.path, opened.read, opened.format, message))
        }
        Err(RpcError::Failed(message)) => Ok(failed_open(message)),
        Err(other) => Err(other),
    }
}

/// `readForImport`: a note, Markdown, a canvas or a folder, to bring into an open note.
pub fn read_for_import(b: &Backend, params: &Value) -> RpcResult {
    let path = super::req_str(params, "path")?;
    let full = resolve(&b.config.cwd, path);
    let lower = full.to_lowercase();
    let message = format!("Imported {}", basename(&full));
    if [".noter.html", ".html", ".htm", ".noter.json", ".json"].iter().any(|ext| lower.ends_with(ext)) {
        let read = jsfs::read(&full).map(|bytes| files::read_note_bytes(&bytes));
        return Ok(match read {
            Ok(Some(read)) => files::with_doc(Map::from_iter([("message".into(), Value::from(message))]), read),
            Ok(None) => json!({ "doc": null, "message": format!("{} does not carry a Noter document.", basename(&full)) }),
            Err(error) => json!({ "doc": null, "message": error }),
        });
    }
    Ok(match open_vault_source(b, &full) {
        Ok(opened) => files::with_doc(Map::from_iter([("message".into(), Value::from(message))]), opened.read),
        Err(RpcError::Failed(error)) => json!({ "doc": null, "message": error }),
        Err(other) => return Err(other),
    })
}

/// `pickVaultSource`: the panel for one kind of thing to import.
pub fn pick_vault_source(b: &Backend, params: &Value) -> RpcResult {
    let kind = opt_str(params, "kind").unwrap_or("");
    if kind == "folder" {
        return Ok(json!({ "path": files::pick_folder_path(b) }));
    }
    let extensions: &[&str] = match kind {
        "markdown" => &[".md", ".markdown"],
        "canvas" => &[".canvas"],
        "note" => &[".noter.html", ".html", ".noter.json"],
        "importable" => &[".noter.html", ".noter.json", ".md", ".markdown", ".canvas"],
        _ => return Err(RpcError::BadParams(format!("no such kind of source: {kind:?}"))),
    };
    let options = OpenDialog { starting_folder: files::home_directory_of(b), allowed_file_types: Some(files::dialog_filter(extensions)), can_choose_files: true, can_choose_directory: false, allows_multiple_selection: false };
    Ok(json!({ "path": b.host.open_dialog(&options).into_iter().find(|p| !p.is_empty()) }))
}

/// `pickImage`: a picture read into the note, as a data URI, up to 12 MB.
pub fn pick_image(b: &Backend, params: &Value) -> RpcResult {
    let chosen = match opt_str(params, "path") {
        Some(path) => Some(path.to_string()),
        None => {
            let extensions: Vec<&str> = vault::IMAGE_TYPES.iter().map(|(ext, _)| *ext).collect();
            let options = OpenDialog { starting_folder: files::home_directory_of(b), allowed_file_types: Some(files::dialog_filter(&extensions)), can_choose_files: true, can_choose_directory: false, allows_multiple_selection: false };
            b.host.open_dialog(&options).into_iter().find(|p| !p.is_empty())
        }
    };
    let Some(chosen) = chosen else { return Ok(json!({ "cancelled": true, "src": "", "name": "", "message": "" })) };
    Ok(match read_image(&chosen) {
        Ok((src, name)) => json!({ "cancelled": false, "src": src, "message": format!("Added {name}"), "name": name }),
        Err(message) => json!({ "cancelled": true, "src": "", "name": "", "message": message }),
    })
}

/// `(x).toFixed(1)`.
fn to_fixed_1(x: f64) -> String {
    let n = (x * 10.0).round();
    format!("{}.{}", (n / 10.0).trunc() as i64, (n % 10.0).abs() as i64)
}

/// files.ts `readImage(path)`: the picture as a data URI and its name, or why not.
pub fn read_image(path: &str) -> Result<(String, String), String> {
    let name = basename(path);
    let Some(mime) = vault::image_type(path) else { return Err(format!("{name} is not a picture Noter can read.")) };
    let meta = std::fs::metadata(path).map_err(|e| jsfs::fs_error(&e, "stat", path))?;
    if meta.len() > vault::IMAGE_LIMIT {
        return Err(format!("{name} is {} MB. A note carries its pictures, so 12 MB is the limit.", to_fixed_1(meta.len() as f64 / 1024.0 / 1024.0)));
    }
    let bytes = jsfs::read(path)?;
    Ok((format!("data:{mime};base64,{}", base64_encode(&bytes)), name))
}

/// `projectTools`: what reading project files needs, and whether it is there.
pub fn project_tools(b: &Backend, _: &Value) -> RpcResult {
    let folder = tools::tool_dir(b, "mpp", "convert.py");
    Ok(json!({
        "java": tools::which(b, "java").is_some(),
        "reader": folder.as_deref().is_some_and(|folder| exists(&join(folder, ".venv"))),
        "uv": tools::which(b, "uv").is_some(),
        "folder": folder,
    }))
}

/// `renderPlantUml`: the SVG (the view's `AFTER` sanitizes it) or why there is none.
pub fn render_plantuml(b: &Backend, params: &Value) -> RpcResult {
    let source = opt_str(params, "source").unwrap_or("");
    let dark = params.get("dark").and_then(Value::as_bool).unwrap_or(false);
    let answer = tools::render_plantuml(b, source, dark);
    let mut out = json!({ "svg": answer.svg, "message": answer.message });
    if answer.pending {
        out["pending"] = Value::Bool(true);
    }
    Ok(out)
}

/* ------------------------------------------------------------------ *
 * Writing: MS Project XML, exports
 * ------------------------------------------------------------------ */

fn saved(written: &str) -> Value {
    json!({ "cancelled": false, "path": written, "message": format!("Saved {}", basename(written)) })
}

fn failed(message: &str) -> Value {
    json!({ "cancelled": true, "path": null, "message": message })
}

/// `escapeXml(text)`.
fn escape_xml(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    crate::js::escape_xml_into(text, &mut out);
    out
}

/// The plan's MS Project XML as the view rendered it (`BEFORE`), the file's name put in.
fn mspdi_text(params: &Value, full: &str) -> Result<String, String> {
    let rendered = params.get("mspdi").ok_or_else(|| "the plan's MS Project XML (from the view's transport) is missing".to_string())?;
    if let Some(error) = rendered.get("error").and_then(Value::as_str) {
        return Err(error.to_string());
    }
    let xml = rendered.get("xml").and_then(Value::as_str).unwrap_or("");
    Ok(xml.replacen(&format!("<Name>{MSPDI_NAME_TOKEN}</Name>"), &format!("<Name>{}</Name>", escape_xml(&basename(full))), 1))
}

/// `writeProject(doc, path, "mspdi")`.
fn write_mspdi(b: &Backend, params: &Value, path: &str) -> Result<String, String> {
    let full = resolve(&b.config.cwd, path);
    jsfs::mkdir_all(&dirname(&full))?;
    let text = mspdi_text(params, &full)?;
    jsfs::write(&full, text.as_bytes())?;
    Ok(full)
}

/// `saveFile` with `format: "mspdi"`: the plan written back as MS Project XML.
pub fn save_mspdi(b: &Backend, params: &Value, path: &str) -> RpcResult {
    Ok(match write_mspdi(b, params, path) {
        Ok(written) => {
            b.host.set_title(&files::title_for(Some(&written)));
            saved(&written)
        }
        Err(message) => failed(&message),
    })
}

/// `saveFileAs` with `format: "mspdi"`: `<name>.xml` in the folder, remembered.
pub fn save_mspdi_as(b: &Backend, params: &Value, folder: &str, name: &str) -> RpcResult {
    let lower = name.to_lowercase();
    let stem = [".noter.html", ".html", ".xml", ".mpp"].iter().find(|ext| lower.ends_with(*ext)).map_or(name, |ext| &name[..name.len() - ext.len()]);
    Ok(match write_mspdi(b, params, &join(folder, &format!("{stem}.xml"))) {
        Ok(written) => {
            b.prefs.lock().unwrap().remember(&written);
            b.host.set_title(&files::title_for(Some(&written)));
            saved(&written)
        }
        Err(message) => failed(&message),
    })
}

fn picked_folder(b: &Backend, params: &Value) -> Option<String> {
    match opt_str(params, "directory") {
        Some(dir) => Some(dir.to_string()),
        None => files::pick_folder_path(b),
    }
}

fn cancelled_save() -> Value {
    json!({ "cancelled": true, "path": null, "message": "" })
}

/// Zip entries the view rendered: `{ name, text }` or `{ name, base64 }`.
fn zip_of(entries: &[Value]) -> Vec<u8> {
    let names: Vec<Vec<u8>> = entries.iter().map(|entry| entry.get("name").and_then(Value::as_str).unwrap_or("").as_bytes().to_vec()).collect();
    let datas: Vec<Vec<u8>> = entries
        .iter()
        .map(|entry| match entry.get("text").and_then(Value::as_str) {
            Some(text) => text.as_bytes().to_vec(),
            None => base64_decode(entry.get("base64").and_then(Value::as_str).unwrap_or("")),
        })
        .collect();
    let names: Vec<&[u8]> = names.iter().map(Vec::as_slice).collect();
    let datas: Vec<&[u8]> = datas.iter().map(Vec::as_slice).collect();
    crate::zip::zip_entries(&names, &datas)
}

const EXPORT_ENDINGS: [&str; 9] = [".html", ".svg", ".json", ".pdf", ".docx", ".xml", ".xlsx", ".csv", ""];

/// `stem.replace(/\.(noter\.)?(html|svg|json|pdf|docx|xml|xlsx|csv)$/i, "")`.
fn export_stem(name: &str) -> String {
    let lower = name.to_lowercase();
    for ext in EXPORT_ENDINGS.iter().filter(|ext| !ext.is_empty()) {
        if lower.ends_with(ext) {
            let cut = name.len() - ext.len();
            let cut = if lower[..cut].ends_with(".noter") { cut - 6 } else { cut };
            return name[..cut].to_string();
        }
    }
    name.to_string()
}

/// The ending of an export's file: a plugin's format says its own (shared/docformats.ts, a plain ".ext"), Noter's are known.
fn export_suffix(format: &str, extension: Option<&str>) -> String {
    if let Some(ext) = extension {
        let plain = ext.len() > 1 && ext.len() <= 16 && ext.starts_with('.') && ext[1..].chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_');
        if plain {
            return ext.to_string();
        }
    }
    match format {
        "html" => ".noter.html",
        "svg" => ".svg",
        "pdf" => ".pdf",
        "docx" => ".docx",
        "json" => ".noter.json",
        "mspdi" => ".xml",
        "xlsx" => ".xlsx",
        "csv" => ".csv",
        _ => "undefined",
    }
    .to_string()
}

/// `exportFile`: a side export in a folder; the view rendered it (`rendered`, see shared/rpcshims.ts).
pub fn export_file(b: &Backend, params: &Value) -> RpcResult {
    let format = opt_str(params, "format").unwrap_or("");
    let Some(folder) = picked_folder(b, params) else { return Ok(cancelled_save()) };
    let title = params.get("doc").and_then(|d| d.get("title")).and_then(Value::as_str).unwrap_or("");
    let given = crate::js::trim(opt_str(params, "filename").unwrap_or(""));
    let stem = export_stem(if !given.is_empty() { given } else if !title.is_empty() { title } else { "note" });
    let rendered = params.get("rendered").cloned().unwrap_or(Value::Null);
    let suffix = export_suffix(format, rendered.get("extension").and_then(Value::as_str));
    let error = rendered.get("error").and_then(Value::as_str);
    // A preset the view could not check fails before anything is written.
    if rendered.get("stage").and_then(Value::as_str) == Some("preset") {
        return Ok(failed(error.unwrap_or("")));
    }
    let full = resolve(&b.config.cwd, &join(&folder, &format!("{stem}{suffix}")));
    let written = (|| -> Result<String, String> {
        jsfs::mkdir_all(&dirname(&full))?;
        if let Some(error) = error {
            return Err(error.to_string());
        }
        if let Some(entries) = rendered.get("entries").and_then(Value::as_array) {
            jsfs::write(&full, &zip_of(entries))?;
            return Ok(full.clone());
        }
        if let Some(html) = rendered.get("pdf").and_then(Value::as_str) {
            let comments = b.prefs.lock().unwrap().settings.print_comments;
            let page = if comments { rendered.get("pdfComments").and_then(Value::as_str).unwrap_or(html) } else { html };
            let suffix = if rendered.get("preset").and_then(Value::as_bool) == Some(true) { "-preset" } else { "" };
            return tools::write_pdf(b, page, &full, suffix);
        }
        if let Some(xml) = rendered.get("mspdi").and_then(Value::as_str) {
            let text = xml.replacen(&format!("<Name>{MSPDI_NAME_TOKEN}</Name>"), &format!("<Name>{}</Name>", escape_xml(&basename(&full))), 1);
            jsfs::write(&full, text.as_bytes())?;
            return Ok(full.clone());
        }
        let text = rendered.get("text").and_then(Value::as_str).ok_or_else(|| "the export (from the view's transport) is missing".to_string())?;
        jsfs::write(&full, text.as_bytes())?;
        Ok(full.clone())
    })();
    Ok(match written {
        Ok(path) => json!({ "cancelled": false, "path": null, "message": format!("Exported {}", basename(&path)) }),
        Err(message) => failed(&message),
    })
}

/// `exportImage`: a picture the view drew (SVG, PNG or a page), and its Markdown beside it.
pub fn export_image(b: &Backend, params: &Value) -> RpcResult {
    let data = opt_str(params, "data").unwrap_or("");
    let format = opt_str(params, "format").unwrap_or("");
    let Some(folder) = picked_folder(b, params) else { return Ok(cancelled_save()) };
    let given = crate::js::trim(opt_str(params, "filename").unwrap_or(""));
    let given = if given.is_empty() { "plan" } else { given };
    let lower = given.to_lowercase();
    let stem = [".svg", ".png", ".html", ".htm"].iter().find(|ext| lower.ends_with(*ext)).map_or(given, |ext| &given[..given.len() - ext.len()]);
    let target = join(&folder, &format!("{stem}.{format}"));
    let written = (|| -> Result<Option<Value>, String> {
        match format {
            "html" => jsfs::write(&target, data.as_bytes())?,
            "svg" => {
                let text = if data.starts_with("<?xml") { data.to_string() } else { format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n{data}") };
                jsfs::write(&target, text.as_bytes())?
            }
            _ => {
                let Some(base64) = data.strip_prefix("data:image/png;base64,") else { return Ok(Some(failed("The picture could not be drawn."))) };
                jsfs::write(&target, &base64_decode(base64))?
            }
        }
        if let Some(markdown) = opt_str(params, "markdown") {
            let notes = join(&folder, &format!("{stem}.md"));
            jsfs::write(&notes, markdown.as_bytes())?;
            return Ok(Some(json!({ "cancelled": false, "path": null, "message": format!("Exported {} and {}", basename(&target), basename(&notes)) })));
        }
        Ok(None)
    })();
    Ok(match written {
        Ok(Some(answer)) => answer,
        Ok(None) => json!({ "cancelled": false, "path": null, "message": format!("Exported {}", basename(&target)) }),
        Err(message) => failed(&message),
    })
}

/// vault.ts `freshPath(parent, name, extension)`: `Name`, `Name 2`, … whichever is free.
fn fresh_path(parent: &str, name: &str, extension: &str) -> String {
    let mut candidate = join(parent, &format!("{name}{extension}"));
    let mut n = 2;
    while exists(&candidate) {
        candidate = join(parent, &format!("{name} {n}{extension}"));
        n += 1;
    }
    candidate
}

/// Carries out a plan of a Markdown vault (shared/vaultwrite.ts) in `folder`.
fn write_vault_plan(folder: &str, ops: &[Value]) -> Result<(), String> {
    for step in ops {
        let path = step.get("path").and_then(Value::as_str).unwrap_or("");
        match step.get("op").and_then(Value::as_str) {
            Some("mkdir") => jsfs::mkdir_all(&join(folder, path))?,
            Some("write") => jsfs::write(&join(folder, path), step.get("text").and_then(Value::as_str).unwrap_or("").as_bytes())?,
            _ => {
                let dir = join(folder, "attachments");
                jsfs::mkdir_all(&dir)?;
                let target = join(&dir, step.get("name").and_then(Value::as_str).unwrap_or(""));
                match step.get("text").and_then(Value::as_str) {
                    Some(text) => jsfs::write(&target, text.as_bytes())?,
                    None => jsfs::write(&target, &base64_decode(step.get("base64").and_then(Value::as_str).unwrap_or("")))?,
                }
            }
        }
    }
    jsfs::mkdir_all(folder)
}

fn plural(count: u64, word: &str) -> String {
    format!("{count} {word}{}", if count == 1 { "" } else { "s" })
}

/// `exportMarkdown`: the note as one `.md` file, or as a folder of Markdown (a vault).
pub fn export_markdown(b: &Backend, params: &Value) -> RpcResult {
    let Some(folder) = picked_folder(b, params) else { return Ok(cancelled_save()) };
    let rendered = params.get("rendered").cloned().unwrap_or(Value::Null);
    let error = rendered.get("error").and_then(Value::as_str);
    let outcome = (|| -> Result<Value, String> {
        if opt_str(params, "mode") == Some("file") {
            let stem = rendered.get("stem").and_then(Value::as_str).unwrap_or("note");
            let full = fresh_path(&resolve(&b.config.cwd, &folder), stem, ".md");
            // `writeMarkdownFile` makes the folder before it renders.
            jsfs::mkdir_all(&dirname(&full))?;
            if let Some(error) = error {
                return Err(error.to_string());
            }
            jsfs::write(&full, rendered.get("markdown").and_then(Value::as_str).unwrap_or("").as_bytes())?;
            return Ok(json!({ "cancelled": false, "path": null, "message": format!("Exported {}", basename(&full)) }));
        }
        if let Some(error) = error {
            return Err(error.to_string());
        }
        let name = rendered.get("name").and_then(Value::as_str).unwrap_or("Note");
        let vault = fresh_path(&resolve(&b.config.cwd, &folder), name, "");
        write_vault_plan(&vault, rendered.get("ops").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]))?;
        let written = rendered.get("files").and_then(Value::as_u64).unwrap_or(0);
        let attachments = rendered.get("attachments").and_then(Value::as_u64).unwrap_or(0);
        let extra = if attachments > 0 { format!(" and {}", plural(attachments, "attachment")) } else { String::new() };
        Ok(json!({ "cancelled": false, "path": vault, "message": format!("Exported {} Markdown file{}{extra} to {}", written, if written == 1 { "" } else { "s" }, basename(&vault)) }))
    })();
    Ok(outcome.unwrap_or_else(|message| json!({ "cancelled": true, "path": null, "message": message })))
}

/// `exportCanvas`: one drawing as a `.canvas` file.
pub fn export_canvas(b: &Backend, params: &Value) -> RpcResult {
    let Some(folder) = picked_folder(b, params) else { return Ok(cancelled_save()) };
    let rendered = params.get("rendered").cloned().unwrap_or(Value::Null);
    let outcome = (|| -> Result<Value, String> {
        let stem = rendered.get("stem").and_then(Value::as_str).unwrap_or("note");
        let full = fresh_path(&resolve(&b.config.cwd, &folder), stem, ".canvas");
        if let Some(error) = rendered.get("error").and_then(Value::as_str) {
            return Err(error.to_string());
        }
        jsfs::mkdir_all(&dirname(&full))?;
        jsfs::write(&full, rendered.get("canvas").and_then(Value::as_str).unwrap_or("").as_bytes())?;
        Ok(json!({ "cancelled": false, "path": null, "message": format!("Exported {}", basename(&full)) }))
    })();
    Ok(outcome.unwrap_or_else(|message| json!({ "cancelled": true, "path": null, "message": message })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_both_ways() {
        for bytes in [&b""[..], b"f", b"fo", b"foo", b"foob", b"fooba", b"foobar", &[0, 255, 128, 7]] {
            assert_eq!(base64_decode(&base64_encode(bytes)), bytes);
        }
        assert_eq!(base64_encode(b"foobar"), "Zm9vYmFy");
        assert_eq!(base64_decode("Zm9v\nYmFy"), b"foobar");
        assert_eq!(base64_decode("_-8"), base64_decode("/+8"));
    }

    #[test]
    fn what_a_file_is() {
        assert!(is_importable("a.DOCX"));
        assert!(!is_importable("a.txt"));
        assert!(looks_like_mspdi("<?xml?><Project xmlns=\"http://schemas.microsoft.com/project\"><Tasks/>"));
        assert!(looks_like_mspdi("<Project>\n<SaveVersion>14</SaveVersion>"));
        assert!(!looks_like_mspdi("<Projects><Tasks>"));
        assert!(!looks_like_mspdi("<x/>"));
        assert_eq!(export_stem("Plan.noter.HTML"), "Plan");
        assert_eq!(export_stem("a.csv"), "a");
        assert_eq!(export_stem("a.txt"), "a.txt");
        assert_eq!(plan_stem("/x/plan.v2.mpp"), "plan.v2");
        assert_eq!(to_fixed_1(12.25), "12.3");
        assert_eq!(to_fixed_1(13.0), "13.0");
    }

    #[test]
    fn an_export_is_named_by_its_format_or_the_ending_its_plugin_gives() {
        assert_eq!(export_suffix("pdf", None), ".pdf");
        assert_eq!(export_suffix("mspdi", None), ".xml");
        assert_eq!(export_suffix("ics", Some(".ics")), ".ics");
        assert_eq!(export_suffix("mspdi", Some(".xml")), ".xml");
        // An ending that is not a plain one is not trusted: the known one, or none.
        assert_eq!(export_suffix("csv", Some("/../x")), ".csv");
        assert_eq!(export_suffix("odd", Some("")), "undefined");
    }

    #[test]
    fn import_messages_as_the_script_words_them() {
        let imported = Imported { build: Value::Null, plan: false, notes: vec!["2 pictures left out".into(), "a table cut".into()] };
        assert_eq!(import_message("a.docx", &imported), "Opened a.docx as a new note. Save it to keep it. 2 pictures left out. A table cut.");
        let plan = Imported { build: Value::Null, plan: true, notes: vec![] };
        assert_eq!(import_message("p.csv", &plan), "Opened p.csv as a plan.");
    }
}
