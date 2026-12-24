//! The normalisers serialize.ts borrows from other modules: boards and
//! card comments (shared/kanban.ts), bases (shared/bases.ts), canvases
//! (shared/canvas.ts), review threads (shared/comments.ts), page
//! properties (shared/properties.ts), embeds (shared/embeds.ts) and
//! pictures (`imageSource`, shared/document.ts).

use super::js::*;
use super::json::{obj_set, J, S};
use std::borrow::Cow;
use super::Bail;
use crate::markdown::js::js_re;
use rustc_hash::FxHashSet as HashSet;

const BASE_OPS: &[&str] = &["is", "is-not", "contains", "empty", "not-empty", "gt", "lt", "before", "after", "checked", "unchecked"];
const BASE_SCOPES: &[&str] = &["note", "subtree", "vault"];
const BASE_VIEWS: &[&str] = &["table", "cards", "board"];
const PROPERTY_TYPES: &[&str] = &["text", "number", "date", "list", "checkbox"];
const DEFAULT_COLUMNS: &[&str] = &["TO DO", "IN PROGRESS", "DONE"];
pub const CANVAS_APPSTATE_KEYS: &[&str] = &[
    "viewBackgroundColor",
    "gridSize",
    "gridStep",
    "gridModeEnabled",
    "objectsSnapModeEnabled",
    "scrollX",
    "scrollY",
    "zoom",
    "currentItemStrokeColor",
    "currentItemBackgroundColor",
    "currentItemFillStyle",
    "currentItemStrokeWidth",
    "currentItemStrokeStyle",
    "currentItemRoughness",
    "currentItemOpacity",
    "currentItemFontFamily",
    "currentItemFontSize",
    "currentItemTextAlign",
    "currentItemStartArrowhead",
    "currentItemEndArrowhead",
    "currentItemArrowType",
    "currentItemRoundness",
    "name",
];
const CANVAS_ELEMENTS: usize = 50_000;
const CANVAS_FILES: usize = 1000;
const CANVAS_FILE_CHARS: usize = 40_000_000;
const CANVAS_SVG_CHARS: usize = 60_000_000;

