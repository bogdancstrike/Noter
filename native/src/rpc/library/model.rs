//! What the workspace store keeps of a note (`shared/workspaceindex.ts`
//! `NoteEntry`, `PageEntry`, `PageLink`; `shared/search.ts` `NoteOutline`)
//! and the small helpers of those modules that must match JavaScript to
//! the letter: node ids (`refKey`), `lower`, `stemOf`, `mentionPrefixes`,
//! local days (`dayOf`, `dayTime`) and the pages' dates (`datePage`).

use crate::markdown::js::trim;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// `NoteKey`: a note by its file, and by its session id while it is open.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NoteKey {
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default, deserialize_with = "string_or_empty")]
    pub note_id: String,
}

fn string_or_empty<'de, D: serde::Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    Ok(Option::<String>::deserialize(d)?.unwrap_or_default())
}

/// Paths compare with forward slashes (itemref.ts `normPath`).
pub fn norm_path(path: &str) -> String {
    path.replace('\\', "/")
}

/// itemref.ts `sameNote`.
pub fn same_note(a: &NoteKey, b: &NoteKey) -> bool {
    if !a.note_id.is_empty() && !b.note_id.is_empty() && a.note_id == b.note_id {
        return true;
    }
    matches!((&a.path, &b.path), (Some(x), Some(y)) if !x.is_empty() && !y.is_empty() && norm_path(x) == norm_path(y))
}

fn note_key_string(note: &NoteKey) -> String {
    if !note.note_id.is_empty() {
        format!("id:{}", note.note_id)
    } else {
        format!("path:{}", norm_path(note.path.as_deref().unwrap_or("")))
    }
}

/// `pageNodeId`: the `refKey` of a page ref.
pub fn page_node_id(note: &NoteKey, page_id: &str) -> String {
    format!("page|{}|{page_id}", note_key_string(note))
}

/// `noteGroupId`: the `refKey` of a note ref.
pub fn note_group_id(note: &NoteKey) -> String {
    format!("note|{}", note_key_string(note))
}

/// `blockNodeId`.
pub fn block_node_id(note: &NoteKey, page_id: &str, block_id: &str) -> String {
    format!("block|{}|{page_id}|{block_id}", note_key_string(note))
}

/// `tagNodeId` (graphmodel.ts).
pub fn tag_node_id(key: &str) -> String {
    format!("tag:{key}")
}

/// `lower`: trimmed, lower case (JavaScript's `trim` and `toLowerCase`).
pub fn lower(text: &str) -> String {
    trim(text).to_lowercase()
}

/// `stemOf` of workspaceindex.ts: a file's name without Noter's extensions; "" for none.
pub fn stem_of(path: Option<&str>) -> String {
    match path {
        Some(path) if !path.is_empty() => crate::markdown::entry::stem_of(path),
        _ => String::new(),
    }
}

