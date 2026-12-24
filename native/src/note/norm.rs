//! `normalizeDoc` (src/shared/serialize.ts): the document as the editor
//! may trust it, block by block, with every key in the order the script
//! writes it. Project plans are declined (their scheduler is TypeScript's:
//! the note is read in script), as is anything else the port is not sure
//! to reproduce (see `json.rs` and `js.rs`).

use super::diagram::{normalize_diagram, normalize_sequence};
use super::js::*;
use super::json::{obj_set, J, S};
use super::old::repaired;
use std::borrow::Cow;
use super::parts::*;
use super::Bail;
use rayon::prelude::*;
use rustc_hash::FxHashSet as HashSet;

const DOC_VERSION: f64 = 4.0;
const LIST_STYLES: &[&str] = &["bullet", "ordered", "todo", "plain"];
const TABLE_STYLES: &[&str] = &["grid", "records", "flat", "rows"];
const PAGE_ROLES: &[&str] = &["content", "front", "cover"];
const PAGE_SIZES: &[&str] = &["A4", "A5", "Letter", "Legal"];
const GRAPH_MODES: &[&str] = &["links", "tags", "tagtree", "dirtree"];
const ALIGNS: &[&str] = &["left", "center", "right"];
const ORIENTATIONS: &[&str] = &["portrait", "landscape"];
/// Kinds Noter no longer has.
const RETIRED_KINDS: &[&str] = &["analytics"];
const DIAGRAM_LANGUAGES: &[&str] = &["mermaid", "plantuml", "puml", "uml", "structurizr", "c4"];
const MAX_PAGE_LEVEL: f64 = 6.0;
/// From how many pages a note's pages are normalised in parallel.
const PARALLEL_PAGES: usize = 256;
const FONT_FAMILY: &str = "'Open Sans', 'Segoe UI', system-ui, -apple-system, Roboto, Arial, sans-serif";

#[cfg(test)]
pub fn constants() -> Vec<(&'static str, &'static [&'static str])> {
    vec![
        ("LIST_STYLES", LIST_STYLES),
        ("TABLE_STYLES", TABLE_STYLES),
        ("PAGE_ROLES", PAGE_ROLES),
        ("PAGE_SIZES", PAGE_SIZES),
        ("GRAPH_MODES", GRAPH_MODES),
        ("DIAGRAM_LANGUAGES", DIAGRAM_LANGUAGES),
    ]
}

fn str_j<'a>(v: Option<&J<'a>>) -> J<'a> {
    J::Str(s(v))
}

fn html<'a>(v: Option<&J<'a>>) -> J<'a> {
    J::Str(sanitize(v))
}

fn paragraph<'a>() -> J<'a> {
    J::obj([("kind", J::s("paragraph")), ("id", J::s(new_id("p"))), ("html", J::s(""))])
}

fn list_item<'a>(raw: Option<&J<'a>>) -> J<'a> {
    J::obj([
        ("id", J::Str(id_or(field(raw, "id"), "li"))),
        ("html", html(field(raw, "html"))),
        ("indent", n(clamp(round(num(field(raw, "indent"), 0.0)), 0.0, 3.0))),
        ("done", J::Bool(boolean(field(raw, "done"), false))),
    ])
}

fn table_row<'a>(raw: Option<&J<'a>>, columns: usize) -> J<'a> {
    let mut cells: Vec<J<'a>> = list(field(raw, "cells"))
        .iter()
        .take(columns)
        .map(|cell| {
            let cell = Some(cell);
            J::obj([("id", J::Str(id_or(field(cell, "id"), "td"))), ("html", html(field(cell, "html")))])
        })
        .collect();
    while cells.len() < columns {
        cells.push(J::obj([("id", J::s(new_id("td"))), ("html", J::s(""))]));
    }
    J::obj([("id", J::Str(id_or(field(raw, "id"), "tr"))), ("cells", J::Arr(cells))])
}

fn is_diagram_code(language: &str) -> bool {
    let lower = jtrim(language).to_lowercase();
    DIAGRAM_LANGUAGES.contains(&lower.as_str())
}

