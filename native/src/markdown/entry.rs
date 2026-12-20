//! What the workspace store keeps of a note: `docUnits` and `outlineOf`
//! (src/shared/search.ts), and `indexNote` (src/shared/workspaceindex.ts)
//! for the blocks a Markdown file makes, with `pageTags` (src/shared/tags.ts).

use super::frontmatter::Property;
use super::inline::after_last_slash;
use super::js::{decode_component, is_ws, js_re, trim, Bail, R};
use super::json::{Key, V};
use super::rich::plain_text;
use std::borrow::Cow;

pub struct Unit {
    pub block_id: Option<String>,
    pub kind: String,
    pub text: String,
}

const TEXT_KEYS: &[&str] = &["html", "text", "label", "name", "title", "caption", "subtitle", "value", "cite", "notes", "note", "message", "headerText", "alt", "description"];

fn collect_text(value: &V, key: Option<&str>, out: &mut Vec<String>, depth: usize) {
    if depth > 12 {
        return;
    }
    match value {
        V::S(s) => {
            let Some(key) = key else { return };
            if !TEXT_KEYS.contains(&key) {
                return;
            }
            let text = if s.contains('<') || s.contains('&') { Cow::Owned(plain_text(s)) } else { Cow::Borrowed(s.as_str()) };
            let trimmed = trim(&text);
            if !trimmed.is_empty() {
                out.push(trimmed.to_owned());
            }
        }
        V::A(items) => items.iter().for_each(|item| collect_text(item, key, out, depth + 1)),
        V::O(fields) => {
            for (name, inner) in fields {
                if name == "src" || name == "id" {
                    continue;
                }
                collect_text(inner, Some(name), out, depth + 1);
            }
        }
        _ => {}
    }
}

fn kind_of(block: &V) -> &str {
    block.get("kind").and_then(V::as_str).unwrap_or("")
}

fn id_of(block: &V) -> &str {
    block.get("id").and_then(V::as_str).unwrap_or("")
}

/// `blockTexts`: every piece of searchable text in a block.
fn block_texts(block: &V) -> Vec<String> {
    match kind_of(block) {
        "image" => block.get("alt").and_then(V::as_str).filter(|alt| !alt.is_empty()).map(|alt| vec![alt.to_owned()]).unwrap_or_default(),
        "contents" | "divider" => Vec::new(),
        _ => {
            let mut out = Vec::new();
            collect_text(block, None, &mut out, 0);
            out
        }
    }
}

/// `docUnits` for one page without comments.
pub fn page_units(title: &str, blocks: &[V]) -> Vec<Unit> {
    let mut units = Vec::new();
    if !trim(title).is_empty() {
        units.push(Unit { block_id: None, kind: "title".into(), text: title.to_owned() });
    }
    for block in blocks {
        for text in block_texts(block) {
            units.push(Unit { block_id: Some(id_of(block).to_owned()), kind: kind_of(block).to_owned(), text });
        }
    }
    units
}

/* ------------------------------ tags ------------------------------ */

/// `normalizeTag`.
fn normalize_tag(raw: &str) -> String {
    let t = trim(raw).trim_start_matches('#');
    let mut dashed = String::with_capacity(t.len());
    let mut in_space = false;
    for c in t.chars() {
        if is_ws(c) {
            if !in_space {
                dashed.push('-');
            }
            in_space = true;
        } else {
            dashed.push(c);
            in_space = false;
        }
    }
    dashed.split('/').map(trim).filter(|part| !part.is_empty()).collect::<Vec<_>>().join("/")
}

fn is_tag_char(c: char) -> bool {
    c == '_' || c == '/' || c == '-' || super::js::is_alnum(c)
}

