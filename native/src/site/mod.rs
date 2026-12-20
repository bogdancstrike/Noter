//! "Publish as a static site" and the knowledge base: a port of
//! `buildSite` (src/shared/sitebuilder.ts), output byte for byte the same
//! (src/bun/sitebuild.test.ts holds the two to each other), with the
//! pages rendered, their links rewritten and their pictures taken out in
//! parallel.
//!
//! The one part left to TypeScript is the graph page's drawing (a force
//! layout, `siteGraphSvg`): graph.html comes back with a marker where the
//! picture goes, plus what to draw it from (`tops`, `edges`).

use crate::render::blocks::page_markup;
use crate::render::js::{decode_uri, decode_uri_component, escape_html, hash_text, js_trim, push_escaped, push_json_inner, push_json_lone, push_json_string, utf16_prefix};
use crate::render::model::{Block, Doc, Page};
use crate::render::sanitize::plain_text;
use rayon::prelude::*;
use regex::Regex;
use rustc_hash::{FxHashMap as HashMap, FxHashSet as HashSet};
use serde::Deserialize;
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;

#[cfg(test)]
mod tests;

/// Past this many pages the navigation goes to assets/nav.js (`NAV_INLINE_MAX`).
pub const NAV_INLINE_MAX: usize = 500;
/// The graph page draws at most this many pages (`GRAPH_MAX_NODES`).
pub const GRAPH_MAX_NODES: usize = 500;
/// Where graph.html's picture goes; bun/sitebuild.ts puts the SVG there.
pub const GRAPH_MARK: &str = "<!--noter:graph-->";

#[derive(Deserialize, Default)]
#[serde(default)]
pub struct Note {
    pub title: String,
    pub doc: Doc,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Options {
    pub title: String,
    pub theme: Option<String>,
    pub accent: Option<String>,
    pub heading_font: Option<String>,
    pub body_font: Option<String>,
    pub description: Option<String>,
    /// `options.builtAt.toISOString()`, when the options carry a date (the footer shows it).
    pub built_at: Option<String>,
    pub knowledge_base: bool,
}

/// What the stylesheet and the script are made of, from the TypeScript
/// modules that own them (so there is one copy of each).
#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Assets {
    pub site_js: String,
    pub code_css: String,
    pub rich_css: String,
    pub canvas_css: String,
    pub fonts: HashMap<String, String>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Meta {
    pub options: Options,
    /// The manifest's `builtAt`: `(options.builtAt ?? new Date()).toISOString()`.
    pub built_at: String,
    pub assets: Assets,
}

pub struct SiteFile {
    pub path: String,
    pub content: String,
    pub base64: bool,
}

pub struct Built {
    pub files: Vec<SiteFile>,
    /// Each page's top section (graph colours), in reading order.
    pub tops: Vec<u32>,
    /// The links between pages, `[from, to]` pairs flattened.
    pub edges: Vec<u32>,
    /// The page count.
    pub pages: usize,
}

/* ------------------------------------------------------------------ *
 * The tree
 * ------------------------------------------------------------------ */

struct Heading {
    id: String,
    text: String,
    level: f64,
}

struct Node {
    title: String,
    url: String,
    /// The note and the page index in it; None for a note's own section.
    page: Option<(usize, usize)>,
    note: usize,
    parent: Option<usize>,
    children: Vec<usize>,
    headings: Vec<Heading>,
}

/// `slugify(title)`.
pub fn slugify(title: &str) -> String {
    let mut slug = String::new();
    let mut dash = false;
    for c in title.nfkd() {
        if ('\u{300}'..='\u{36f}').contains(&c) {
            continue;
        }
        for lower in c.to_lowercase() {
            if lower.is_ascii_lowercase() || lower.is_ascii_digit() {
                if dash && !slug.is_empty() {
                    slug.push('-');
                }
                dash = false;
                slug.push(lower);
            } else {
                dash = true;
            }
        }
    }
    // A leading run was dropped (^-+), a trailing one never written ($-+).
    let cut: String = if slug.len() > 60 { slug[..60].to_string() } else { slug };
    let cut = cut.trim_end_matches('-').to_string();
    if cut.is_empty() {
        "page".into()
    } else {
        cut
    }
}

fn unique_slug(base: &str, taken: &mut HashSet<String>) -> String {
    let mut slug = base.to_string();
    let mut n = 2;
    while taken.contains(&slug) {
        slug = format!("{}-{}", base, n);
        n += 1;
    }
    taken.insert(slug.clone());
    slug
}

fn dir_of(url: &str) -> &str {
    match url.rfind('/') {
        Some(at) => &url[..at + 1],
        None => "",
    }
}

/// `relativeUrl(from, to)`.
pub fn relative_url(from: &str, to: &str) -> String {
    let depth = from.matches('/').count();
    let mut out = String::with_capacity(depth * 3 + to.len());
    for _ in 0..depth {
        out.push_str("../");
    }
    out.push_str(to);
    out
}

fn headings_of(page: &Page) -> Vec<Heading> {
    let mut out = Vec::new();
    for block in &page.blocks {
        if let Block::Heading { id, level, html } = block {
            let text = js_trim(&plain_text(html)).to_string();
            if !text.is_empty() {
                out.push(Heading { id: id.clone(), text, level: *level });
            }
        }
    }
    out
}

fn page_title(page: &Page) -> String {
    if page.title.is_empty() {
        "Untitled page".into()
    } else {
        page.title.clone()
    }
}

/// The slug of every page's title, worked out in parallel (`slugify` is the slow part of the tree).
fn page_slugs(notes: &[Note], usable: &[usize]) -> HashMap<usize, Vec<String>> {
    usable.par_iter().map(|&note| (note, notes[note].doc.pages.iter().map(|page| slugify(&page_title(page))).collect())).collect()
}

fn place_pages(nodes: &mut Vec<Node>, top: &mut Vec<usize>, notes: &[Note], slugs: &[String], note: usize, parent: Option<usize>, reserved: &mut HashSet<String>) {
    let pages = &notes[note].doc.pages;
    let mut stack: Vec<usize> = Vec::new();
    let mut taken: HashMap<usize, HashSet<String>> = HashMap::default();
    let mut base = if pages.is_empty() { 0.0 } else { f64::INFINITY };
    for page in pages {
        base = base.min(page.level());
    }
    for (index, page) in pages.iter().enumerate() {
        if page.role == "cover" {
            continue;
        }
        let level = (page.level() - base).max(0.0);
        let keep = stack.len().min(level as usize);
        stack.truncate(keep);
        let owner = stack.last().copied().or(parent);
        let title = page_title(page);
        let slug = match owner {
            Some(owner) => unique_slug(&slugs[index], taken.entry(owner).or_default()),
            None => unique_slug(&slugs[index], reserved),
        };
        let url = match owner {
            Some(owner) => format!("{}{}/index.html", dir_of(&nodes[owner].url), slug),
            None => format!("{}/index.html", slug),
        };
        let at = nodes.len();
        nodes.push(Node { title, url, page: Some((note, index)), note, parent: owner, children: Vec::new(), headings: Vec::new() });
        match owner {
            Some(owner) => nodes[owner].children.push(at),
            None => top.push(at),
        }
        stack.push(at);
    }
}

fn build_tree(notes: &[Note], usable: &[usize]) -> (Vec<Node>, Vec<usize>) {
    let mut nodes = Vec::new();
    let mut top = Vec::new();
    let mut reserved: HashSet<String> = ["assets", "index", "search", "site"].iter().map(|s| s.to_string()).collect();
    let slugs = page_slugs(notes, usable);
    if usable.len() == 1 {
        place_pages(&mut nodes, &mut top, notes, &slugs[&usable[0]], usable[0], None, &mut reserved);
        with_headings(&mut nodes, notes);
        return (nodes, top);
    }
    for &note in usable {
        let title = if !notes[note].title.is_empty() {
            notes[note].title.clone()
        } else if !notes[note].doc.title.is_empty() {
            notes[note].doc.title.clone()
        } else {
            "Note".into()
        };
        let slug = unique_slug(&slugify(&title), &mut reserved);
        let at = nodes.len();
        nodes.push(Node { title, url: format!("{}/index.html", slug), page: None, note, parent: None, children: Vec::new(), headings: Vec::new() });
        top.push(at);
        place_pages(&mut nodes, &mut top, notes, &slugs[&note], note, Some(at), &mut reserved);
    }
    with_headings(&mut nodes, notes);
    (nodes, top)
}

/// Each page's headings ("On this page", the search index), in parallel.
fn with_headings(nodes: &mut [Node], notes: &[Note]) {
    nodes.par_iter_mut().for_each(|node| {
        if let Some((note, index)) = node.page {
            node.headings = headings_of(&notes[note].doc.pages[index]);
        }
    });
}

fn flatten(nodes: &[Node], list: &[usize], out: &mut Vec<usize>) {
    for &at in list {
        out.push(at);
        flatten(nodes, &nodes[at].children, out);
    }
}

fn ancestors(nodes: &[Node], at: usize) -> Vec<usize> {
    let mut out = Vec::new();
    let mut up = nodes[at].parent;
    while let Some(node) = up {
        out.push(node);
        up = nodes[node].parent;
    }
    out.reverse();
    out
}

/* ------------------------------------------------------------------ *
 * Links and media
 * ------------------------------------------------------------------ */

#[derive(Clone, Copy)]
struct Target<'a> {
    node: usize,
    anchor: &'a str,
}