/// `normalizeBlock(raw)`: `None` for a block that is dropped.
fn normalize_block<'a>(raw: &J<'a>) -> R<Option<J<'a>>> {
    if !raw.truthy() || !raw.is_object() {
        return Ok(None);
    }
    let get = |key: &str| raw.get(key);
    let id = J::Str(id_or(get("id"), "b"));
    let kind = match get("kind").and_then(J::as_str) {
        Some(kind) => kind,
        None => return Ok(None),
    };
    let block = match kind {
        "heading" => {
            let level = num(get("level"), 2.0);
            let level = if level == 1.0 || level == 2.0 || level == 3.0 { level } else { 2.0 };
            J::obj([("kind", J::s("heading")), ("id", id), ("level", n(level)), ("html", html(get("html")))])
        }
        "paragraph" => J::obj([("kind", J::s("paragraph")), ("id", id), ("html", html(get("html")))]),
        "list" => {
            let mut items: Vec<J<'a>> = list(get("items")).iter().map(|item| list_item(Some(item).filter(|v| !matches!(v, J::Null)))).collect();
            if items.is_empty() {
                items.push(list_item(None));
            }
            J::obj([("kind", J::s("list")), ("id", id), ("style", J::s(one_of(get("style"), LIST_STYLES, "bullet"))), ("items", J::Arr(items))])
        }
        "table" => {
            let rows_in = list(get("rows"));
            if rows_in.len() > 60_000 {
                // `Math.max(...rows)` throws past the engine's argument limit.
                return Err(Bail);
            }
            let columns = rows_in.iter().map(|row| row.get("cells").and_then(J::as_arr).map_or(1, <[J]>::len)).max().unwrap_or(1).max(1);
            let mut rows: Vec<J<'a>> = rows_in.iter().map(|row| table_row(Some(row), columns)).collect();
            if rows.is_empty() {
                rows.push(table_row(None, columns));
            }
            J::obj([
                ("kind", J::s("table")),
                ("id", id),
                ("header", J::Bool(boolean(get("header"), true))),
                ("style", J::s(one_of(get("style"), TABLE_STYLES, "grid"))),
                ("rows", J::Arr(rows)),
            ])
        }
        "quote" => J::obj([("kind", J::s("quote")), ("id", id), ("html", html(get("html"))), ("cite", str_j(get("cite")))]),
        "code" => {
            let language = s(get("language"));
            let diagram = is_diagram_code(&language);
            let svg = if diagram { sanitize_canvas_svg(get("svg")) } else { String::new() };
            let mut fields = vec![("kind", J::s("code")), ("id", id), ("text", str_j(get("text"))), ("language", J::Str(language))];
            if !svg.is_empty() {
                fields.push(("svg", J::s(svg)));
            }
            if diagram && is_true(get("hideSource")) {
                fields.push(("hideSource", J::Bool(true)));
            }
            J::obj_vec(fields)
        }
        "divider" => J::obj([("kind", J::s("divider")), ("id", id)]),
        "diagram" => J::obj([("kind", J::s("diagram")), ("id", id), ("caption", str_j(get("caption"))), ("diagram", normalize_diagram(get("diagram"))?)]),
        "image" => J::obj([
            ("kind", J::s("image")),
            ("id", id),
            ("src", J::Str(image_source(s(get("src"))))),
            ("alt", str_j(get("alt"))),
            ("caption", str_j(get("caption"))),
            ("width", n(clamp(round(num(get("width"), 100.0)), 10.0, 100.0))),
            ("align", J::s(one_of(get("align"), ALIGNS, "center"))),
            ("radius", n(clamp(round(num(get("radius"), 6.0)), 0.0, 48.0))),
            ("border", J::Bool(boolean(get("border"), false))),
        ]),
        "sequence" => J::obj([("kind", J::s("sequence")), ("id", id), ("caption", str_j(get("caption"))), ("sequence", normalize_sequence(get("sequence"))?)]),
        "cover" => {
            let fields: Vec<J<'a>> = list(get("fields"))
                .iter()
                .map(|entry| {
                    let entry = Some(entry);
                    J::obj([("id", J::Str(id_or(field(entry, "id"), "cf"))), ("label", str_j(field(entry, "label"))), ("value", str_j(field(entry, "value")))])
                })
                .collect();
            J::obj([
                ("kind", J::s("cover")),
                ("id", id),
                ("title", html(get("title"))),
                ("subtitle", str_j(get("subtitle"))),
                ("stripe", J::Str(css_or(get("stripe"), "#222222"))),
                ("fields", J::Arr(fields)),
            ])
        }
        "contents" => {
            let entries: Vec<J<'a>> = list(get("entries"))
                .iter()
                .map(|entry| {
                    let row = Some(entry);
                    J::obj([
                        ("id", J::Str(id_or(field(row, "id"), "ce"))),
                        ("number", str_j(field(row, "number"))),
                        ("text", str_j(field(row, "text"))),
                        ("level", n(clamp(round(num(field(row, "level"), 0.0)), 0.0, 3.0))),
                        ("page", str_j(field(row, "page"))),
                        ("target", J::Str(id_of(field(row, "target")))),
                    ])
                })
                .collect();
            J::obj([
                ("kind", J::s("contents")),
                ("id", id),
                ("title", J::Str(str_or(get("title"), "Contents"))),
                ("auto", J::Bool(boolean(get("auto"), true))),
                ("depth", n(clamp(round(num(get("depth"), 2.0)), 1.0, 4.0))),
                ("entries", J::Arr(entries)),
            ])
        }
        "timeline" => {
            let columns: Vec<S<'a>> = list(get("columns")).iter().map(|c| s(Some(c))).collect();
            let width = if columns.is_empty() { 12.0 } else { columns.len() as f64 };
            let marker = match get("marker") {
                None | Some(J::Null) => None,
                other => Some(round(num(other, 0.0))),
            };
            let marker = marker.filter(|m| *m >= 0.0 && *m < width);
            let columns = if columns.is_empty() { (1..=12).map(|i| Cow::Owned(i.to_string())).collect() } else { columns };
            let rows: Vec<J<'a>> = list(get("rows"))
                .iter()
                .map(|row| {
                    let entry = Some(row);
                    let bars: Vec<J<'a>> = list(field(entry, "bars"))
                        .iter()
                        .map(|bar| {
                            let item = Some(bar);
                            let from = clamp(round(num(field(item, "from"), 0.0)), 0.0, width - 1.0);
                            let to = from.max((width - 1.0).min(round(num(field(item, "to"), from))));
                            J::obj([
                                ("id", J::Str(id_or(field(item, "id"), "bar"))),
                                ("label", str_j(field(item, "label"))),
                                ("from", n(from)),
                                ("to", n(to)),
                                ("color", J::Str(css_nonempty(field(item, "color"), "#54c6f9"))),
                            ])
                        })
                        .collect();
                    J::obj([("id", J::Str(id_or(field(entry, "id"), "gr"))), ("label", str_j(field(entry, "label"))), ("bars", J::Arr(bars))])
                })
                .collect();
            J::obj([
                ("kind", J::s("timeline")),
                ("id", id),
                ("columns", J::Arr(columns.into_iter().map(J::Str).collect())),
                ("marker", marker.map_or(J::Null, n)),
                ("labelWidth", n(40f64.max(round(num(get("labelWidth"), 150.0))))),
                ("rows", J::Arr(rows)),
            ])
        }
        // The plan is rescheduled on reading (shared/project.ts): TypeScript's.
        "project" => return Err(Bail),
        "embed" => normalize_embed(raw, take(id)),
        "base" => normalize_base(raw, take(id)),
        "board" => normalize_board(raw, take(id)),
        "canvas" => J::obj([
            ("kind", J::s("canvas")),
            ("id", id),
            ("caption", str_j(get("caption"))),
            ("scene", normalize_canvas_scene(get("scene"))),
            ("svg", J::s(sanitize_canvas_svg(get("svg")))),
        ]),
        "graph" => {
            let page_ids = match get("pageIds") {
                Some(J::Arr(items)) => {
                    let mut seen: HashSet<S<'a>> = HashSet::default();
                    J::Arr(items.iter().map(|item| id_of(Some(item))).filter(|id| !id.is_empty() && seen.insert(id.clone())).map(J::Str).collect())
                }
                _ => J::Null,
            };
            J::obj([("kind", J::s("graph")), ("id", id), ("pageIds", page_ids), ("mode", J::s(one_of(get("mode"), GRAPH_MODES, "links"))), ("caption", str_j(get("caption")))])
        }
        // A plugin's block is kept whole, plugin or no plugin: its data is the plugin's business.
        "plugin" => J::obj([("kind", J::s("plugin")), ("id", id), ("type", str_j(get("type"))), ("data", get("data").cloned().unwrap_or(J::Null)), ("text", str_j(get("text")))]),
        kind if kind.is_empty() || RETIRED_KINDS.contains(&kind) => return Ok(None),
        // `keptAsRead`: a kind this version does not know stays as it was read.
        _ => match raw.clone() {
            J::Obj(mut fields) => {
                obj_set(&mut fields, Cow::Borrowed("id"), id);
                J::Obj(fields)
            }
            other => other,
        },
    };
    Ok(Some(block))
}

