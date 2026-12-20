//! Work package 2 (docs/TAURI-MIGRATION.md): what the Bun process kept
//! in ~/Noter besides notes, and the explorer's file operations.
//!
//! - `drafts`: unsaved changes (bun/drafts.ts): saveDraft, discardDraft, listDrafts;
//! - `session`: the tabs to reopen and workspace files (bun/session.ts):
//!   saveSession, loadSession, saveWorkspace, openWorkspace;
//! - `templates`: saved templates (bun/usertemplates.ts): listTemplates,
//!   readTemplate, saveTemplate, deleteTemplate;
//! - `plugins`: listPlugins (bun/plugins.ts);
//! - `vaultops`: vaultCreate, vaultMove, vaultRename, vaultTrash (bun/vault.ts, vaultrpc.ts);
//! - `sample`: openSample (bun/index.ts, files.ts `samplePath`).
//!
//! Pure document transforms the Bun handlers ran stay on the view's side
//! (src/shared/rpcshims.ts): the new note's and the template's page
//! (`toHtml`) come in as `html`; a document the Rust reader declines
//! goes back as `docText` for `fromHtml`/`normalizeDoc` there.
//!
//! JSON written to disk goes through `note::json` (`J`), which keeps
//! JavaScript's key order and writes numbers as `JSON.stringify` does, so
//! the files are byte for byte the Bun handlers' files.

pub mod drafts;
pub mod plugins;
pub mod sample;
pub mod session;
pub mod templates;
pub mod vaultops;
#[cfg(test)]
mod tests;

use super::jsfs::{self, resolve};
use super::Backend;
use crate::note::json::{self as nj, obj_set, J};
use serde_json::Value;
use std::borrow::Cow;

/// A path as the file system sees it: relative ones against the back end's working folder (`process.cwd()`).
pub(crate) fn full(b: &Backend, path: &str) -> String {
    resolve(&b.config.cwd, path)
}

/// A JSON value as JavaScript holds it after `JSON.parse` (key order as JavaScript keeps it).
pub(crate) fn to_j(value: &Value) -> J<'static> {
    match value {
        Value::Null => J::Null,
        Value::Bool(b) => J::Bool(*b),
        Value::Number(n) => J::Num(n.as_f64().unwrap_or(f64::NAN)),
        Value::String(s) => J::Str(Cow::Owned(s.clone())),
        Value::Array(items) => J::Arr(items.iter().map(to_j).collect()),
        Value::Object(map) => {
            let mut fields = Vec::with_capacity(map.len());
            for (key, item) in map {
                obj_set(&mut fields, Cow::Owned(key.clone()), to_j(item));
            }
            J::Obj(fields)
        }
    }
}

/// A `J` with every borrowed string made owned.
pub(crate) fn owned(value: &J<'_>) -> J<'static> {
    match value {
        J::Null => J::Null,
        J::Bool(b) => J::Bool(*b),
        J::Num(n) => J::Num(*n),
        J::Str(s) => J::Str(Cow::Owned(s.to_string())),
        J::Arr(items) => J::Arr(items.iter().map(owned).collect()),
        J::Obj(fields) => J::Obj(fields.iter().map(|(k, v)| (Cow::Owned(k.to_string()), owned(v))).collect()),
    }
}

/// A `J` as an answer's JSON value.
pub(crate) fn to_value(value: &J<'_>) -> Value {
    serde_json::from_str(&nj::to_string(value)).expect("J writes JSON")
}

/// `JSON.parse(text)`: the value, or None where JavaScript throws. Values the
/// exact parser declines (see note/json.rs) are read by serde_json instead.
pub(crate) fn parse_js(text: &str) -> Option<J<'static>> {
    match nj::parse(text) {
        Ok(value) => Some(owned(&value)),
        Err(_) => serde_json::from_str::<Value>(text).ok().map(|value| to_j(&value)),
    }
}