/// `rewriteLinks`: page and block links made relative URLs; links to
/// pages not published lose their href.
fn rewrite_links(html: &str, from: usize, nodes: &[Node], own: Option<&HashMap<&str, Target>>, all: &HashMap<&str, Target>) -> String {
    const OPEN: &str = "href=\"#";
    if !html.contains(OPEN) {
        return html.to_string();
    }
    let mut out = String::with_capacity(html.len() + 64);
    let mut cursor = 0;
    let mut search = 0;
    while let Some(found) = html[search..].find(OPEN) {
        let start = search + found;
        let id_at = start + OPEN.len();
        let Some(close) = html[id_at..].find('"') else { break };
        if close == 0 {
            search = start + 1;
            continue;
        }
        let id = &html[id_at..id_at + close];
        let end = id_at + close + 1;
        out.push_str(&html[cursor..start]);
        let target = own.and_then(|map| map.get(id)).or_else(|| all.get(id));
        match target {
            None => {
                if id.starts_with("pg") {
                    out.push_str("data-unpublished=\"true\" title=\"Not published\"");
                } else {
                    out.push_str(&html[start..end]);
                }
            }
            Some(target) if target.node == from => {
                out.push_str("href=\"#");
                push_escaped(&mut out, if target.anchor.is_empty() { "top" } else { target.anchor });
                out.push('"');
            }
            Some(target) => {
                out.push_str("href=\"");
                out.push_str(&relative_url(&nodes[from].url, &nodes[target.node].url));
                if !target.anchor.is_empty() {
                    out.push('#');
                    push_escaped(&mut out, target.anchor);
                }
                out.push('"');
            }
        }
        cursor = end;
        search = end;
    }
    out.push_str(&html[cursor..]);
    out
}

fn media_ext(kind: &str) -> Option<&'static str> {
    Some(match kind.to_ascii_lowercase().as_str() {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/avif" => "avif",
        "image/bmp" => "bmp",
        "image/svg+xml" => "svg",
        _ => return None,
    })
}