#[cfg(test)]
pub fn constants() -> Vec<(&'static str, &'static [&'static str])> {
    vec![("BASE_OPS", BASE_OPS), ("BASE_SCOPES", BASE_SCOPES), ("BASE_VIEWS", BASE_VIEWS), ("PROPERTY_TYPES", PROPERTY_TYPES), ("DEFAULT_COLUMNS", DEFAULT_COLUMNS), ("CANVAS_APPSTATE_KEYS", CANVAS_APPSTATE_KEYS)]
}

/// `records(value)`: the entries of an array that are objects (arrays too).
fn records<'b, 'a>(v: Option<&'b J<'a>>) -> impl Iterator<Item = &'b J<'a>> {
    list(v).iter().filter(|e| e.truthy() && e.is_object())
}

/* ------------------------------ pictures ------------------------------ */

/// `[a-z0-9+/=\s]*` (any case) to the end: a picture's bytes, so ASCII is checked a byte at a time.
fn is_b64_tail(rest: &str) -> bool {
    let ascii_ok = |b: u8| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/' | b'=' | b'\t' | b'\n' | 0x0B | 0x0C | b'\r' | b' ');
    if rest.bytes().all(ascii_ok) {
        return true;
    }
    rest.chars().all(|c| (c.is_ascii() && ascii_ok(c as u8)) || crate::markdown::js::is_ws(c))
}

/// `[a-z0-9.+-]+` (any case) up to `stop`; the rest after it.
fn mime_part(text: &str, stop: char) -> Option<&str> {
    let end = text.find(|c: char| !(c.is_ascii_alphanumeric() || c == '.' || c == '+' || c == '-'))?;
    (end > 0 && text[end..].starts_with(stop)).then(|| &text[end + 1..])
}

fn is_remote(src: &str) -> bool {
    starts_ci(src, "http://") || starts_ci(src, "https://") || starts_ci(src, "file://")
}

/// `imageSource(value)`.
pub fn image_source(value: S<'_>) -> S<'_> {
    let src = trim_cow(value);
    if starts_ci(&src, "data:image/") {
        if let Some(rest) = mime_part(&src[11..], ';') {
            if starts_ci(rest, "base64,") && is_b64_tail(&rest[7..]) {
                return src;
            }
        }
    }
    if is_remote(&src) {
        return src;
    }
    Cow::Borrowed("")
}

/// `attachmentSource(value)` (shared/kanban.ts).
fn attachment_source(value: S<'_>) -> S<'_> {
    let src = trim_cow(value);
    if starts_ci(&src, "data:") {
        if let Some(rest) = mime_part(&src[5..], '/').and_then(|rest| mime_part(rest, ';')) {
            if starts_ci(rest, "base64,") && is_b64_tail(&rest[7..]) {
                return src;
            }
        }
    }
    if is_remote(&src) {
        return src;
    }
    let scheme = {
        let b = src.as_bytes();
        !b.is_empty() && b[0].is_ascii_alphabetic() && {
            let end = b.iter().position(|c| !(c.is_ascii_alphanumeric() || matches!(c, b'+' | b'.' | b'-'))).unwrap_or(b.len());
            b.get(end) == Some(&b':')
        }
    };
    if !src.is_empty() && !scheme && !src.starts_with('/') && !src.split(['\\', '/']).any(|part| part == "..") {
        return src;
    }
    Cow::Borrowed("")
}

/* ------------------------------ embeds, bases ------------------------------ */

fn reference<'a>(v: Option<&J<'a>>) -> J<'a> {
    match v {
        Some(J::Str(s)) if !jtrim(s).is_empty() => J::Str(crate::encode::safe_id(trim_cow(cow(s)))),
        _ => J::Null,
    }
}

/// `normalizeEmbed(raw, id)`.
pub fn normalize_embed<'a>(raw: &J<'a>, id: S<'a>) -> J<'a> {
    J::obj([("kind", J::s("embed")), ("id", J::Str(id)), ("pageId", reference(raw.get("pageId"))), ("blockId", reference(raw.get("blockId")))])
}

fn trimmed<'a>(v: Option<&J<'a>>) -> S<'a> {
    trim_cow(s(v))
}

/// `normalizeBase(raw, id)`.
pub fn normalize_base<'a>(raw: &J<'a>, id: S<'a>) -> J<'a> {
    let source = raw.get("source").filter(|v| !matches!(v, J::Null));
    let filters: Vec<J<'a>> = list(raw.get("filters"))
        .iter()
        .map(|entry| {
            let entry = Some(entry);
            let value = match field(entry, "value") {
                Some(J::Num(v)) => num_string(*v).into(),
                Some(J::Bool(b)) => b.to_string().into(),
                other => s(other),
            };
            J::obj([("key", J::Str(trimmed(field(entry, "key")))), ("op", J::s(one_of(field(entry, "op"), BASE_OPS, "is"))), ("value", J::Str(value))])
        })
        .collect();
    let sort: Vec<J<'a>> = list(raw.get("sort"))
        .iter()
        .filter_map(|entry| {
            let entry = Some(entry);
            let key = trimmed(field(entry, "key"));
            (!key.is_empty()).then(|| J::obj([("key", J::Str(key)), ("dir", J::s(one_of(field(entry, "dir"), &["asc", "desc"], "asc")))]))
        })
        .collect();
    let mut columns: Vec<S<'a>> = Vec::new();
    for entry in list(raw.get("columns")) {
        let text = trimmed(Some(entry));
        if !text.is_empty() && !columns.contains(&text) {
            columns.push(text);
        }
    }
    let mut board_columns: Vec<S<'a>> = Vec::new();
    let mut lowered: Vec<String> = Vec::new();
    for entry in list(raw.get("boardColumns")) {
        let text = trimmed(Some(entry));
        let lower = text.to_lowercase();
        if !text.is_empty() && !lowered.contains(&lower) {
            board_columns.push(text);
            lowered.push(lower);
        }
    }
    let group_by = trimmed(raw.get("groupBy"));
    let page_id = crate::encode::safe_id(trimmed(field(source, "pageId")));
    J::obj([
        ("kind", J::s("base")),
        ("id", J::Str(id)),
        ("title", J::Str(s(raw.get("title")))),
        ("source", J::obj([("scope", J::s(one_of(field(source, "scope"), BASE_SCOPES, "note"))), ("pageId", if page_id.is_empty() { J::Null } else { J::Str(page_id) })])),
        ("filters", J::Arr(filters)),
        ("match", J::s(one_of(raw.get("match"), &["all", "any"], "all"))),
        ("sort", J::Arr(sort)),
        ("groupBy", if group_by.is_empty() { J::Null } else { J::Str(group_by) }),
        ("columns", J::Arr(columns.into_iter().map(J::Str).collect())),
        ("view", J::s(one_of(raw.get("view"), BASE_VIEWS, "table"))),
        ("search", J::Str(s(raw.get("search")))),
        ("boardColumns", J::Arr(board_columns.into_iter().map(J::Str).collect())),
    ])
}