/// JavaScriptCore's `JSON.parse` error message for the commonest bad files
/// (empty, a word, markup); "Unable to parse JSON string" otherwise.
pub(crate) fn json_error(text: &str) -> String {
    let body = text.trim_start_matches([' ', '\t', '\n', '\r']);
    let reason = match body.chars().next() {
        None => "Unexpected EOF".to_string(),
        Some(c) if c.is_ascii_alphabetic() => {
            let word: String = body.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '$').collect();
            format!("Unexpected identifier \"{word}\"")
        }
        Some(c) if !matches!(c, '{' | '[' | '"' | '-' | '0'..='9') => format!("Unrecognized token '{c}'"),
        Some(_) => "Unable to parse JSON string".to_string(),
    };
    format!("JSON Parse error: {reason}")
}

/// `JSON.stringify(value, null, 2)`.
pub(crate) fn stringify_pretty(value: &J<'_>) -> String {
    fn write(out: &mut String, value: &J<'_>, depth: usize) {
        match value {
            J::Arr(items) if !items.is_empty() => {
                out.push('[');
                for (i, item) in items.iter().enumerate() {
                    out.push_str(if i > 0 { ",\n" } else { "\n" });
                    out.push_str(&"  ".repeat(depth + 1));
                    write(out, item, depth + 1);
                }
                out.push('\n');
                out.push_str(&"  ".repeat(depth));
                out.push(']');
            }
            J::Obj(fields) if !fields.is_empty() => {
                out.push('{');
                for (i, (key, item)) in fields.iter().enumerate() {
                    out.push_str(if i > 0 { ",\n" } else { "\n" });
                    out.push_str(&"  ".repeat(depth + 1));
                    nj::write_str(out, key);
                    out.push_str(": ");
                    write(out, item, depth + 1);
                }
                out.push('\n');
                out.push_str(&"  ".repeat(depth));
                out.push('}');
            }
            other => nj::write(out, other),
        }
    }
    let mut out = String::new();
    write(&mut out, value, 0);
    out
}

/// `new Date().toISOString()`.
pub(crate) fn iso_now() -> String {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    iso_time(now.as_millis() as i64)
}

/// An instant (ms since 1970) as `toISOString` writes it.
pub(crate) fn iso_time(ms: i64) -> String {
    let days = ms.div_euclid(86_400_000);
    let in_day = ms.rem_euclid(86_400_000);
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        in_day / 3_600_000,
        in_day / 60_000 % 60,
        in_day / 1000 % 60,
        in_day % 1000
    )
}

/// Writes `text` to `path` through `<path>.tmp` and a rename: a half-written file never replaces a whole one.
pub(crate) fn write_atomic(path: &str, text: &str) -> Result<(), String> {
    let scratch = format!("{path}.tmp");
    jsfs::write(&scratch, text.as_bytes())?;
    rename(&scratch, path)
}

/// `renameSync(from, to)`, failing as Bun words it.
pub(crate) fn rename(from: &str, to: &str) -> Result<(), String> {
    std::fs::rename(from, to).map_err(|e| jsfs::fs_error(&e, "rename", &format!("{from}' -> '{to}")))
}

/// `String.prototype.replace(/[^\w-]/g, "").slice(0, 64)`: a key that is safe as a file name.
pub(crate) fn safe_key(key: &str) -> String {
    key.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').take(64).collect()
}

/// `fs.statSync(path).isDirectory()` (links followed), false when it cannot be read.
pub(crate) fn is_dir(path: &str) -> bool {
    std::fs::metadata(path).is_ok_and(|m| m.is_dir())
}

/// A note's document as the Bun side's `readNotePath` reads it.
pub(crate) enum NoteRead {
    /// The document, normalised (JSON).
    Doc(String),
    /// The Rust reader declined it: the document's JSON as found in the file, for the view's `fromHtml`.
    Text(String),
}

/// `readNotePath(path)`: `Ok(None)` where `fromHtml` gives null, `Err` as `readFileSync` throws.
pub(crate) fn read_note(path: &str) -> Result<Option<NoteRead>, String> {
    let bytes = jsfs::read(path)?;
    let text = String::from_utf8_lossy(&bytes);
    Ok(match crate::note::read_text(&text) {
        Ok(json) if json == "null" => None,
        Ok(json) => Some(NoteRead::Doc(json)),
        Err(_) => crate::note::doc_text(&text).map(|found| NoteRead::Text(found.to_string())),
    })
}