fn take(id: J<'_>) -> S<'_> {
    match id {
        J::Str(s) => s,
        _ => Cow::Borrowed(""),
    }
}

/// `newPage(title, blocks)`.
fn new_page<'a>(title: S<'a>, blocks: Vec<J<'a>>) -> J<'a> {
    J::obj([
        ("id", J::s(new_id("pg"))),
        ("title", J::Str(title)),
        ("showTitle", J::Bool(true)),
        ("role", J::s("content")),
        ("orientation", J::s("portrait")),
        ("level", n(0.0)),
        ("folderKind", J::s("")),
        ("properties", J::Arr(Vec::new())),
        ("blocks", J::Arr(blocks)),
    ])
}

/// `normalizePage(raw, fallbackTitle)`, its level as read (`normalizeLevels` sets it after).
fn normalize_page<'a>(raw: &J<'a>, fallback_title: String) -> R<(J<'a>, f64)> {
    let page = Some(raw).filter(|v| !matches!(v, J::Null));
    let mut blocks = Vec::new();
    for block in list(field(page, "blocks")) {
        if let Some(block) = normalize_block(block)? {
            blocks.push(block);
        }
    }
    if blocks.is_empty() {
        blocks.push(paragraph());
    }
    let role = one_of(field(page, "role"), PAGE_ROLES, "content");
    let comments = normalize_comments(field(page, "comments"));
    let threads = normalize_threads(field(page, "threads"));
    let level = 0f64.max(round(num(field(page, "level"), 0.0)));
    let mut fields = Vec::new();
    if !comments.is_empty() {
        fields.push(("comments", J::Arr(comments)));
    }
    if !threads.is_empty() {
        fields.push(("threads", J::Arr(threads)));
    }
    fields.extend([
        ("id", J::Str(id_or(field(page, "id"), "pg"))),
        ("title", J::Str(match field(page, "title") { Some(J::Str(t)) if !t.is_empty() => cow(t), _ => Cow::Owned(fallback_title) })),
        ("showTitle", J::Bool(boolean(field(page, "showTitle"), role == "content"))),
        ("role", J::s(role)),
        ("orientation", J::s(one_of(field(page, "orientation"), ORIENTATIONS, "portrait"))),
        ("level", n(level)),
        ("folderKind", J::Str(slice16(trim_cow(s(field(page, "folderKind"))), 40)?)),
        ("properties", J::Arr(normalize_properties(field(page, "properties"))?)),
        ("blocks", J::Arr(blocks)),
    ]);
    Ok((J::obj_vec(fields), level))
}