fn media_pattern() -> &'static Regex {
    static P: OnceLock<Regex> = OnceLock::new();
    P.get_or_init(|| Regex::new(r#"(?-u:\b)(src|href)="data:([A-Za-z0-9_/+.-]+)((?:;[A-Za-z0-9_=.-]+)*),([^"]*)""#).expect("the media pattern compiles"))
}

/// `Media.extract`: data-URI pictures out to files; the markup points at them.
fn extract_media(html: String, from_url: &str, files: &mut Vec<SiteFile>) -> String {
    if !html.contains("=\"data:") {
        return html;
    }
    let mut out = String::with_capacity(html.len());
    let mut cursor = 0;
    for found in media_pattern().captures_iter(&html) {
        let whole = found.get(0).expect("a match");
        let attr = &found[1];
        let Some(ext) = media_ext(&found[2]) else { continue };
        let params = &found[3];
        let data = &found[4];
        let base64 = params.to_ascii_lowercase().contains(";base64");
        let content = if base64 {
            data.replace("&#x2F;", "/").replace("&#47;", "/").replace("&#x3D;", "=").replace("&#61;", "=")
        } else {
            match decode_uri_component(&data.replace("&amp;", "&")) {
                Some(text) => text,
                None => continue,
            }
        };
        let path = format!("assets/media/{}.{}", hash_text(&content), ext);
        out.push_str(&html[cursor..whole.start()]);
        out.push_str(attr);
        out.push_str("=\"");
        out.push_str(&relative_url(from_url, &path));
        out.push('"');
        cursor = whole.end();
        files.push(SiteFile { path, content, base64 });
    }
    out.push_str(&html[cursor..]);
    out
}

/// Where each `href="…"` of a page points, as a site path (`siteLinks`:
/// `/href="([^"#?]+)(?:[#?][^"]*)?"/g`, resolved against the page's URL,
/// `decodeURI`d; links that fail either are skipped).
fn link_paths(body: &str, base: &url::Url, mut found: impl FnMut(String)) {
    const OPEN: &str = "href=\"";
    let bytes = body.as_bytes();
    let mut search = 0;
    while let Some(at) = body[search..].find(OPEN).map(|i| search + i) {
        let start = at + OPEN.len();
        let mut end = start;
        while end < bytes.len() && !matches!(bytes[end], b'"' | b'#' | b'?') {
            end += 1;
        }
        if end == start {
            search = at + 1;
            continue;
        }
        if end == bytes.len() {
            break;
        }
        let close = if bytes[end] == b'"' {
            end
        } else {
            match body[end..].find('"') {
                Some(i) => end + i,
                None => break,
            }
        };
        search = close + 1;
        let href = body[start..end].replace("&amp;", "&");
        let Ok(resolved) = base.join(&href) else { continue };
        let Some(decoded) = decode_uri(resolved.path().get(1..).unwrap_or("")) else { continue };
        found(decoded);
    }
}

/// `searchText(html)`: the words of rendered markup, for the search index.
pub fn search_text(html: &str) -> String {
    // <(svg|script|style)\b[\s\S]*?<\/\1>  ->  " "
    let bytes = html.as_bytes();
    let mut step1 = String::with_capacity(html.len());
    let mut from = 0;
    let mut i = 0;
    let word = |b: u8| b.is_ascii_alphanumeric() || b == b'_';
    while i < bytes.len() {
        if bytes[i] == b'<' {
            let mut hit = None;
            for name in ["svg", "script", "style"] {
                let n = name.len();
                if bytes.len() >= i + 1 + n && bytes[i + 1..i + 1 + n].eq_ignore_ascii_case(name.as_bytes()) && !(i + 1 + n < bytes.len() && word(bytes[i + 1 + n])) {
                    hit = Some(name);
                    break;
                }
            }
            if let Some(name) = hit {
                let n = name.len();
                let mut j = i + 1 + n;
                let mut end = None;
                while let Some(k) = html[j..].find("</") {
                    let at = j + k + 2;
                    if bytes.len() >= at + n + 1 && bytes[at..at + n].eq_ignore_ascii_case(name.as_bytes()) && bytes[at + n] == b'>' {
                        end = Some(at + n + 1);
                        break;
                    }
                    j = j + k + 1;
                }
                if let Some(end) = end {
                    step1.push_str(&html[from..i]);
                    step1.push(' ');
                    i = end;
                    from = end;
                    continue;
                }
            }
        }
        i += 1;
    }
    step1.push_str(&html[from..]);
    // <[^>]+>  ->  " "
    let b = step1.as_bytes();
    let mut step2 = String::with_capacity(step1.len());
    let mut from = 0;
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'<' && i + 1 < b.len() && b[i + 1] != b'>' {
            if let Some(k) = step1[i + 1..].find('>') {
                step2.push_str(&step1[from..i]);
                step2.push(' ');
                i = i + 1 + k + 1;
                from = i;
                continue;
            }
            break;
        }
        i += 1;
    }
    step2.push_str(&step1[from..]);
    let text = step2.replace("&nbsp;", " ").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&amp;", "&");
    js_trim(&crate::render::js::collapse_ws(&text)).to_string()
}

/* ------------------------------------------------------------------ *
 * Pages
 * ------------------------------------------------------------------ */

fn nav_tree(out: &mut String, nodes: &[Node], list: &[usize], current: Option<usize>, trail: &[usize], from: &str) {
    if list.is_empty() {
        return;
    }
    out.push_str("<ul>");
    for &at in list {
        let node = &nodes[at];
        let mut link = String::from("<a href=\"");
        link.push_str(&relative_url(from, &node.url));
        link.push('"');
        if Some(at) == current {
            link.push_str(" aria-current=\"page\"");
        }
        link.push('>');
        push_escaped(&mut link, &node.title);
        link.push_str("</a>");
        if node.children.is_empty() {
            out.push_str("<li>");
            out.push_str(&link);
            out.push_str("</li>");
            continue;
        }
        out.push_str(if trail.contains(&at) || Some(at) == current { "<li><details open><summary>" } else { "<li><details><summary>" });
        out.push_str(&link);
        out.push_str("</summary>");
        nav_tree(out, nodes, &node.children, current, trail, from);
        out.push_str("</details></li>");
    }
    out.push_str("</ul>");
}

