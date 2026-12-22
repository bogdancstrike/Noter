//! File types (docs/PLUGINS.md, "File types"): a plugin renders a note as
//! its format in the view and the back end writes what it rendered.
//!
//! What the view sends is a *rendered* file (shared/exportrender.ts
//! `RenderedExport`, mainview/filetypes.ts): `text`, `base64` bytes, zip
//! `entries`, a page to print as a PDF (`pdf`, `pdfComments`), or `error`.
//! The same writer serves `exportFile`, `exportRendered` (an export of a
//! plugin's file type), and `saveFile` / `saveFileAs` of a note whose
//! format is a plugin's (a Word or CSV file opened and saved back).

use super::files;
use super::filewrite;
use super::jsfs::{self, basename, dirname, join, resolve};
use super::wp3::{base64_decode, MSPDI_NAME_TOKEN};
use super::wp3::tools;
use super::{opt_str, Backend, RpcResult};
use serde_json::{json, Value};

/// Zip entries the view rendered: `{ name, text }` or `{ name, base64 }`.
pub fn zip_of(entries: &[Value]) -> Vec<u8> {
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

fn escape_xml(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    crate::js::escape_xml_into(text, &mut out);
    out
}

/// Writes a rendered file at `full` (its folder made first); the path written.
pub fn write_rendered(b: &Backend, rendered: &Value, full: &str) -> Result<String, String> {
    filewrite::make_folder(&dirname(full))?;
    if let Some(error) = rendered.get("error").and_then(Value::as_str) {
        return Err(error.to_string());
    }
    if let Some(entries) = rendered.get("entries").and_then(Value::as_array) {
        filewrite::write(full, &zip_of(entries))?;
        return Ok(full.to_string());
    }
    if let Some(html) = rendered.get("pdf").and_then(Value::as_str) {
        let comments = b.prefs.lock().unwrap().settings.print_comments;
        let page = if comments { rendered.get("pdfComments").and_then(Value::as_str).unwrap_or(html) } else { html };
        let suffix = if rendered.get("preset").and_then(Value::as_bool) == Some(true) { "-preset" } else { "" };
        return tools::write_pdf(b, page, full, suffix);
    }
    if let Some(xml) = rendered.get("mspdi").and_then(Value::as_str) {
        let text = xml.replacen(&format!("<Name>{MSPDI_NAME_TOKEN}</Name>"), &format!("<Name>{}</Name>", escape_xml(&basename(full))), 1);
        filewrite::write(full, text.as_bytes())?;
        return Ok(full.to_string());
    }
    if let Some(base64) = rendered.get("base64").and_then(Value::as_str) {
        filewrite::write(full, &base64_decode(base64))?;
        return Ok(full.to_string());
    }
    let text = rendered.get("text").and_then(Value::as_str).ok_or_else(|| "the file (from the view's transport) is missing".to_string())?;
    filewrite::write(full, text.as_bytes())?;
    Ok(full.to_string())
}

/// ".docx", "docx", "" → ".docx" (or nothing); only letters, digits, dots, dashes and underscores.
pub fn clean_extension(extension: &str) -> String {
    let trimmed = crate::js::trim(extension);
    if trimmed.is_empty() {
        return String::new();
    }
    let dotted = if trimmed.starts_with('.') { trimmed.to_string() } else { format!(".{trimmed}") };
    dotted.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_')).collect()
}

/// The name without the extension it is given in (any case), or a note's own endings.
pub fn stem_without(name: &str, extension: &str) -> String {
    let lower = name.to_lowercase();
    let ext = extension.to_lowercase();
    if !ext.is_empty() && lower.ends_with(&ext) && name.len() > ext.len() {
        return name[..name.len() - ext.len()].to_string();
    }
    for ending in [".noter.html", ".noter.json", ".html"] {
        if lower.ends_with(ending) && name.len() > ending.len() {
            return name[..name.len() - ending.len()].to_string();
        }
    }
    name.to_string()
}

/// The extensions the view's plugins read themselves (`extensions` of `openFile` / `openFiles`), lower case with the dot.
pub fn view_extensions(params: &Value) -> Vec<String> {
    params
        .get("extensions")
        .and_then(Value::as_array)
        .map(|list| list.iter().filter_map(Value::as_str).map(clean_extension).filter(|ext| ext.len() > 1).map(|ext| ext.to_lowercase()).collect())
        .unwrap_or_default()
}

/// Whether a file is one a plugin reads in the view (and Noter's own readers do not).
pub fn is_view_type(path: &str, view_types: &[String]) -> bool {
    let lower = path.to_lowercase();
    view_types.iter().any(|ext| lower.ends_with(ext.as_str()))
}

/// The most a plugin is given to read in the view.
const VIEW_READ_LIMIT: u64 = 64 * 1024 * 1024;

/// `readAny`, or a file a plugin's file type reads in the view: its bytes go to the view as a `file` recipe.
pub(crate) fn read_any_or_view(b: &Backend, path: &str, view_types: &[String]) -> Result<files::Opened, super::RpcError> {
    if !is_view_type(path, view_types) {
        return files::read_any(b, path, false);
    }
    let full = resolve(&b.config.cwd, path);
    let size = std::fs::metadata(&full).map(|m| m.len()).map_err(|e| super::RpcError::Failed(format!("Could not open {}: {e}", basename(&full))))?;
    if size > VIEW_READ_LIMIT {
        return Err(super::RpcError::Failed(format!("{} is too big to open ({} MB; 64 MB at most).", basename(&full), size / (1024 * 1024))));
    }
    let bytes = jsfs::read(&full).map_err(super::RpcError::Failed)?;
    b.prefs.lock().unwrap().remember(&full);
    let recipe = json!({ "kind": "file", "name": basename(&full), "source": full, "base64": super::wp3::base64_encode(&bytes) });
    Ok(files::Opened { path: None, read: files::Read::Build(recipe), format: None, message: Some(format!("Opened {}", basename(&full))), succeeds: true, title: None })
}

fn failed(message: &str) -> Value {
    json!({ "cancelled": true, "path": null, "message": message })
}

/// `exportRendered`: a file a plugin's file type rendered, written as `<filename><extension>` in the folder.
pub fn export_rendered(b: &Backend, params: &Value) -> RpcResult {
    let folder = match opt_str(params, "directory") {
        Some(dir) => Some(dir.to_string()),
        None => files::pick_folder_path(b),
    };
    let Some(folder) = folder else { return Ok(json!({ "cancelled": true, "path": null, "message": "" })) };
    let extension = clean_extension(opt_str(params, "extension").unwrap_or(""));
    let given = crate::js::trim(opt_str(params, "filename").unwrap_or(""));
    let stem = stem_without(if given.is_empty() { "note" } else { given }, &extension);
    let full = resolve(&b.config.cwd, &join(&folder, &format!("{stem}{extension}")));
    let rendered = params.get("rendered").cloned().unwrap_or(Value::Null);
    Ok(match write_rendered(b, &rendered, &full) {
        Ok(path) => json!({ "cancelled": false, "path": path, "message": format!("Exported {}", basename(&path)) }),
        Err(message) => failed(&message),
    })
}

/// `saveFile` of a note in a plugin's format: written back to its own file, as it is named.
pub fn save_rendered(b: &Backend, params: &Value, path: &str) -> RpcResult {
    let full = resolve(&b.config.cwd, path);
    let rendered = params.get("rendered").cloned().unwrap_or(Value::Null);
    Ok(match write_rendered(b, &rendered, &full) {
        Ok(written) => {
            b.prefs.lock().unwrap().remember(&written);
            b.host.set_title(&files::title_for(Some(&written)));
            json!({ "cancelled": false, "path": written, "message": format!("Saved {}", basename(&written)) })
        }
        Err(message) => failed(&message),
    })
}

/// `saveFileAs` in a plugin's format: `<name><extension>` in the folder.
pub fn save_rendered_as(b: &Backend, params: &Value, folder: &str, name: &str) -> RpcResult {
    let extension = clean_extension(opt_str(params, "extension").unwrap_or(""));
    let stem = stem_without(name, &extension);
    save_rendered(b, params, &join(folder, &format!("{stem}{extension}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extensions_are_cleaned() {
        assert_eq!(clean_extension("docx"), ".docx");
        assert_eq!(clean_extension(".CSV"), ".CSV");
        assert_eq!(clean_extension(" .t/s\\v "), ".tsv");
        assert_eq!(clean_extension(""), "");
    }

    #[test]
    fn stems_drop_the_given_extension_or_a_notes() {
        assert_eq!(stem_without("Report.DOCX", ".docx"), "Report");
        assert_eq!(stem_without("Report", ".docx"), "Report");
        assert_eq!(stem_without("Report.noter.html", ".docx"), "Report");
        assert_eq!(stem_without("data.v2", ".csv"), "data.v2");
        assert_eq!(stem_without(".csv", ".csv"), ".csv");
    }
}