fn set_field<'a>(object: &mut J<'a>, key: &str, value: J<'a>) {
    if let J::Obj(fields) = object {
        if let Some(slot) = fields.iter_mut().find(|(k, _)| k == key) {
            slot.1 = value;
        }
    }
}

/// `pruneGraphs(pages)`: graph blocks keep only the page ids of the note.
fn prune_graphs(pages: &mut [J<'_>]) {
    let known: HashSet<String> = pages.iter().filter_map(|page| page.get("id").and_then(J::as_str)).map(str::to_owned).collect();
    for page in pages.iter_mut() {
        let J::Obj(fields) = page else { continue };
        let Some((_, J::Arr(blocks))) = fields.iter_mut().find(|(k, _)| k == "blocks") else { continue };
        for block in blocks.iter_mut() {
            if block.get("kind").and_then(J::as_str) != Some("graph") {
                continue;
            }
            let J::Obj(block_fields) = block else { continue };
            if let Some((_, J::Arr(ids))) = block_fields.iter_mut().find(|(k, _)| k == "pageIds") {
                ids.retain(|id| id.as_str().is_some_and(|id| known.contains(id)));
            }
        }
    }
}

fn normalize_print<'a>(raw: Option<&J<'a>>) -> J<'a> {
    let setup = raw.filter(|v| !matches!(v, J::Null));
    let margin = field(setup, "margin").filter(|v| !matches!(v, J::Null));
    J::obj([
        ("size", J::s(one_of(field(setup, "size"), PAGE_SIZES, "A4"))),
        (
            "margin",
            J::obj([
                ("top", n(num(field(margin, "top"), 22.0))),
                ("right", n(num(field(margin, "right"), 20.0))),
                ("bottom", n(num(field(margin, "bottom"), 28.0))),
                ("left", n(num(field(margin, "left"), 20.0))),
            ]),
        ),
        ("headerLeft", str_j(field(setup, "headerLeft"))),
        ("headerRight", str_j(field(setup, "headerRight"))),
        ("pageNumbers", J::Bool(boolean(field(setup, "pageNumbers"), true))),
        ("fontFamily", J::Str(css_nonempty(field(setup, "fontFamily"), FONT_FAMILY))),
        ("fontSize", n(clamp(num(field(setup, "fontSize"), 11.0), 6.0, 24.0))),
        ("accent", J::Str(css_nonempty(field(setup, "accent"), "#2563eb"))),
        ("ink", J::Str(css_nonempty(field(setup, "ink"), "#111111"))),
    ])
}