fn nav_data(out: &mut String, nodes: &[Node], list: &[usize]) {
    out.push('[');
    for (i, &at) in list.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        let node = &nodes[at];
        out.push('[');
        push_json_string(out, &node.title);
        out.push(',');
        push_json_string(out, &node.url);
        if !node.children.is_empty() {
            out.push(',');
            nav_data(out, nodes, &node.children);
        }
        out.push(']');
    }
    out.push(']');
}

fn toc_list(headings: &[Heading]) -> String {
    if headings.is_empty() {
        return String::new();
    }
    let mut out = String::from("<aside class=\"site-toc\" aria-label=\"On this page\"><h2>On this page</h2><ul>");
    for entry in headings {
        out.push_str("<li class=\"toc-l");
        out.push_str(&crate::render::js::num(if entry.level.is_nan() { f64::NAN } else { entry.level.min(3.0) }));
        out.push_str("\"><a href=\"#");
        push_escaped(&mut out, &entry.id);
        out.push_str("\">");
        push_escaped(&mut out, &entry.text);
        out.push_str("</a></li>");
    }
    out.push_str("</ul></aside>");
    out
}

fn crumbs(nodes: &[Node], at: usize, from: &str, site_title: &str) -> String {
    let sep = "<span class=\"sep\" aria-hidden=\"true\">›</span>";
    let mut out = String::from("<nav class=\"site-crumbs\" aria-label=\"Breadcrumbs\"><a href=\"");
    out.push_str(&relative_url(from, "index.html"));
    out.push_str("\">");
    push_escaped(&mut out, site_title);
    out.push_str("</a>");
    for up in ancestors(nodes, at) {
        out.push_str(sep);
        out.push_str("<a href=\"");
        out.push_str(&relative_url(from, &nodes[up].url));
        out.push_str("\">");
        push_escaped(&mut out, &nodes[up].title);
        out.push_str("</a>");
    }
    out.push_str(sep);
    out.push_str("<span aria-current=\"page\">");
    push_escaped(&mut out, &nodes[at].title);
    out.push_str("</span></nav>");
    out
}

fn pager(nodes: &[Node], prev: Option<usize>, next: Option<usize>, from: &str) -> String {
    if prev.is_none() && next.is_none() {
        return String::new();
    }
    let link = |out: &mut String, node: Option<usize>, rel: &str| match node {
        Some(at) => {
            out.push_str("<a class=\"site-pager__");
            out.push_str(rel);
            out.push_str("\" rel=\"");
            out.push_str(rel);
            out.push_str("\" href=\"");
            out.push_str(&relative_url(from, &nodes[at].url));
            out.push_str("\"><span>");
            out.push_str(if rel == "prev" { "Previous" } else { "Next" });
            out.push_str("</span>");
            push_escaped(out, &nodes[at].title);
            out.push_str("</a>");
        }
        None => out.push_str("<span></span>"),
    };
    let mut out = String::from("<nav class=\"site-pager\" aria-label=\"Previous and next\">");
    link(&mut out, prev, "prev");
    link(&mut out, next, "next");
    out.push_str("</nav>");
    out
}

fn child_list(out: &mut String, nodes: &[Node], children: &[usize], from: &str) {
    if children.is_empty() {
        return;
    }
    out.push_str("<ul class=\"site-children\">");
    for &child in children {
        out.push_str("<li><a href=\"");
        out.push_str(&relative_url(from, &nodes[child].url));
        out.push_str("\">");
        push_escaped(out, &nodes[child].title);
        out.push_str("</a>");
        let n = nodes[child].children.len();
        if n > 0 {
            out.push_str(" <span class=\"site-count\">");
            out.push_str(&n.to_string());
            out.push_str("</span>");
        }
        out.push_str("</li>");
    }
    out.push_str("</ul>");
}

struct Frame<'a> {
    title: &'a str,
    theme: &'a str,
    knowledge_base: bool,
    footer_date: Option<String>,
    nav_script: bool,
}

fn layout(frame: &Frame, at: &str, title: &str, main: &str, nav: &str, toc: &str) -> String {
    let root = relative_url(at, "");
    let mut out = String::with_capacity(2600 + main.len() + nav.len() + toc.len());
    out.push_str("<!doctype html>\n<html lang=\"en\" data-root=\"");
    out.push_str(&root);
    out.push_str("\">\n<head>\n<meta charset=\"utf-8\" />\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n<meta name=\"generator\" content=\"Noter\" />\n<title>");
    if title == frame.title {
        push_escaped(&mut out, title);
    } else {
        push_escaped(&mut out, &format!("{} · {}", title, frame.title));
    }
    out.push_str("</title>\n<script>(function(){try{var t=localStorage.getItem(\"noter-site-theme\");if(t!==\"light\"&&t!==\"dark\")t=matchMedia(\"(prefers-color-scheme: dark)\").matches?\"dark\":\"light\";document.documentElement.setAttribute(\"data-theme\",t)}catch(e){}})()</script>\n<link rel=\"stylesheet\" href=\"");
    out.push_str(&root);
    out.push_str("assets/site.css\" />\n</head>\n<body class=\"site site--");
    out.push_str(frame.theme);
    out.push_str("\">\n<a class=\"site-skip\" href=\"#main\">Skip to the content</a>\n<header class=\"site-top\">\n<button class=\"site-menu\" type=\"button\" aria-label=\"Show the navigation\" aria-expanded=\"false\" aria-controls=\"site-nav\">☰</button>\n<a class=\"site-brand\" href=\"");
    out.push_str(&root);
    out.push_str("index.html\">");
    push_escaped(&mut out, frame.title);
    out.push_str("</a>\n<div class=\"site-search\" role=\"search\">\n<input type=\"search\" id=\"site-q\" placeholder=\"Search (press /)\" aria-label=\"Search the site\" autocomplete=\"off\" aria-controls=\"site-results\" />\n<ul id=\"site-results\" class=\"site-results\" role=\"listbox\" aria-label=\"Search results\" hidden></ul>\n</div>\n");
    if frame.knowledge_base {
        out.push_str("<a class=\"site-graph\" href=\"");
        out.push_str(&root);
        out.push_str("graph.html\" title=\"The knowledge graph\">Graph</a>");
    }
    out.push_str("\n<button class=\"site-mode\" type=\"button\" aria-label=\"Switch between light and dark\" title=\"Light or dark\">◐</button>\n</header>\n<div class=\"site-body\">\n<nav id=\"site-nav\" class=\"site-nav\" aria-label=\"Pages\"");
    if frame.nav_script {
        out.push_str(" data-page=\"");
        push_escaped(&mut out, at);
        out.push('"');
    }
    out.push('>');
    out.push_str(nav);
    out.push_str("</nav>\n<main id=\"main\" class=\"site-main\" tabindex=\"-1\">\n");
    out.push_str(main);
    out.push_str("\n<footer class=\"site-foot\">Built with Noter");
    if let Some(date) = &frame.footer_date {
        out.push_str(" · ");
        push_escaped(&mut out, date);
    }
    out.push_str("</footer>\n</main>\n");
    out.push_str(toc);
    out.push_str("\n</div>\n");
    if frame.nav_script {
        out.push_str("<script src=\"");
        out.push_str(&root);
        out.push_str("assets/nav.js\"></script>\n");
    }
    out.push_str("<script src=\"");
    out.push_str(&root);
    out.push_str("assets/search-index.js\"></script>\n<script src=\"");
    out.push_str(&root);
    out.push_str("assets/site.js\"></script>\n</body>\n</html>\n");
    out
}