/// `inlineTagsOfHtml`: the tags written in a piece of rich text.
fn inline_tags_of_html(html: &str, found: &mut Vec<String>) {
    let span = js_re!(r#"<span\b[^>]*\bclass="(?:[^"]*\s)?tag(?:\s[^"]*)?"[^>]*>([\s\S]*?)<\/span>"#, i);
    let rest = if html.contains('<') {
        span.replace_all(html, |caps: &regex::Captures| {
            let tag = normalize_tag(&plain_text(&caps[1]));
            if !tag.is_empty() {
                found.push(tag);
            }
            " ".to_owned()
        })
    } else {
        Cow::Borrowed(html)
    };
    let text = plain_text(&rest);
    if !text.contains('#') {
        return;
    }
    let mut prev: Option<char> = None;
    let mut chars = text.char_indices().peekable();
    while let Some((at, c)) = chars.next() {
        if c == '#' && prev.map_or(true, |p| is_ws(p) || p == '(') {
            let start = at + 1;
            let end = text[start..].find(|d: char| !is_tag_char(d)).map_or(text.len(), |p| p + start);
            if end > start {
                let tag = normalize_tag(&text[start..end]);
                if !tag.is_empty() && tag.bytes().any(|b| !b.is_ascii_digit() && b != b'/') {
                    found.push(tag);
                }
                while chars.peek().is_some_and(|&(k, _)| k < end) {
                    prev = chars.next().map(|(_, d)| d);
                }
                continue;
            }
        }
        prev = Some(c);
    }
}

const TEXT_FIELDS: &[&str] = &["html", "text", "label", "name", "title", "caption", "value", "cite"];
const NOT_PROSE: &[&str] = &["code", "diagram", "mermaid", "math", "embed", "base"];

fn block_tags(value: &V, key: Option<&str>, out: &mut Vec<String>) {
    match value {
        V::S(s) => {
            if key.is_some_and(|k| TEXT_FIELDS.contains(&k)) {
                inline_tags_of_html(s, out);
            }
        }
        V::A(items) => items.iter().for_each(|item| block_tags(item, key, out)),
        V::O(fields) => {
            for (name, inner) in fields {
                if name != "id" && name != "src" {
                    block_tags(inner, Some(name), out);
                }
            }
        }
        _ => {}
    }
}

/// `pageTags`: the `tags` property first, then the tags in the text; no repeats.
fn page_tags(properties: &[Property], blocks: &[V]) -> Vec<String> {
    let mut raw: Vec<String> = Vec::new();
    if let Some(property) = properties.iter().find(|p| p.key.to_lowercase() == "tags") {
        match &property.value {
            V::A(items) => raw.extend(items.iter().filter_map(|v| v.as_str().map(str::to_owned))),
            V::S(s) => raw.extend(s.split(|c: char| c == ',' || is_ws(c)).map(str::to_owned)),
            _ => {}
        }
    }
    for block in blocks {
        if !NOT_PROSE.contains(&kind_of(block)) {
            block_tags(block, None, &mut raw);
        }
    }
    let mut seen: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for entry in raw {
        let tag = normalize_tag(&entry);
        let key = tag.to_lowercase();
        if tag.is_empty() || seen.contains(&key) {
            continue;
        }
        seen.push(key);
        out.push(tag);
    }
    out
}

/* ------------------------------ links ------------------------------ */

fn markup_strings<'a>(value: &'a V, out: &mut Vec<&'a str>) {
    match value {
        V::S(s) => {
            if s.contains("href") {
                out.push(s);
            }
        }
        V::A(items) => items.iter().for_each(|item| markup_strings(item, out)),
        V::O(fields) => {
            for (key, inner) in fields {
                if key != "src" {
                    markup_strings(inner, out);
                }
            }
        }
        _ => {}
    }
}

fn wiki(note: Option<&str>, page: &str) -> V {
    match note {
        Some(note) => V::obj(vec![("kind", V::s("wiki")), ("note", V::s(note)), ("page", V::s(page))]),
        None => V::obj(vec![("kind", V::s("wiki")), ("page", V::s(page))]),
    }
}

fn strip_suffixes_ci<'a>(s: &'a str, suffixes: &[&str]) -> &'a str {
    for suffix in suffixes {
        if s.len() >= suffix.len() && s.is_char_boundary(s.len() - suffix.len()) && s[s.len() - suffix.len()..].eq_ignore_ascii_case(suffix) {
            return &s[..s.len() - suffix.len()];
        }
    }
    s
}

/// `wikiTarget`.
fn wiki_target(raw: &str) -> Option<V> {
    let text = trim(raw);
    if text.is_empty() {
        return None;
    }
    let Some(hash) = text.find('#') else { return Some(wiki(None, strip_suffixes_ci(text, &[".md", ".markdown"]))) };
    let note = strip_suffixes_ci(after_last_slash(trim(&text[..hash])), &[".md", ".markdown", ".noter.html"]);
    let after = &text[hash + 1..];
    let page = if after.starts_with('^') && !after.chars().any(super::js::is_lt) { "" } else { after };
    let page = trim(page);
    if note.is_empty() {
        return (!page.is_empty()).then(|| wiki(None, page));
    }
    Some(if page.is_empty() { wiki(None, note) } else { wiki(Some(note), page) })
}