/* ------------------------------ boards ------------------------------ */

fn subtasks<'a>(raw: Option<&J<'a>>, depth: usize) -> J<'a> {
    if depth > 64 {
        return J::Arr(Vec::new());
    }
    J::Arr(
        records(raw)
            .map(|entry| {
                J::obj([
                    ("id", J::Str(id_or(entry.get("id"), "st"))),
                    ("title", J::Str(s(entry.get("title")))),
                    ("done", J::Bool(is_true(entry.get("done")))),
                    ("children", subtasks(entry.get("children"), depth + 1)),
                ])
            })
            .collect(),
    )
}

/// `normalizeComments(raw)` (card comments, and a page's).
pub fn normalize_comments<'a>(raw: Option<&J<'a>>) -> Vec<J<'a>> {
    records(raw)
        .filter_map(|entry| {
            let text = s(entry.get("text"));
            let mut fields = vec![("id", J::Str(id_or(entry.get("id"), "cm"))), ("text", J::Str(text.clone())), ("at", J::Str(s(entry.get("at"))))];
            let author = trim_cow(s(entry.get("author")));
            if !author.is_empty() {
                fields.push(("author", J::Str(author)));
            }
            (!jtrim(&text).is_empty()).then(|| J::obj_vec(fields))
        })
        .collect()
}

fn attachments<'a>(raw: Option<&J<'a>>) -> J<'a> {
    J::Arr(
        records(raw)
            .filter_map(|entry| {
                let src = attachment_source(s(entry.get("src")));
                let made = J::obj([
                    ("id", J::Str(id_or(entry.get("id"), "at"))),
                    ("name", J::Str(str_nonempty(entry.get("name"), "attachment"))),
                    ("src", J::Str(src.clone())),
                    ("mime", J::Str(str_nonempty(entry.get("mime"), "application/octet-stream"))),
                ]);
                (!src.is_empty()).then_some(made)
            })
            .collect(),
    )
}

/// `normalizeBoard(raw, id)`.
pub fn normalize_board<'a>(raw: &J<'a>, id: S<'a>) -> J<'a> {
    let mut seen: HashSet<S<'a>> = HashSet::default();
    let mut columns: Vec<(S<'a>, S<'a>)> = Vec::new();
    for entry in records(raw.get("columns")) {
        let column_id = id_or(entry.get("id"), "kc");
        let title = trim_cow(s(entry.get("title")));
        let title = if title.is_empty() { Cow::Borrowed("Untitled") } else { title };
        if seen.insert(column_id.clone()) {
            columns.push((column_id, title));
        }
    }
    if columns.is_empty() {
        columns.extend(DEFAULT_COLUMNS.iter().map(|title| (Cow::Owned(new_id("kc")), Cow::Borrowed(*title))));
    }
    let known: HashSet<&str> = columns.iter().map(|(id, _)| id.as_ref()).collect();
    let cards: Vec<J<'a>> = records(raw.get("cards"))
        .map(|entry| {
            let deadline = trim_cow(s(entry.get("deadline")));
            let column = id_of(entry.get("column"));
            let labels: Vec<J<'a>> = list(entry.get("labels")).iter().map(|label| trim_cow(s(Some(label)))).filter(|l| !l.is_empty()).map(J::Str).collect();
            J::obj([
                ("id", J::Str(id_or(entry.get("id"), "kd"))),
                ("title", J::Str(s(entry.get("title")))),
                ("column", J::Str(if known.contains(column.as_ref()) { column } else { cow(&columns[0].0) })),
                ("deadline", if is_iso_day(&deadline) { J::Str(deadline) } else { J::Null }),
                ("description", J::Str(sanitize(entry.get("description")))),
                ("subtasks", subtasks(entry.get("subtasks"), 0)),
                ("comments", J::Arr(normalize_comments(entry.get("comments")))),
                ("attachments", attachments(entry.get("attachments"))),
                ("labels", J::Arr(labels)),
            ])
        })
        .collect();
    let columns = columns.into_iter().map(|(id, title)| J::obj([("id", J::Str(id)), ("title", J::Str(title))])).collect();
    J::obj([("kind", J::s("board")), ("id", J::Str(id)), ("title", J::Str(s(raw.get("title")))), ("columns", J::Arr(columns)), ("cards", J::Arr(cards))])
}