/// `contentOf(node)`: the page's blocks, the section wrapper taken off.
fn content_of(page: &Page, doc: &Doc) -> String {
    let mut html = page_markup(page, doc);
    // .replace(/^<section[^>]*>/, "").replace(/<\/section>$/, "")
    html.truncate(html.len() - "</section>".len());
    match html.find('>') {
        Some(at) => html.split_off(at + 1),
        None => html,
    }
}

fn plural(count: usize, word: &str) -> String {
    format!("{} {}{}", count, word, if count == 1 { "" } else { "s" })
}

/// The graph page's lede (`graphLede`).
fn graph_lede(pages: usize, links: usize) -> String {
    let shown = pages.min(GRAPH_MAX_NODES);
    let mut out = format!("{} and {} between them. Each dot opens its page.", plural(pages, "page"), plural(links, "link"));
    if shown < pages {
        out.push_str(&format!(" Drawn here: the {} most linked pages.", shown));
    }
    out
}

fn theme_look(theme: &str) -> (&'static str, &'static str, &'static str) {
    match theme {
        "book" => ("serif", "serif", "#9a3412"),
        "minimal" => ("sans", "sans", "#111827"),
        _ => ("sans", "sans", "#2563eb"),
    }
}

/// `siteCss(options)`.
pub fn site_css(options: &Options, assets: &Assets) -> String {
    let theme = options.theme.as_deref().unwrap_or("docs");
    let (heading, body, default_accent) = theme_look(theme);
    let accent = match options.accent.as_deref() {
        Some(a) if a.len() == 7 && a.starts_with('#') && a[1..].bytes().all(|b| b.is_ascii_hexdigit()) => a,
        _ => default_accent,
    };
    let font = |name: &str| assets.fonts.get(name).cloned().unwrap_or_else(|| "undefined".into());
    let heading = font(options.heading_font.as_deref().unwrap_or(heading));
    let body = font(options.body_font.as_deref().unwrap_or(body));
    include_str!("site.css.txt")
        .replace("@@ACCENT@@", accent)
        .replace("@@HEADING@@", &heading)
        .replace("@@BODY@@", &body)
        .replace("@@MONO@@", &font("mono"))
        .replace("@@CODE@@", &assets.code_css)
        .replace("@@RICH@@", &assets.rich_css)
        .replace("@@CANVAS@@", &assets.canvas_css)
}

fn json_string_with_lt(out: &mut String, value: &str) {
    // JSON.stringify(...).replace(/</g, "\\u003c")
    out.push('"');
    let mut inner = String::with_capacity(value.len());
    push_json_inner(&mut inner, value);
    out.push_str(&inner.replace('<', "\\u003c"));
    out.push('"');
}

/* ------------------------------------------------------------------ *
 * The site
 * ------------------------------------------------------------------ */

/// `buildSite(notes, options)`.
/// Related pages listed under a page of a knowledge base, and the shared words shown for each (`SITE_RELATED`).
const SITE_RELATED: usize = 5;
const SITE_REASONS: usize = 3;