fn is_page_id(id: &str) -> bool {
    id.strip_prefix("pg").is_some_and(|rest| rest.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
}

fn is_note_file(path: &str) -> bool {
    strip_suffixes_ci(path, &[".noter.html", ".noter.json", ".md", ".markdown"]).len() != path.len()
}

fn join_path(folder: &str, relative: &str) -> String {
    let all = format!("{}/{}", folder.replace('\\', "/"), relative.replace('\\', "/"));
    let mut out: Vec<&str> = Vec::new();
    for part in all.split('/') {
        if part == ".." {
            out.pop();
        } else if part != "." && (!part.is_empty() || out.is_empty()) {
            out.push(part);
        }
    }
    out.join("/")
}

/// `targetOfHref`; Bail for a `file:` address (read in script).
fn target_of_href(href: &str, note_path: &str, page_id: &str, block_ids: &[&str]) -> R<Option<V>> {
    if href.is_empty() {
        return Ok(None);
    }
    if let Some(id) = href.strip_prefix('#') {
        if let Some(target) = href.strip_prefix("#wiki:") {
            return Ok(wiki_target(&decode_component(target)));
        }
        if is_page_id(id) {
            return Ok(Some(V::obj(vec![("kind", V::s("page")), ("pageId", V::s(id))])));
        }
        let word = !id.is_empty() && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
        if word && block_ids.contains(&id) {
            return Ok(Some(V::obj(vec![("kind", V::s("page")), ("pageId", V::s(page_id))])));
        }
        return Ok(None);
    }
    if href.len() >= 5 && href.as_bytes()[..5].eq_ignore_ascii_case(b"file:") {
        return Err(Bail);
    }
    if js_re!(r"^[a-z][\w+.-]*:", i).is_match(href) {
        return Ok(None);
    }
    let mut parts = href.split('#');
    let bare = parts.next().unwrap_or("");
    let hash = parts.next().unwrap_or("");
    let clean = decode_component(bare.split('?').next().unwrap_or(""));
    if !is_note_file(&clean) {
        return Ok(None);
    }
    let path = if clean.starts_with('/') {
        clean
    } else {
        let folder = note_path.replace('\\', "/");
        let folder = match folder.rfind('/') {
            Some(at) => folder[..at].to_owned(),
            None => folder,
        };
        join_path(&folder, &clean)
    };
    if path.is_empty() || !is_note_file(&path) {
        return Ok(None);
    }
    let path = path.replace('\\', "/");
    Ok(Some(if is_page_id(hash) {
        V::obj(vec![("kind", V::s("file")), ("path", V::S(path)), ("pageId", V::s(hash))])
    } else {
        V::obj(vec![("kind", V::s("file")), ("path", V::S(path))])
    }))
}

fn unescape_attr(value: &str) -> String {
    value.replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">")
}

fn link(to: V, block_id: &str, text: String) -> V {
    V::obj(vec![("to", to), ("blockId", V::s(block_id)), ("text", V::S(text))])
}