fn default_print<'a>() -> J<'a> {
    normalize_print(None)
}

/// `normalizeDoc(raw)`: `None` where the script gives null.
pub fn normalize_doc<'a>(raw: &J<'a>) -> R<Option<J<'a>>> {
    if !raw.truthy() || !raw.is_object() {
        return Ok(None);
    }
    let put_right = repaired(raw);
    let input = Some(put_right.as_ref().unwrap_or(raw));
    let title = str_nonempty(field(input, "title"), "Untitled note");
    let doc = |title: S<'a>, print: J<'a>, pages: Vec<J<'a>>| J::obj([("version", n(DOC_VERSION)), ("title", J::Str(title)), ("print", print), ("pages", J::Arr(pages))]);

    let Some(J::Arr(pages_in)) = field(input, "pages") else {
        // Version 1: one canvas, no pages. The drawing becomes a diagram block.
        if !matches!(field(input, "elements"), Some(J::Arr(_))) {
            return Ok(None);
        }
        let diagram = normalize_diagram(input)?;
        let block = J::obj([("kind", J::s("diagram")), ("id", J::s(new_id("dg"))), ("caption", J::s("")), ("diagram", diagram)]);
        let page = new_page(title.clone(), vec![block]);
        return Ok(Some(doc(title, default_print(), vec![page])));
    };

    // A big note's pages are read on every core.
    let read: Vec<(J<'a>, f64)> = if pages_in.len() >= PARALLEL_PAGES {
        pages_in.par_iter().enumerate().map(|(index, page)| normalize_page(page, format!("Page {}", index + 1))).collect::<R<_>>()?
    } else {
        pages_in.iter().enumerate().map(|(index, page)| normalize_page(page, format!("Page {}", index + 1))).collect::<R<_>>()?
    };
    let mut pages = Vec::with_capacity(read.len());
    let mut previous = -1.0f64;
    for (mut page, level) in read {
        // `normalizeLevels`: clamped so the list is a well-formed outline.
        let wanted = 0f64.max(MAX_PAGE_LEVEL.min(round(level)));
        let fixed = wanted.min(previous + 1.0);
        previous = fixed;
        if fixed != level {
            set_field(&mut page, "level", n(fixed));
        }
        pages.push(page);
    }
    let print = normalize_print(field(input, "print"));
    if pages.is_empty() {
        pages.push(new_page(Cow::Borrowed("Page 1"), vec![paragraph()]));
    } else {
        prune_graphs(&mut pages);
    }
    Ok(Some(doc(title, print, pages)))
}