/* ------------------------------ canvases ------------------------------ */

fn record<'b, 'a>(v: Option<&'b J<'a>>) -> Option<&'b Vec<(S<'a>, J<'a>)>> {
    match v {
        Some(J::Obj(fields)) => Some(fields),
        _ => None,
    }
}

/// `normalizeCanvasScene(raw)`.
pub fn normalize_canvas_scene<'a>(raw: Option<&J<'a>>) -> J<'a> {
    let scene = raw.filter(|v| matches!(v, J::Obj(_)));
    let mut elements: Vec<J<'a>> = Vec::new();
    let mut seen: HashSet<&str> = HashSet::default();
    for entry in list(field(scene, "elements")) {
        if elements.len() >= CANVAS_ELEMENTS {
            break;
        }
        if !matches!(entry, J::Obj(_)) {
            continue;
        }
        let (Some(J::Str(id)), Some(J::Str(kind))) = (entry.get("id"), entry.get("type")) else { continue };
        if id.is_empty() || kind.is_empty() || is_true(entry.get("isDeleted")) || seen.contains(id.as_ref()) {
            continue;
        }
        seen.insert(id);
        elements.push(entry.clone());
    }

    let mut app_state: Vec<(S<'a>, J<'a>)> = Vec::new();
    for (key, value) in record(field(scene, "appState")).map(|f| f.as_slice()).unwrap_or(&[]) {
        if !CANVAS_APPSTATE_KEYS.contains(&key.as_ref()) {
            continue;
        }
        match value {
            J::Str(text) if len16(text) > 200 => continue,
            J::Null | J::Bool(_) | J::Num(_) | J::Str(_) => obj_set(&mut app_state, key.clone(), value.clone()),
            _ => {}
        }
    }
    match app_state.iter_mut().find(|(k, _)| k == "viewBackgroundColor") {
        Some((_, J::Str(_))) => {}
        Some((_, slot)) => *slot = J::s("#ffffff"),
        None => app_state.push((Cow::Borrowed("viewBackgroundColor"), J::s("#ffffff"))),
    }

    let wanted: HashSet<&str> = elements.iter().filter_map(|e| e.get("fileId").and_then(J::as_str)).collect();
    let mut files: Vec<(S<'a>, J<'a>)> = Vec::new();
    let mut count = 0;
    for (key, value) in record(field(scene, "files")).map(|f| f.as_slice()).unwrap_or(&[]) {
        if count >= CANVAS_FILES {
            break;
        }
        if !wanted.contains(key.as_ref()) || !matches!(value, J::Obj(_)) {
            continue;
        }
        let data_url_cow = s(value.get("dataURL"));
        let data_url: &str = &data_url_cow;
        if !js_re!(r"^data:[\w.+-]+\/[\w.+-]+[;,]").is_match(data_url) || len16(data_url) > CANVAS_FILE_CHARS {
            continue;
        }
        let mime_type = match value.get("mimeType") {
            Some(J::Str(m)) if !m.is_empty() => cow(m),
            _ => Cow::Owned(data_url[5..data_url.find([';', ',']).unwrap_or(5)].to_owned()),
        };
        let created = match value.get("created") {
            Some(J::Num(c)) => *c,
            _ => 0.0,
        };
        obj_set(&mut files, key.clone(), J::obj([("id", J::Str(key.clone())), ("mimeType", J::Str(mime_type)), ("dataURL", J::Str(data_url_cow.clone())), ("created", n(created))]));
        count += 1;
    }
    J::obj([("elements", J::Arr(elements)), ("appState", J::Obj(app_state)), ("files", J::Obj(files))])
}