/// Where a link goes, as written (`PageTarget`).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Target {
    #[serde(rename_all = "camelCase")]
    Page { page_id: String },
    #[serde(rename_all = "camelCase")]
    File {
        path: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        page_id: Option<String>,
    },
    Wiki {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        note: Option<String>,
        page: String,
    },
    Mention { text: String },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageLink {
    pub to: Target,
    pub block_id: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub item: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Heading {
    pub block_id: String,
    pub text: String,
    #[serde(default)]
    pub level: Value,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Feature {
    pub block_id: String,
    pub kind: String,
    pub title: String,
    pub items: f64,
}

/// `PageEntry`, less `note` (its note's) and `properties` (read for the dates, then let go).
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageEntry {
    pub page_id: String,
    pub title: String,
    pub trail: Vec<String>,
    pub parent_id: Option<String>,
    pub level: f64,
    pub folder: bool,
    pub tags: Vec<String>,
    #[serde(default, skip_serializing)]
    pub properties: Option<serde_json::Map<String, Value>>,
    pub headings: Vec<Heading>,
    pub block_ids: Vec<String>,
    pub links: Vec<PageLink>,
    pub mentions: Vec<PageLink>,
    pub embeds: Vec<PageLink>,
    pub features: Vec<Feature>,
    #[serde(default)]
    pub created: String,
    #[serde(default)]
    pub updated: String,
    /// The created day came from a property (else the file's day).
    #[serde(default)]
    pub created_from_property: bool,
}

/// `NoteEntry`.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteEntry {
    pub note: NoteKey,
    pub title: String,
    pub path: Option<String>,
    pub mtime: f64,
    pub size: f64,
    pub pages: Vec<PageEntry>,
}

/// `NoteOutline`: what result rows read of a note.
#[derive(Clone, Debug, Serialize, Deserialize, Default)]
pub struct Outline {
    pub title: String,
    pub pages: Vec<OutlinePage>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct OutlinePage {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub level: Value,
}

/// What the readers (note/index.rs, markdown/) give for one note.
#[derive(Deserialize)]
pub struct ReadNote {
    pub outline: Outline,
    pub title: String,
    pub pages: Vec<PageEntry>,
}

/* ------------------------------------------------------------------ *
 * Days
 * ------------------------------------------------------------------ */

fn local_tm(ms: f64) -> Option<libc::tm> {
    if !ms.is_finite() {
        return None;
    }
    let secs = (ms / 1000.0).floor() as libc::time_t;
    // SAFETY: localtime_r fills the struct given; both live for the call.
    unsafe {
        let mut tm: libc::tm = std::mem::zeroed();
        (!libc::localtime_r(&secs, &mut tm).is_null()).then_some(tm)
    }
}

/// `dayOf`: a time as a local day, `YYYY-MM-DD`.
pub fn day_of(ms: f64) -> String {
    match local_tm(ms) {
        Some(tm) => format!("{}-{:02}-{:02}", tm.tm_year as i64 + 1900, tm.tm_mon + 1, tm.tm_mday),
        None => "NaN-NaN-NaN".into(),
    }
}

/// Reads the time zone again (`TZ` may have changed since the process started: a test runner sets it).
pub fn sync_time_zone() {
    extern "C" {
        fn tzset();
    }
    // SAFETY: tzset only reads the environment and sets libc's zone globals.
    unsafe { tzset() }
}

/// `new Date(y, m - 1, d).getTime()`: local midnight (dates roll over as JavaScript's do).
pub fn local_midnight(y: i64, m: i64, d: i64) -> f64 {
    // SAFETY: mktime reads and normalises the struct given.
    unsafe {
        let mut tm: libc::tm = std::mem::zeroed();
        tm.tm_year = (y - 1900) as libc::c_int;
        tm.tm_mon = (m - 1) as libc::c_int;
        tm.tm_mday = d as libc::c_int;
        tm.tm_isdst = -1;
        let t = libc::mktime(&mut tm);
        if t == -1 && !(tm.tm_year == 69 && tm.tm_mon == 11 && tm.tm_mday == 31) {
            return f64::NAN;
        }
        t as f64 * 1000.0
    }
}

/// `dayTime`: a `YYYY-MM-DD` day's local midnight, NaN for none.
pub fn day_time(day: &str) -> f64 {
    if day.is_empty() {
        return f64::NAN;
    }
    let parts: Vec<f64> = day.split('-').map(|p| if p.is_empty() { 0.0 } else { p.parse::<f64>().unwrap_or(f64::NAN) }).collect();
    let get = |i: usize| parts.get(i).copied().unwrap_or(f64::NAN);
    let (y, m, d) = (get(0), get(1), get(2));
    if !y.is_finite() || !m.is_finite() || !d.is_finite() {
        return f64::NAN;
    }
    local_midnight(y as i64, m as i64, d as i64)
}

const MONTHS: [&str; 12] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/// The common shapes of `Date.parse` that are not ISO (those are read before it is asked):
/// `March 7, 2024`, `7 Mar 2024`, `Thu, 07 Mar 2024 10:00`, `2024/03/07`, `3/7/2024`, each
/// maybe with a time. The local day, or None where JavaScript gives NaN (or a shape this
/// does not read).
fn parse_date_day(text: &str) -> Option<String> {
    let lower = text.to_ascii_lowercase();
    let tokens: Vec<&str> = lower.split(|c: char| c.is_whitespace() || c == ',').filter(|t| !t.is_empty()).collect();
    let mut month: Option<i64> = None;
    let mut numbers: Vec<i64> = Vec::new();
    let mut slashed: Option<Vec<i64>> = None;
    for token in &tokens {
        if token.contains(':') {
            continue; // a time of day
        }
        if token.contains('/') {
            let parts: Option<Vec<i64>> = token.split('/').map(|p| p.parse().ok()).collect();
            slashed = Some(parts?);
            continue;
        }
        if let Ok(n) = token.parse::<i64>() {
            numbers.push(n);
            continue;
        }
        let word = token.trim_end_matches('.');
        if let Some(at) = MONTHS.iter().position(|m| word.starts_with(m)) {
            month = Some(at as i64 + 1);
            continue;
        }
        if ["mon", "tue", "wed", "thu", "fri", "sat", "sun", "am", "pm", "gmt", "utc", "z"].iter().any(|w| word.starts_with(w)) {
            continue;
        }
        if word.starts_with('+') || word.starts_with('-') {
            continue;
        }
        return None;
    }
    let (y, m, d) = if let Some(parts) = slashed {
        match parts.as_slice() {
            [y, m, d] if *y > 31 => (*y, *m, *d),
            [m, d, y] => (if *y < 50 { y + 2000 } else if *y < 100 { y + 1900 } else { *y }, *m, *d),
            _ => return None,
        }
    } else {
        let month = month?;
        let (d, y) = match numbers.as_slice() {
            [a, b] if *a > 31 => (*b, *a),
            [a, b] => (*a, *b),
            _ => return None,
        };
        (y, month, d)
    };
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let ms = local_midnight(y, m, d);
    ms.is_finite().then(|| day_of(ms))
}

/// `dayOfValue`: a property value as a day, or None when it does not read as a date.
fn day_of_value(value: Option<&Value>) -> Option<String> {
    let Some(Value::String(text)) = value else { return None };
    let text = trim(text);
    if text.is_empty() {
        return None;
    }
    let b = text.as_bytes();
    if b.len() >= 10 && b[..4].iter().all(u8::is_ascii_digit) && b[4] == b'-' && b[5..7].iter().all(u8::is_ascii_digit) && b[7] == b'-' && b[8..10].iter().all(u8::is_ascii_digit) {
        return Some(text[..10].to_owned());
    }
    parse_date_day(text)
}

const CREATED_KEYS: [&str; 3] = ["created", "date", "created at"];
const UPDATED_KEYS: [&str; 4] = ["updated", "modified", "updated at", "last modified"];

fn date_property(properties: Option<&serde_json::Map<String, Value>>, keys: &[&str]) -> Option<String> {
    let properties = properties?;
    keys.iter().find_map(|key| day_of_value(properties.get(*key)))
}

/// `datePage`: a page's dates from its properties, else the file's day.
pub fn date_page(page: &mut PageEntry, file_day: &str) {
    let created = date_property(page.properties.as_ref(), &CREATED_KEYS);
    let updated = date_property(page.properties.as_ref(), &UPDATED_KEYS);
    page.created_from_property = created.is_some();
    page.created = created.unwrap_or_else(|| file_day.to_owned());
    page.updated = updated.unwrap_or_else(|| file_day.to_owned());
    page.properties = None;
}

/* ------------------------------------------------------------------ *
 * Mentions
 * ------------------------------------------------------------------ */

fn title_end(unit: u16) -> bool {
    let Some(ch) = char::from_u32(unit as u32) else { return false };
    crate::markdown::js::is_ws(ch) || matches!(ch, '.' | ',' | ';' | ':' | '!' | '?' | ')' | ']' | '}' | '"' | '\'' | '\u{2026}')
}

/// `mentionPrefixes`: the titles a plain-text mention may name, longest first.
pub fn mention_prefixes(text: &str) -> Vec<String> {
    // `text.replace(/\s+/g, " ").slice(0, 60)`, in UTF-16 units.
    let mut clean: Vec<u16> = Vec::new();
    let mut space = false;
    for ch in text.chars() {
        if crate::markdown::js::is_ws(ch) {
            if !space {
                clean.push(b' ' as u16);
            }
            space = true;
            continue;
        }
        space = false;
        let mut buf = [0u16; 2];
        clean.extend_from_slice(ch.encode_utf16(&mut buf));
    }
    clean.truncate(60);
    let mut out: Vec<String> = Vec::new();
    let len = clean.len();
    for end in (1..=len).rev() {
        if end < len && !title_end(clean[end]) {
            continue;
        }
        let prefix = String::from_utf16_lossy(&clean[..end]);
        let prefix = trim(&prefix);
        if !prefix.is_empty() && !out.iter().any(|known| known == prefix) {
            out.push(prefix.to_owned());
        }
    }
    out
}

/// What `Number(x)` prints as JSON for a level and the like (`1`, not `1.0`).
pub fn num(n: f64) -> Value {
    if n.fract() == 0.0 && n.abs() < 9.0e15 {
        Value::from(n as i64)
    } else {
        serde_json::Number::from_f64(n).map_or(Value::Null, Value::Number)
    }
}

/// A JSON object of values already made, moved in (`json!` would copy each one).
pub fn obj<const N: usize>(fields: [(&str, serde_json::Value); N]) -> serde_json::Value {
    serde_json::Value::Object(fields.into_iter().map(|(k, v)| (k.to_owned(), v)).collect())
}