pub fn build(notes: &[Note], meta: &Meta) -> Built {
    let options = &meta.options;
    let trimmed = js_trim(&options.title);
    let title: String = if !trimmed.is_empty() {
        trimmed.to_string()
    } else if let Some(first) = notes.first().filter(|n| !n.title.is_empty()) {
        first.title.clone()
    } else {
        "Documentation".into()
    };
    let theme = options.theme.clone().unwrap_or_else(|| "docs".into());
    let usable: Vec<usize> = (0..notes.len()).filter(|&i| notes[i].doc.pages.iter().any(|p| p.role != "cover")).collect();
    let (nodes, tree) = build_tree(notes, &usable);
    let mut order = Vec::with_capacity(nodes.len());
    flatten(&nodes, &tree, &mut order);
    let frame = Frame {
        title: &title,
        theme: &theme,
        knowledge_base: options.knowledge_base,
        footer_date: options.built_at.as_ref().map(|iso| iso.chars().take(10).collect()),
        nav_script: order.len() > NAV_INLINE_MAX,
    };

    // Where every page and block id lands, per note (the last one set wins,
    // as with Map.set), and across notes (the first note that has it).
    // Each note's map is made in parallel from its pages in reading order.
    let mut doc_order: Vec<usize> = Vec::new();
    let mut pages_of: HashMap<usize, Vec<usize>> = HashMap::default();
    for &at in &order {
        let Some((note, _)) = nodes[at].page else { continue };
        pages_of
            .entry(note)
            .or_insert_with(|| {
                doc_order.push(note);
                Vec::new()
            })
            .push(at);
    }
    let maps: Vec<HashMap<&str, Target>> = doc_order
        .par_iter()
        .map(|note| {
            let ats = &pages_of[note];
            let size: usize = ats.iter().map(|&at| 1 + nodes[at].page.map_or(0, |(n, i)| notes[n].doc.pages[i].blocks.len())).sum();
            let mut map: HashMap<&str, Target> = HashMap::with_capacity_and_hasher(size, Default::default());
            for &at in ats {
                let (note, index) = nodes[at].page.expect("a page node");
                let page = &notes[note].doc.pages[index];
                map.insert(page.id.as_str(), Target { node: at, anchor: "" });
                for block in &page.blocks {
                    map.insert(block.id(), Target { node: at, anchor: block.id() });
                }
            }
            map
        })
        .collect();
    let mut all: HashMap<&str, Target> = HashMap::default();
    if maps.len() > 1 {
        all.reserve(maps.iter().map(|map| map.len()).sum());
        for map in &maps {
            for (id, target) in map {
                all.entry(id).or_insert(*target);
            }
        }
    }
    let by_doc: HashMap<usize, HashMap<&str, Target>> = doc_order.iter().copied().zip(maps).collect();

    // The pages' bodies, in parallel: blocks to HTML, links rewritten, pictures out.
    let rendered: Vec<(String, Vec<SiteFile>)> = order
        .par_iter()
        .map(|&at| {
            let node = &nodes[at];
            let content = match node.page {
                Some((note, index)) => content_of(&notes[note].doc.pages[index], &notes[note].doc),
                None => String::new(),
            };
            let rewritten = rewrite_links(&content, at, &nodes, by_doc.get(&node.note), &all);
            let mut media = Vec::new();
            let body = extract_media(rewritten, &node.url, &mut media);
            (body, media)
        })
        .collect();
    let mut media_files: Vec<SiteFile> = Vec::new();
    let mut media_seen: HashSet<String> = HashSet::default();
    let mut bodies: Vec<String> = Vec::with_capacity(rendered.len());
    for (body, media) in rendered {
        for file in media {
            if media_seen.insert(file.path.clone()) {
                media_files.push(file);
            }
        }
        bodies.push(body);
    }

    // A knowledge base: who links to whom, from the links the pages kept.
    let mut into: Vec<Vec<usize>> = Vec::new();
    let mut edges: Vec<u32> = Vec::new();
    if options.knowledge_base {
        let by_url: HashMap<&str, usize> = order.iter().enumerate().map(|(i, &at)| (nodes[at].url.as_str(), i)).collect();
        let outs: Vec<Vec<usize>> = bodies
            .par_iter()
            .enumerate()
            .map(|(from, body)| {
                let mut seen: Vec<usize> = Vec::new();
                if !body.contains("href=\"") {
                    return seen;
                }
                let Ok(base) = url::Url::parse(&format!("https://site.invalid/{}", nodes[order[from]].url)) else { return seen };
                link_paths(body, &base, |path| {
                    if let Some(&to) = by_url.get(path.as_str()) {
                        if to != from && !seen.contains(&to) {
                            seen.push(to);
                        }
                    }
                });
                seen
            })
            .collect();
        into = vec![Vec::new(); order.len()];
        for (from, targets) in outs.iter().enumerate() {
            for &to in targets {
                edges.push(from as u32);
                edges.push(to as u32);
                into[to].push(from);
            }
        }
    }
    let link_count = edges.len() / 2;

    // A knowledge base: each page's related pages by content (kbtext.rs over its title and its
    // text as the search index reads it), pairs a link joins left out (`siteRelated`).
    let mut related: Vec<Vec<(usize, String)>> = Vec::new();
    if options.knowledge_base {
        let texts: Vec<String> = bodies.par_iter().map(|body| search_text(body)).collect();
        let titles: Vec<&str> = order.iter().map(|&at| nodes[at].title.as_str()).collect();
        let title_texts: Vec<Vec<&str>> = titles.iter().map(|&title| vec![title]).collect();
        let body_texts: Vec<Vec<&str>> = texts.iter().map(|text| vec![text.as_str()]).collect();
        let from: Vec<u32> = edges.iter().step_by(2).copied().collect();
        let to: Vec<u32> = edges.iter().skip(1).step_by(2).copied().collect();
        let (found, vocab) = crate::kbtext::text_relations(&titles, &title_texts, &body_texts, (&from, &to));
        related = vec![Vec::new(); order.len()];
        for (&a, &b) in found.rel_from.iter().zip(found.rel_to.iter()) {
            let list = &mut related[a as usize];
            if list.len() < SITE_RELATED {
                let words: Vec<String> = found.reasons(a, b, &vocab).into_iter().take(SITE_REASONS).collect();
                list.push((b as usize, words.join(", ")));
            }
        }
    }

    // Every page, in parallel; each body is let go once its page is made.
    let pages: Vec<(String, String)> = bodies
        .into_par_iter()
        .enumerate()
        .map(|(i, body)| {
            let at = order[i];
            let node = &nodes[at];
            let mut nav = String::new();
            if !frame.nav_script {
                let trail = ancestors(&nodes, at);
                nav_tree(&mut nav, &nodes, &tree, Some(at), &trail, &node.url);
            }
            let body = &body;
            let empty = match node.page {
                None => true,
                Some((note, index)) => notes[note].doc.pages[index].blocks.is_empty(),
            };
            let mut main = crumbs(&nodes, at, &node.url, &title);
            main.push_str("<article class=\"site-content\" id=\"top\"><h1>");
            push_escaped(&mut main, &node.title);
            main.push_str("</h1>");
            main.push_str(body);
            if empty {
                child_list(&mut main, &nodes, &node.children, &node.url);
            }
            if let Some(from) = into.get(i).filter(|from| !from.is_empty()) {
                main.push_str("<aside class=\"site-backlinks\" aria-label=\"Linked from\"><h2>Linked from</h2><ul>");
                for &other in from {
                    main.push_str("<li><a href=\"");
                    main.push_str(&relative_url(&node.url, &nodes[order[other]].url));
                    main.push_str("\">");
                    push_escaped(&mut main, &nodes[order[other]].title);
                    main.push_str("</a></li>");
                }
                main.push_str("</ul></aside>");
            }
            if let Some(list) = related.get(i).filter(|list| !list.is_empty()) {
                main.push_str("<aside class=\"site-related\" aria-label=\"Related pages\"><h2>Related pages</h2><ul>");
                for (other, words) in list {
                    main.push_str("<li><a href=\"");
                    main.push_str(&relative_url(&node.url, &nodes[order[*other]].url));
                    main.push_str("\">");
                    push_escaped(&mut main, &nodes[order[*other]].title);
                    main.push_str("</a>");
                    if !words.is_empty() {
                        main.push_str(" <span class=\"site-related-why\">");
                        push_escaped(&mut main, words);
                        main.push_str("</span>");
                    }
                    main.push_str("</li>");
                }
                main.push_str("</ul></aside>");
            }
            main.push_str("</article>");
            let prev = if i > 0 { Some(order[i - 1]) } else { None };
            let next = order.get(i + 1).copied();
            main.push_str(&pager(&nodes, prev, next, &node.url));
            let html = layout(&frame, &node.url, &node.title, &main, &nav, &toc_list(&node.headings));
            // The search entry: {"t":…,"u":…,"h":[…],"x":…}
            let mut entry = String::from("{\"t\":");
            json_string_with_lt(&mut entry, &node.title);
            entry.push_str(",\"u\":");
            json_string_with_lt(&mut entry, &node.url);
            entry.push_str(",\"h\":[");
            for (k, heading) in node.headings.iter().enumerate() {
                if k > 0 {
                    entry.push(',');
                }
                json_string_with_lt(&mut entry, &heading.text);
            }
            entry.push_str("],\"x\":\"");
            let text = search_text(body);
            let (head, lone) = utf16_prefix(&text, 4000);
            let mut inner = String::with_capacity(head.len());
            push_json_inner(&mut inner, head);
            if let Some(unit) = lone {
                push_json_lone(&mut inner, unit);
            }
            entry.push_str(&inner.replace('<', "\\u003c"));
            entry.push_str("\"}");
            (html, entry)
        })
        .collect();

    drop(into);
    let mut files: Vec<SiteFile> = Vec::with_capacity(pages.len() + media_files.len() + 8);

    // The home page: the title, the line under it, the top of the tree.
    let mut home_nav = String::new();
    nav_tree(&mut home_nav, &nodes, &tree, None, &[], "index.html");
    let page_nav: &str = if frame.nav_script { "" } else { &home_nav };
    let mut sections = String::new();
    for &at in &tree {
        sections.push_str("<li class=\"site-card\"><a href=\"");
        sections.push_str(&nodes[at].url);
        sections.push_str("\">");
        push_escaped(&mut sections, &nodes[at].title);
        sections.push_str("</a>");
        child_list(&mut sections, &nodes, &nodes[at].children, "index.html");
        sections.push_str("</li>");
    }
    let mut home = String::from("<article class=\"site-content site-home\" id=\"top\"><h1>");
    push_escaped(&mut home, &title);
    home.push_str("</h1>");
    if let Some(description) = options.description.as_deref().filter(|d| !d.is_empty()) {
        home.push_str("<p class=\"site-lede\">");
        push_escaped(&mut home, description);
        home.push_str("</p>");
    }
    if let Some(&first) = order.first() {
        home.push_str("<p><a class=\"site-start\" href=\"");
        home.push_str(&nodes[first].url);
        home.push_str("\">Start reading: ");
        push_escaped(&mut home, &nodes[first].title);
        home.push_str(" →</a></p>");
    } else {
        home.push_str("<p>Nothing to show yet.</p>");
    }
    if options.knowledge_base && !order.is_empty() {
        home.push_str(&format!("<p><a class=\"site-start\" href=\"graph.html\">The knowledge graph: {}, {} →</a></p>", plural(order.len(), "page"), plural(link_count, "link")));
    }
    if !sections.is_empty() {
        home.push_str("<h2>Contents</h2><ul class=\"site-cards\">");
        home.push_str(&sections);
        home.push_str("</ul>");
    }
    home.push_str("</article>");
    files.push(SiteFile { path: "index.html".into(), content: layout(&frame, "index.html", &title, &home, page_nav, ""), base64: false });

    let mut entries = Vec::with_capacity(pages.len());
    for (i, (html, entry)) in pages.into_iter().enumerate() {
        files.push(SiteFile { path: nodes[order[i]].url.clone(), content: html, base64: false });
        entries.push(entry);
    }

    // Each page's top section, for the graph's colours.
    let mut tops: Vec<u32> = Vec::new();
    if options.knowledge_base {
        let top_index: HashMap<usize, u32> = tree.iter().enumerate().map(|(i, &at)| (at, i as u32)).collect();
        for &at in &order {
            let mut up = at;
            while let Some(parent) = nodes[up].parent {
                up = parent;
            }
            tops.push(top_index[&up]);
        }
        let mut main = String::from("<article class=\"site-content site-graph-page\" id=\"top\"><h1>Knowledge graph</h1><p class=\"site-lede\">");
        main.push_str(&graph_lede(order.len(), link_count));
        main.push_str("</p><div class=\"site-graph-canvas\">");
        main.push_str(GRAPH_MARK);
        main.push_str("</div></article>");
        files.push(SiteFile { path: "graph.html".into(), content: layout(&frame, "graph.html", "Knowledge graph", &main, page_nav, ""), base64: false });
    }

    files.push(SiteFile { path: "assets/site.css".into(), content: site_css(options, &meta.assets), base64: false });
    files.push(SiteFile { path: "assets/site.js".into(), content: meta.assets.site_js.clone(), base64: false });
    if frame.nav_script {
        let mut data = String::new();
        nav_data(&mut data, &nodes, &tree);
        files.push(SiteFile { path: "assets/nav.js".into(), content: format!("window.NOTER_NAV={};\n", data.replace('<', "\\u003c")), base64: false });
    }
    let mut index = String::with_capacity(entries.iter().map(|e| e.len() + 1).sum::<usize>() + 32);
    index.push_str("window.NOTER_SEARCH=[");
    for (i, entry) in entries.iter().enumerate() {
        if i > 0 {
            index.push(',');
        }
        index.push_str(entry);
    }
    index.push_str("];\n");
    files.push(SiteFile { path: "assets/search-index.js".into(), content: index, base64: false });
    files.extend(media_files);

    // site.json: JSON.stringify(manifest, null, 2)
    let mut manifest = String::from("{\n  \"generator\": \"Noter\",\n  \"format\": 1,\n  \"title\": ");
    push_json_string(&mut manifest, &title);
    manifest.push_str(",\n  \"theme\": ");
    push_json_string(&mut manifest, &theme);
    manifest.push_str(",\n  \"builtAt\": ");
    push_json_string(&mut manifest, &meta.built_at);
    manifest.push_str(",\n  \"pages\": ");
    if order.is_empty() {
        manifest.push_str("[]");
    } else {
        manifest.push_str("[\n");
        for (i, &at) in order.iter().enumerate() {
            manifest.push_str(if i > 0 { ",\n    {\n      \"title\": " } else { "    {\n      \"title\": " });
            push_json_string(&mut manifest, &nodes[at].title);
            manifest.push_str(",\n      \"path\": ");
            push_json_string(&mut manifest, &nodes[at].url);
            manifest.push_str("\n    }");
        }
        manifest.push_str("\n  ]");
    }
    manifest.push_str(",\n  \"files\": [\n");
    for file in &files {
        manifest.push_str("    ");
        push_json_string(&mut manifest, &file.path);
        manifest.push_str(",\n");
    }
    manifest.push_str("    \"site.json\"\n  ]\n}\n");
    files.push(SiteFile { path: "site.json".into(), content: manifest, base64: false });

    let _ = escape_html;
    Built { files, tops, edges, pages: order.len() }
}