/// `sanitizeCanvasSvg(raw)`.
pub fn sanitize_canvas_svg(raw: Option<&J<'_>>) -> String {
    let Some(J::Str(raw)) = raw else { return String::new() };
    let svg = jtrim(raw);
    if svg.is_empty() || len16(svg) > CANVAS_SVG_CHARS {
        return String::new();
    }
    let svg = js_re!(r"^<\?xml[^>]*>\s*", i).replace(svg, "");
    let svg = js_re!(r"^<!DOCTYPE[^>]*>\s*", i).replace(&svg, "").into_owned();
    if !js_re!(r"^<svg[\s>]", i).is_match(&svg) || !js_re!(r"<\/svg>\s*$", i).is_match(&svg) {
        return String::new();
    }
    let svg = js_re!(r"<script\b[\s\S]*?<\/script\s*>", i).replace_all(&svg, "");
    let svg = js_re!(r"<script\b[^>]*\/>", i).replace_all(&svg, "");
    let svg = js_re!(r"<foreignObject\b[\s\S]*?<\/foreignObject\s*>", i).replace_all(&svg, "");
    let svg = js_re!(r#"\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)"#, i).replace_all(&svg, "");
    js_re!(r#"(href\s*=\s*["']?)\s*javascript:"#, i).replace_all(&svg, "${1}#").into_owned()
}

/* ------------------------------ review threads ------------------------------ */

fn thread_num(v: Option<&J<'_>>) -> f64 {
    match v {
        Some(J::Num(n)) => 0f64.max(round(*n)),
        _ => 0.0,
    }
}

fn is_thread_id(id: &str) -> bool {
    (1..=48).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// `normalizeThreads(raw)` (shared/comments.ts).
pub fn normalize_threads<'a>(raw: Option<&J<'a>>) -> Vec<J<'a>> {
    let mut out = Vec::new();
    let mut ids: HashSet<S<'a>> = HashSet::default();
    for thread in list(raw) {
        if !thread.truthy() || !thread.is_object() {
            continue;
        }
        let id = s(thread.get("id"));
        if !is_thread_id(&id) || ids.contains(&id) {
            continue;
        }
        let anchor = thread.get("anchor").filter(|v| !matches!(v, J::Null));
        let comments: Vec<J<'a>> = records(thread.get("comments"))
            .map(|comment| {
                let id = match comment.get("id") {
                    id @ Some(J::Str(text)) if !text.is_empty() => id_of(id),
                    _ => {
                        let fresh = new_id("");
                        Cow::Owned(format!("c{}", &fresh[fresh.len().saturating_sub(8)..]))
                    }
                };
                let mut fields = vec![
                    ("id", J::Str(id)),
                    ("author", J::Str(str_nonempty(comment.get("author"), "Someone"))),
                    ("at", J::Str(s(comment.get("at")))),
                    ("text", J::Str(s(comment.get("text")))),
                ];
                let edited = s(comment.get("edited"));
                if !edited.is_empty() {
                    fields.push(("edited", J::Str(edited)));
                }
                J::obj_vec(fields)
            })
            .collect();
        if comments.is_empty() {
            continue;
        }
        ids.insert(id.clone());
        let mut fields = vec![
            ("id", J::Str(id)),
            (
                "anchor",
                J::obj([
                    ("blockId", J::Str(id_of(field(anchor, "blockId")))),
                    ("field", n(thread_num(field(anchor, "field")))),
                    ("start", n(thread_num(field(anchor, "start")))),
                    ("end", n(thread_num(field(anchor, "end")))),
                    ("quote", J::Str(s(field(anchor, "quote")))),
                ]),
            ),
            ("comments", J::Arr(comments)),
        ];
        if let Some(resolved) = thread.get("resolved").filter(|r| r.truthy() && r.is_object()) {
            fields.push(("resolved", J::obj([("by", J::Str(s(resolved.get("by")))), ("at", J::Str(s(resolved.get("at"))))])));
        }
        if is_true(thread.get("orphaned")) {
            fields.push(("orphaned", J::Bool(true)));
        }
        out.push(J::obj_vec(fields));
    }
    out
}

/* ------------------------------ properties ------------------------------ */

fn infer_type(value: Option<&J<'_>>) -> &'static str {
    match value {
        Some(J::Bool(_)) => "checkbox",
        Some(J::Num(_)) => "number",
        Some(J::Arr(_)) => "list",
        Some(J::Str(s)) if is_iso_day(jtrim(s)) => "date",
        _ => "text",
    }
}

/// `String(value ?? "")`.
fn string_or_blank<'a>(value: Option<&J<'a>>) -> S<'a> {
    match value {
        None | Some(J::Null) => Cow::Borrowed(""),
        other => js_string(other),
    }
}