/// `linksIn` for a block without items.
fn links_in(block: &V, texts: &[&str], note_path: &str, page_id: &str, block_ids: &[&str], links: &mut Vec<V>, mentions: &mut Vec<V>) -> R<()> {
    let block_id = id_of(block);
    let mut strings = Vec::new();
    markup_strings(block, &mut strings);
    let anchor = js_re!(r"<a\b([^>]*)>([\s\S]*?)<\/a>", i);
    for text in strings {
        for caps in anchor.captures_iter(text) {
            let attrs = caps.get(1).map_or("", |m| m.as_str());
            let Some(href) = js_re!(r#"\bhref="([^"]*)""#, i).captures(attrs).map(|c| c.get(1).unwrap().as_str()) else { continue };
            if href.is_empty() {
                continue;
            }
            let Some(to) = target_of_href(&unescape_attr(href), note_path, page_id, block_ids)? else { continue };
            if to.get("kind").and_then(V::as_str) == Some("page") && to.get("pageId").and_then(V::as_str) == Some(page_id) {
                continue;
            }
            let label = trim(&plain_text(caps.get(2).map_or("", |m| m.as_str()))).to_owned();
            let mention = js_re!(r#"\bclass="(?:[^"]*\s)?mention(?:\s[^"]*)?""#).is_match(attrs) || label.starts_with('@');
            let entry = link(to, block_id, label);
            if mention {
                mentions.push(entry);
            } else {
                links.push(entry);
            }
        }
    }
    let wiki_text = js_re!(r"\[\[([^\[\]|\n]+)(?:\|([^\[\]\n]*))?\]\]");
    for text in texts {
        if !text.contains("[[") {
            continue;
        }
        for caps in wiki_text.captures_iter(text) {
            if let Some(to) = wiki_target(&caps[1]) {
                links.push(link(to, block_id, caps[0].to_owned()));
            }
        }
    }
    Ok(())
}

/* ------------------------------ the entry ------------------------------ */

/// Whether a key is an array index, which a JavaScript object lists first, ascending.
fn index_key(key: &str) -> Option<u64> {
    if key == "0" {
        return Some(0);
    }
    if key.is_empty() || key.starts_with('0') || key.len() > 10 || !key.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n: u64 = key.parse().ok()?;
    (n < u32::MAX as u64).then_some(n)
}

/// `indexNote`'s page entry for a one-page note, without its dates (the
/// Bun side adds them: local days and `Date.parse` are its own) and with
/// `note: null` for the Bun side to fill.
pub fn page_entry(page_id: &str, title: &str, properties: &[Property], blocks: &[V], units: &[Unit], words: usize, note_path: &str) -> R<V> {
    let mut record: Vec<(Key, V)> = Vec::new();
    for property in properties {
        let key = property.key.to_lowercase();
        match record.iter_mut().find(|(k, _)| *k == key) {
            Some(slot) => slot.1 = property.value.clone(),
            None => record.push((Cow::Owned(key), property.value.clone())),
        }
    }
    let (mut indexed, rest): (Vec<_>, Vec<_>) = record.into_iter().partition(|(k, _)| index_key(k).is_some());
    indexed.sort_by_key(|(k, _)| index_key(k));
    indexed.extend(rest);

    let block_ids: Vec<&str> = blocks.iter().map(id_of).collect();
    let mut headings = Vec::new();
    let mut links = Vec::new();
    let mut mentions = Vec::new();
    for block in blocks {
        if kind_of(block) == "heading" {
            let text = trim(&plain_text(block.get("html").and_then(V::as_str).unwrap_or(""))).to_owned();
            if !text.is_empty() {
                let level = block.get("level").cloned().unwrap_or(V::Null);
                headings.push(V::obj(vec![("blockId", V::s(id_of(block))), ("text", V::S(text)), ("level", level)]));
            }
        }
        let id = id_of(block);
        let texts: Vec<&str> = units.iter().filter(|u| u.block_id.as_deref() == Some(id) && u.text.contains("[[")).map(|u| u.text.as_str()).collect();
        links_in(block, &texts, note_path, page_id, &block_ids, &mut links, &mut mentions)?;
    }
    Ok(V::obj(vec![
        ("note", V::Null),
        ("pageId", V::s(page_id)),
        ("title", V::s(if title.is_empty() { "Untitled page" } else { title })),
        ("trail", V::A(Vec::new())),
        ("parentId", V::Null),
        ("level", V::int(0)),
        ("folder", V::B(false)),
        ("tags", V::A(page_tags(properties, blocks).into_iter().map(V::S).collect())),
        ("properties", V::O(indexed)),
        ("headings", V::A(headings)),
        ("blockIds", V::A(block_ids.iter().map(|id| V::s(*id)).collect())),
        ("links", V::A(links)),
        ("mentions", V::A(mentions)),
        ("embeds", V::A(Vec::new())),
        ("threads", V::obj(vec![("open", V::int(0)), ("resolved", V::int(0))])),
        ("features", V::A(Vec::new())),
        ("words", V::int(words as i64)),
    ]))
}

/// `stemOf`: a file's name without Noter's extensions.
pub fn stem_of(path: &str) -> String {
    let norm = path.replace('\\', "/");
    let base = norm.split('/').filter(|s| !s.is_empty()).last().unwrap_or("");
    let base = strip_suffixes_ci(base, &[".noter.html", ".noter.json"]);
    strip_suffixes_ci(base, &[".md", ".markdown", ".canvas"]).to_owned()
}