/// Parses the notes (in parallel) and builds the site.
pub fn build_from_json(notes: &[String], meta: &str) -> Result<Built, String> {
    let timing = std::env::var("NOTER_SITE_TIMING").as_deref() == Ok("1");
    let started = std::time::Instant::now();
    let meta: Meta = serde_json::from_str(meta).map_err(|e| format!("site options: {}", e))?;
    let notes: Vec<Note> = notes.par_iter().map(|json| serde_json::from_str::<Note>(json)).collect::<Result<_, _>>().map_err(|e| format!("a note: {}", e))?;
    let parsed = started.elapsed();
    let built = build(&notes, &meta);
    if timing {
        eprintln!("site build (Rust): parse {:?}, build {:?}", parsed, started.elapsed() - parsed);
    }
    // Freeing a hundred thousand parsed notes takes a while: not on the caller's time.
    std::thread::spawn(move || drop(notes));
    Ok(built)
}

/* ------------------------------------------------------------------ *
 * Node-API
 * ------------------------------------------------------------------ */

use napi::bindgen_prelude::{Buffer, Uint32Array};
use napi_derive::napi;

/// A built site for Bun: each file's path and bytes (base64 media as their
/// base64 text, flagged in `base64` by index), and the graph's data.
#[napi(object)]
pub struct NativeSite {
    pub paths: Vec<String>,
    pub contents: Vec<Buffer>,
    /// Indexes of the files whose content is base64 text.
    pub base64: Vec<u32>,
    /// Each page's top section, in reading order (knowledge bases only).
    pub tops: Uint32Array,
    /// The links between pages, `[from, to]` flattened (knowledge bases only).
    pub edges: Uint32Array,
    pub pages: u32,
}