/// `coerce(value, type)`; declined for a date that only `new Date` knows how to read.
fn coerce<'a>(value: Option<&J<'a>>, kind: &str) -> R<J<'a>> {
    Ok(match kind {
        "number" => match value {
            Some(J::Num(v)) => n(*v),
            _ => {
                let first = match value {
                    Some(J::Arr(items)) => string_or_blank(items.first()),
                    other => string_or_blank(other),
                };
                let parsed = crate::js::to_number(jtrim(&first));
                if !jtrim(&string_or_blank(value)).is_empty() && parsed.is_finite() {
                    n(parsed)
                } else {
                    J::Null
                }
            }
        },
        "checkbox" => match value {
            Some(J::Bool(b)) => J::Bool(*b),
            _ => {
                let text = string_or_blank(value);
                let text = jtrim(&text);
                J::Bool(["true", "yes", "1", "on", "x", "done"].iter().any(|w| text.eq_ignore_ascii_case(w)))
            }
        },
        "list" => match value {
            Some(J::Arr(items)) => J::Arr(items.iter().map(|item| trim_cow(js_string(Some(item)))).filter(|t| !t.is_empty()).map(J::Str).collect()),
            _ => J::Arr(string_or_blank(value).split(',').map(|item| jtrim(item).to_owned()).filter(|t| !t.is_empty()).map(J::s).collect()),
        },
        "date" => {
            let text = trim_cow(string_or_blank(value));
            if is_iso_day(&text) {
                J::Str(text)
            } else if !text.bytes().any(|b| b.is_ascii_digit()) {
                // No date without a number in it (a template's "{{date}}"): it stays as it was written.
                J::Str(text)
            } else {
                // Only `new Date` knows what else it reads.
                return Err(Bail);
            }
        }
        _ => match value {
            Some(J::Arr(items)) => J::s(join(items, ", ")),
            other => J::Str(string_or_blank(other)),
        },
    })
}

/// `normalizeProperties(raw)`.
pub fn normalize_properties<'a>(raw: Option<&J<'a>>) -> R<Vec<J<'a>>> {
    let mut seen: HashSet<String> = HashSet::default();
    let mut out = Vec::new();
    for entry in list(raw) {
        let entry = Some(entry);
        let key = match field(entry, "key") {
            Some(J::Str(k)) => trim_cow(cow(k)),
            _ => Cow::Borrowed(""),
        };
        if key.is_empty() || !seen.insert(key.to_lowercase()) {
            continue;
        }
        let value = field(entry, "value");
        let kind = match field(entry, "type") {
            Some(J::Str(t)) if PROPERTY_TYPES.contains(&t.as_ref()) => PROPERTY_TYPES.iter().find(|p| **p == t.as_ref()).copied().unwrap_or("text"),
            _ => infer_type(value),
        };
        out.push(J::obj([("key", J::Str(key)), ("type", J::s(kind)), ("value", coerce(value, kind)?)]));
    }
    Ok(out)
}