/// `buildSite` in Rust: `notes` are `JSON.stringify({ title, doc })` each
/// (heavy blocks already drawn, see bun/sitebuild.ts), `meta` the options,
/// the manifest date and the assets.
#[napi]
pub fn build_site(notes: Vec<String>, meta: String) -> napi::Result<NativeSite> {
    let built = build_from_json(&notes, &meta).map_err(napi::Error::from_reason)?;
    drop(notes);
    let mut paths = Vec::with_capacity(built.files.len());
    let mut contents = Vec::with_capacity(built.files.len());
    let mut base64 = Vec::new();
    for (i, file) in built.files.into_iter().enumerate() {
        if file.base64 {
            base64.push(i as u32);
        }
        paths.push(file.path);
        contents.push(Buffer::from(file.content.into_bytes()));
    }
    Ok(NativeSite { paths, contents, base64, tops: built.tops.into(), edges: built.edges.into(), pages: built.pages as u32 })
}

/// `pageMarkup(page, doc)` for every page of a note (title not shown), for the differential tests.
#[napi]
pub fn render_pages(note: String) -> napi::Result<Vec<String>> {
    let doc: Doc = serde_json::from_str(&note).map_err(|e| napi::Error::from_reason(e.to_string()))?;
    Ok(doc.pages.iter().map(|page| page_markup(page, &doc)).collect())
}

/// `sanitizeHtml` over each text, for the differential tests.
#[napi]
pub fn sanitize_html_many(texts: Vec<String>) -> Vec<String> {
    texts.iter().map(|t| crate::render::sanitize::sanitize_html(t)).collect()
}

/// `plainText` over each text, for the differential tests.
#[napi]
pub fn plain_text_many(texts: Vec<String>) -> Vec<String> {
    texts.iter().map(|t| plain_text(t)).collect()
}

/// `searchText` and `slugify` over each text, for the differential tests.
#[napi]
pub fn site_text_many(texts: Vec<String>) -> Vec<Vec<String>> {
    texts.iter().map(|t| vec![search_text(t), slugify(t)]).collect()
}
