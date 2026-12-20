//! What the workspace store keeps of a Noter note (`.noter.html`), made
//! from the document the reader normalised (`norm.rs`) without it ever
//! becoming a script object: `docUnits` and `outlineOf`
//! (src/shared/search.ts), `indexNote` (src/shared/workspaceindex.ts) with
//! `pageTags` (src/shared/tags.ts) and the items of boards, diagrams and
//! drawings (`blockItems`, `withoutItems`, src/shared/blockitems.ts).
//!
//! A port, function by function, for every block kind the reader keeps
//! (a project plan is never here: the reader declines it). It declines
//! ([`Bail`]) where TypeScript would read the note otherwise: a `file:`
//! link the URL parser might rewrite, an `&constructor;` in rich text
//! (`plainText` finds it on `Object.prototype`), a property key that
//! lower-cases to `__proto__`, characters newer than the Unicode tables
//! (`has_unassigned`): the store then reads the note in script. The pages'
//! dates are left to the Bun side (local days, `Date.parse`), as the
//! Markdown reader leaves them (`markdown/entry.rs`, whose link and tag
//! helpers this shares). The differential tests (src/bun/noteindex.test.ts)
//! hold the two to the same JSON.

use super::js::list;
use super::json::{write, write_str, J};
use super::Bail;
use crate::markdown::entry::{href_target, index_key, inline_tags_of_html, normalize_tag, stem_of, unescape_attr, Target, NOT_PROSE, TEXT_FIELDS, TEXT_KEYS};
use crate::markdown::js::{is_ws, js_re, trim};
use crate::markdown::rich::plain_text;
use rustc_hash::{FxHashMap as HashMap, FxHashSet as HashSet};
use std::borrow::Cow;

pub type R<T> = Result<T, Bail>;

/// One search unit: its page (by place in the note), block, kind and text.
pub struct Unit<'b> {
    pub page: usize,
    pub block_id: Option<&'b str>,
    pub kind: &'b str,
    pub text: Cow<'b, str>,
}

fn str_of<'b>(value: Option<&'b J<'_>>) -> &'b str {
    match value {
        Some(J::Str(s)) => s,
        _ => "",
    }
}

fn kind_of<'b>(block: &'b J<'_>) -> &'b str {
    str_of(block.get("kind"))
}

fn id_of<'b>(block: &'b J<'_>) -> &'b str {
    str_of(block.get("id"))
}

fn blocks_of<'b, 'a>(page: &'b J<'a>) -> &'b [J<'a>] {
    list(page.get("blocks"))
}

/// `plainText`, declined where JavaScript would find the entity on `Object.prototype`.
fn plain(html: &str) -> R<String> {
    if html.contains('&') && js_re!(r"&constructor;", i).is_match(html) {
        return Err(Bail);
    }
    Ok(plain_text(html))
}

/// Values a walk leaves out: the items of a block (`withoutItems`), by address.
type Skip = HashSet<usize>;

fn skipped(skip: Option<&Skip>, value: &J<'_>) -> bool {
    skip.is_some_and(|skip| skip.contains(&(value as *const J<'_> as usize)))
}

/* ------------------------------ units ------------------------------ */

/// `collectText`.
fn collect_text<'b>(value: &'b J<'_>, key: Option<&str>, out: &mut Vec<Cow<'b, str>>, depth: usize, skip: Option<&Skip>) -> R<()> {
    if depth > 12 {
        return Ok(());
    }
    match value {
        J::Str(s) => {
            let Some(key) = key else { return Ok(()) };
            if !TEXT_KEYS.contains(&key) {
                return Ok(());
            }
            let s: &'b str = s;
            if s.contains('<') || s.contains('&') {
                let text = plain(s)?;
                let trimmed = trim(&text);
                if !trimmed.is_empty() {
                    out.push(Cow::Owned(if trimmed.len() == text.len() { text } else { trimmed.to_owned() }));
                }
            } else {
                let trimmed = trim(s);
                if !trimmed.is_empty() {
                    out.push(Cow::Borrowed(trimmed));
                }
            }
        }
        J::Arr(items) => {
            for item in items {
                if !skipped(skip, item) {
                    collect_text(item, key, out, depth + 1, skip)?;
                }
            }
        }
        J::Obj(fields) => {
            for (name, inner) in fields {
                if name == "src" || name == "id" {
                    continue;
                }
                collect_text(inner, Some(name), out, depth + 1, skip)?;
            }
        }
        _ => {}
    }
    Ok(())
}

/// `valueTexts` (with `skip`: of the value without its items).
fn value_texts<'b>(value: &'b J<'_>, skip: Option<&Skip>) -> R<Vec<Cow<'b, str>>> {
    let mut out = Vec::new();
    collect_text(value, None, &mut out, 0, skip)?;
    Ok(out)
}

/// `blockTexts`.
fn block_texts<'b>(block: &'b J<'_>) -> R<Vec<Cow<'b, str>>> {
    match kind_of(block) {
        "image" => Ok(match block.get("alt") {
            Some(J::Str(alt)) if !alt.is_empty() => vec![Cow::Borrowed(&**alt)],
            Some(J::Str(_)) | None | Some(J::Null) => Vec::new(),
            // `[block.alt].filter(Boolean)` would keep any other truthy value as it is.
            Some(_) => return Err(Bail),
        }),
        "contents" | "divider" => Ok(Vec::new()),
        _ => value_texts(block, None),
    }
}

/// `docUnits`.
pub fn doc_units<'b>(pages: &'b [J<'_>]) -> R<Vec<Unit<'b>>> {
    let mut units = Vec::new();
    for (at, page) in pages.iter().enumerate() {
        let title = str_of(page.get("title"));
        if !trim(title).is_empty() {
            units.push(Unit { page: at, block_id: None, kind: "title", text: Cow::Borrowed(title) });
        }
        for block in blocks_of(page) {
            let (id, kind) = (id_of(block), kind_of(block));
            for text in block_texts(block)? {
                units.push(Unit { page: at, block_id: Some(id), kind, text });
            }
        }
        for thread in list(page.get("threads")) {
            let anchor = str_of(thread.get("anchor").and_then(|a| a.get("blockId")));
            for comment in list(thread.get("comments")) {
                let text = trim(str_of(comment.get("text")));
                if !text.is_empty() {
                    units.push(Unit { page: at, block_id: (!anchor.is_empty()).then_some(anchor), kind: "comment", text: Cow::Borrowed(text) });
                }
            }
        }
        for comment in list(page.get("comments")) {
            let text = trim(str_of(comment.get("text")));
            if !text.is_empty() {
                units.push(Unit { page: at, block_id: None, kind: "comment", text: Cow::Borrowed(text) });
            }
        }
    }
    Ok(units)
}

/* ------------------------------ tags ------------------------------ */

fn block_tags(value: &J<'_>, key: Option<&str>, out: &mut Vec<String>) -> R<()> {
    match value {
        J::Str(s) => {
            if key.is_some_and(|k| TEXT_FIELDS.contains(&k)) {
                if s.contains('&') && js_re!(r"&constructor;", i).is_match(s) {
                    return Err(Bail);
                }
                inline_tags_of_html(s, out);
            }
        }
        J::Arr(items) => {
            for item in items {
                block_tags(item, key, out)?;
            }
        }
        J::Obj(fields) => {
            for (name, inner) in fields {
                if name != "id" && name != "src" {
                    block_tags(inner, Some(name), out)?;
                }
            }
        }
        _ => {}
    }
    Ok(())
}

/// `pageTags`.
fn page_tags(page: &J<'_>) -> R<Vec<String>> {
    let mut raw: Vec<String> = Vec::new();
    if let Some(property) = list(page.get("properties")).iter().find(|p| str_of(p.get("key")).to_lowercase() == "tags") {
        match property.get("value") {
            Some(J::Arr(items)) => {
                for item in items {
                    // `normalizeTag` of anything but text throws in script.
                    let J::Str(s) = item else { return Err(Bail) };
                    raw.push(s.to_string());
                }
            }
            Some(J::Str(s)) => raw.extend(s.split(|c: char| c == ',' || is_ws(c)).map(str::to_owned)),
            _ => {}
        }
    }
    for block in blocks_of(page) {
        if !NOT_PROSE.contains(&kind_of(block)) {
            block_tags(block, None, &mut raw)?;
        }
    }
    let mut seen: HashSet<String> = HashSet::default();
    let mut out = Vec::new();
    for entry in raw {
        let tag = normalize_tag(&entry);
        if tag.is_empty() || !seen.insert(tag.to_lowercase()) {
            continue;
        }
        out.push(tag);
    }
    Ok(out)
}

/* ------------------------------ items ------------------------------ */

/// One item of a block (`BlockItem`): its id, its value and its words.
struct Item<'b> {
    id: &'b str,
    value: &'b J<'b>,
    texts: Vec<Cow<'b, str>>,
}

/// An Excalidraw element's words (`canvasElementTexts`).
fn canvas_texts<'b>(element: &'b J<'_>) -> Vec<Cow<'b, str>> {
    let mut out = Vec::new();
    let kind = element.get("type");
    let text = match kind.and_then(J::as_str) {
        Some("text") => match element.get("originalText") {
            None | Some(J::Null) => element.get("text"),
            other => other,
        },
        Some("frame") | Some("magicframe") => element.get("name"),
        _ => None,
    };
    if let Some(J::Str(text)) = text {
        if !trim(text).is_empty() {
            out.push(Cow::Borrowed(trim(text)));
        }
    }
    if let Some(J::Str(link)) = element.get("link") {
        if !trim(link).is_empty() {
            out.push(Cow::Borrowed(trim(link)));
        }
    }
    out
}

/// The array a block's items are in, by kind.
fn item_list<'b, 'a>(block: &'b J<'a>) -> &'b [J<'a>] {
    match kind_of(block) {
        "board" => list(block.get("cards")),
        "diagram" => list(block.get("diagram").and_then(|d| d.get("elements"))),
        "canvas" => list(block.get("scene").and_then(|s| s.get("elements"))),
        _ => &[],
    }
}

/// `blockItems`, and what `withoutItems` takes out of the block (by address).
fn block_items<'b>(block: &'b J<'b>) -> R<(Vec<Item<'b>>, Skip)> {
    let mut items = Vec::new();
    let elements = item_list(block);
    match kind_of(block) {
        "project" => return Err(Bail),
        "board" => {
            for card in elements {
                items.push(Item { id: id_str(card)?, value: card, texts: value_texts(card, None)? });
            }
            // `{ ...block, cards: [] }`: every card goes.
            let skip = elements.iter().map(|card| card as *const J<'_> as usize).collect();
            return Ok((items, skip));
        }
        "diagram" => {
            for element in elements {
                if str_of(element.get("kind")) == "link" && trim(str_of(element.get("label"))).is_empty() {
                    continue;
                }
                items.push(Item { id: id_str(element)?, value: element, texts: value_texts(element, None)? });
            }
        }
        "canvas" => {
            for element in elements {
                let J::Obj(_) = element else { continue };
                let Some(J::Str(id)) = element.get("id") else { continue };
                if matches!(element.get("isDeleted"), Some(J::Bool(true))) {
                    continue;
                }
                let texts = canvas_texts(element);
                if !texts.is_empty() {
                    items.push(Item { id, value: element, texts });
                }
            }
        }
        _ => return Ok((items, Skip::default())),
    }
    // `elements.filter(e => !kept.has(e.id))`: every element with an item's id goes.
    let kept: HashSet<&str> = items.iter().map(|item| item.id).collect();
    let skip = elements
        .iter()
        .filter(|element| matches!(element, J::Obj(_)) && matches!(element.get("id"), Some(J::Str(id)) if kept.contains(&**id)))
        .map(|element| element as *const J<'_> as usize)
        .collect();
    Ok((items, skip))
}

/// An item's id: text in a normalised note (anything else is not this port's to guess).
fn id_str<'b>(value: &'b J<'_>) -> R<&'b str> {
    match value.get("id") {
        Some(J::Str(id)) => Ok(id),
        _ => Err(Bail),
    }
}

/// `featureName(block) || featureNoun(block)`.
fn feature_title<'b>(block: &'b J<'_>) -> &'b str {
    let (name, noun) = match kind_of(block) {
        "board" => (str_of(block.get("title")), "Board"),
        "diagram" => (str_of(block.get("caption")), "Diagram"),
        _ => (str_of(block.get("caption")), "Drawing"),
    };
    match trim(name) {
        "" => noun,
        name => name,
    }
}

/* ------------------------------ links ------------------------------ */

struct Link {
    to: Target,
    block_id: String,
    text: String,
    item: Option<String>,
}

/// `markupStrings` (without the items in `skip`).
fn markup_strings<'b>(value: &'b J<'_>, out: &mut Vec<&'b str>, skip: Option<&Skip>) {
    match value {
        J::Str(s) => {
            if s.contains("href") {
                out.push(s);
            }
        }
        J::Arr(items) => {
            for item in items {
                if !skipped(skip, item) {
                    markup_strings(item, out, skip);
                }
            }
        }
        J::Obj(fields) => {
            for (key, inner) in fields {
                if key != "src" {
                    markup_strings(inner, out, skip);
                }
            }
        }
        _ => {}
    }
}

/// `PLAIN_MENTION` (`/(^|[\s(\["'])@([^\s@][^@\n]{0,59})/gu`) over `text`: each match's group 2.
fn plain_mention_matches(text: &str, out: &mut Vec<String>) {
    let chars: Vec<char> = text.chars().collect();
    let mut at = 0;
    while at < chars.len() {
        let start = if at == 0 && chars[0] == '@' {
            Some(1)
        } else if (is_ws(chars[at]) || matches!(chars[at], '(' | '[' | '"' | '\'')) && chars.get(at + 1) == Some(&'@') {
            Some(at + 2)
        } else {
            None
        };
        let Some(start) = start.filter(|&s| chars.get(s).is_some_and(|&c| !is_ws(c) && c != '@')) else {
            at += 1;
            continue;
        };
        let mut end = start + 1;
        while end < chars.len() && end - start - 1 < 59 && chars[end] != '@' && chars[end] != '\n' {
            end += 1;
        }
        out.push(chars[start..end].iter().collect());
        at = end;
    }
}

/// `linksIn`: the links and mentions in `value`'s markup and `[[…]]` in `texts`, for one block (and item).
#[allow(clippy::too_many_arguments)]
fn links_in(value: &J<'_>, texts: &[&str], block_id: &str, page_id: &str, note_path: &str, block_page: &dyn Fn(&str) -> Option<String>, item: Option<&str>, skip: Option<&Skip>, links: &mut Vec<Link>, mentions: &mut Vec<Link>) -> R<()> {
    let first_mention = mentions.len();
    let mut strings = Vec::new();
    markup_strings(value, &mut strings, skip);
    let anchor = js_re!(r"<a\b([^>]*)>([\s\S]*?)<\/a>", i);
    let make = |to: Target, text: String| Link { to, block_id: block_id.to_owned(), text, item: item.map(str::to_owned) };
    for text in strings {
        for caps in anchor.captures_iter(text) {
            let attrs = caps.get(1).map_or("", |m| m.as_str());
            let Some(href) = js_re!(r#"\bhref="([^"]*)""#, i).captures(attrs).map(|c| c.get(1).unwrap().as_str()) else { continue };
            if href.is_empty() {
                continue;
            }
            let Some(to) = href_target(&unescape_attr(href), note_path, block_page)? else { continue };
            if matches!(&to, Target::Page(id) if id == page_id) {
                continue;
            }
            let label = trim(&plain(caps.get(2).map_or("", |m| m.as_str()))?).to_owned();
            let mention = js_re!(r#"\bclass="(?:[^"]*\s)?mention(?:\s[^"]*)?""#).is_match(attrs) || label.starts_with('@');
            if mention {
                mentions.push(make(to, label));
            } else {
                links.push(make(to, label));
            }
        }
    }
    let wiki_text = js_re!(r"\[\[([^\[\]|\n]+)(?:\|([^\[\]\n]*))?\]\]");
    for text in texts {
        if !text.contains("[[") {
            continue;
        }
        for caps in wiki_text.captures_iter(text) {
            if let Some(to) = Target::wiki(&caps[1]) {
                links.push(make(to, caps[0].to_owned()));
            }
        }
    }
    if item.is_some() {
        let made: Vec<String> = mentions[first_mention..]
            .iter()
            .map(|link| trim(link.text.strip_prefix('@').unwrap_or(&link.text)).to_lowercase())
            .filter(|label| !label.is_empty())
            .collect();
        let mut found = Vec::new();
        for text in texts {
            if text.contains('@') {
                plain_mention_matches(text, &mut found);
            }
        }
        for rest in found {
            let rest = trim(&rest);
            if rest.is_empty() {
                continue;
            }
            let lower = rest.to_lowercase();
            if made.iter().any(|label| lower.starts_with(label.as_str())) {
                continue;
            }
            mentions.push(make(Target::Mention(rest.to_owned()), format!("@{rest}")));
        }
    }
    Ok(())
}

/* ------------------------------ writing ------------------------------ */

fn write_target(out: &mut String, to: &Target) {
    match to {
        Target::Page(id) => {
            out.push_str("{\"kind\":\"page\",\"pageId\":");
            write_str(out, id);
        }
        Target::File(path, page) => {
            out.push_str("{\"kind\":\"file\",\"path\":");
            write_str(out, path);
            if let Some(page) = page {
                out.push_str(",\"pageId\":");
                write_str(out, page);
            }
        }
        Target::Wiki(note, page) => {
            out.push_str("{\"kind\":\"wiki\"");
            if let Some(note) = note {
                out.push_str(",\"note\":");
                write_str(out, note);
            }
            out.push_str(",\"page\":");
            write_str(out, page);
        }
        Target::Mention(text) => {
            out.push_str("{\"kind\":\"mention\",\"text\":");
            write_str(out, text);
        }
    }
    out.push('}');
}

fn write_links(out: &mut String, links: &[Link]) {
    out.push('[');
    for (i, link) in links.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"to\":");
        write_target(out, &link.to);
        out.push_str(",\"blockId\":");
        write_str(out, &link.block_id);
        out.push_str(",\"text\":");
        write_str(out, &link.text);
        if let Some(item) = &link.item {
            out.push_str(",\"item\":");
            write_str(out, item);
        }
        out.push('}');
    }
    out.push(']');
}

fn write_strs<S: AsRef<str>>(out: &mut String, items: impl IntoIterator<Item = S>) {
    out.push('[');
    for (i, item) in items.into_iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        write_str(out, item.as_ref());
    }
    out.push(']');
}

/* ------------------------------ the entry ------------------------------ */

/// A page's `properties` record: keys lower-cased, the last value of a key
/// in its first place, keys that are array indices first, ascending.
fn write_properties(out: &mut String, page: &J<'_>) -> R<()> {
    let mut record: Vec<(String, &J<'_>)> = Vec::new();
    for property in list(page.get("properties")) {
        let key = str_of(property.get("key")).to_lowercase();
        if key == "__proto__" {
            return Err(Bail);
        }
        let value = property.get("value").ok_or(Bail)?;
        match record.iter_mut().find(|(k, _)| *k == key) {
            Some(slot) => slot.1 = value,
            None => record.push((key, value)),
        }
    }
    let (mut indexed, rest): (Vec<_>, Vec<_>) = record.into_iter().partition(|(k, _)| index_key(k).is_some());
    indexed.sort_by_key(|(k, _)| index_key(k));
    out.push('{');
    for (i, (key, value)) in indexed.iter().chain(rest.iter()).enumerate() {
        if i > 0 {
            out.push(',');
        }
        write_str(out, key);
        out.push(':');
        write(out, value);
    }
    out.push('}');
    Ok(())
}

/// A whole number from a normalised field (a page's or a heading's level).
fn whole(value: Option<&J<'_>>) -> R<f64> {
    match value {
        Some(J::Num(n)) if n.fract() == 0.0 && *n >= 0.0 && *n < 1e9 => Ok(*n),
        _ => Err(Bail),
    }
}

/// What the store keeps of a note: `{"outline":…,"units":[…],"title":…,"pages":[…]}`
/// (the units only with `units_in_json`; the pages without their dates and
/// with `note: null`, for the Bun side to fill), and its units.
pub fn index_doc<'b>(doc: &'b J<'b>, path: &str, units_in_json: bool) -> R<(String, Vec<Unit<'b>>)> {
    let pages = list(doc.get("pages"));
    let units = doc_units(pages)?;

    // Words per page id, and the `[[…]]` texts per block id, from the units.
    let mut words: HashMap<&str, usize> = HashMap::default();
    let mut plain_by_block: HashMap<&str, Vec<&str>> = HashMap::default();
    let mut scratch = Vec::with_capacity(64);
    for unit in &units {
        let page_id = id_of(&pages[unit.page]);
        if unit.kind != "comment" {
            let mut count = 0;
            crate::each_word(&unit.text, &mut scratch, |_| count += 1);
            *words.entry(page_id).or_default() += count;
        }
        if let Some(block) = unit.block_id.filter(|id| !id.is_empty()) {
            if unit.text.contains("[[") {
                plain_by_block.entry(block).or_default().push(&unit.text);
            }
        }
    }
    let mut block_pages: HashMap<&str, &str> = HashMap::default();
    for page in pages {
        for block in blocks_of(page) {
            block_pages.insert(id_of(block), id_of(page));
        }
    }
    let block_page = |id: &str| block_pages.get(id).map(|page| (*page).to_owned());

    let mut out = String::with_capacity(4096);
    out.push_str("{\"outline\":{\"title\":");
    write_str(&mut out, str_of(doc.get("title")));
    out.push_str(",\"pages\":[");
    for (i, page) in pages.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"id\":");
        write_str(&mut out, id_of(page));
        out.push_str(",\"title\":");
        write_str(&mut out, str_of(page.get("title")));
        out.push_str(",\"level\":");
        write(&mut out, page.get("level").ok_or(Bail)?);
        out.push('}');
    }
    out.push_str("]},\"units\":[");
    if units_in_json {
        for (i, unit) in units.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str("{\"pageId\":");
            write_str(&mut out, id_of(&pages[unit.page]));
            out.push_str(",\"blockId\":");
            match unit.block_id {
                Some(id) => write_str(&mut out, id),
                None => out.push_str("null"),
            }
            out.push_str(",\"kind\":");
            write_str(&mut out, unit.kind);
            out.push_str(",\"text\":");
            write_str(&mut out, &unit.text);
            out.push('}');
        }
    }
    out.push_str("],\"title\":");
    let note_title = match trim(str_of(doc.get("title"))) {
        "" => match stem_of(path) {
            stem if stem.is_empty() => "Untitled note".to_owned(),
            stem => stem,
        },
        title => title.to_owned(),
    };
    write_str(&mut out, &note_title);
    out.push_str(",\"pages\":[");

    let mut trail: Vec<(&str, &str)> = Vec::new();
    for (i, page) in pages.iter().enumerate() {
        let page_id = id_of(page);
        let level = whole(page.get("level"))?;
        let depth = level as usize;
        if depth > trail.len() {
            // A level past the one above: TypeScript would read a hole in its trail.
            return Err(Bail);
        }
        trail.truncate(depth);
        let title = match str_of(page.get("title")) {
            "" => "Untitled page",
            title => title,
        };
        if i > 0 {
            out.push(',');
        }
        out.push_str("{\"note\":null,\"pageId\":");
        write_str(&mut out, page_id);
        out.push_str(",\"title\":");
        write_str(&mut out, title);
        out.push_str(",\"trail\":");
        write_strs(&mut out, trail.iter().map(|(_, title)| *title));
        out.push_str(",\"parentId\":");
        match trail.last() {
            Some((id, _)) => write_str(&mut out, id),
            None => out.push_str("null"),
        }
        out.push_str(",\"level\":");
        write(&mut out, &J::Num(level));
        out.push_str(",\"folder\":");
        out.push_str(if str_of(page.get("folderKind")).is_empty() { "false" } else { "true" });
        out.push_str(",\"tags\":");
        write_strs(&mut out, page_tags(page)?);
        out.push_str(",\"properties\":");
        write_properties(&mut out, page)?;

        // `readBlocks`.
        let mut headings = String::from("[");
        let mut links = Vec::new();
        let mut mentions = Vec::new();
        let mut embeds = Vec::new();
        let mut features = String::from("[");
        for block in blocks_of(page) {
            let (block_id, kind) = (id_of(block), kind_of(block));
            if kind == "heading" {
                let text = plain(str_of(block.get("html")))?;
                let text = trim(&text);
                if !text.is_empty() {
                    if headings.len() > 1 {
                        headings.push(',');
                    }
                    headings.push_str("{\"blockId\":");
                    write_str(&mut headings, block_id);
                    headings.push_str(",\"text\":");
                    write_str(&mut headings, text);
                    headings.push_str(",\"level\":");
                    write(&mut headings, block.get("level").ok_or(Bail)?);
                    headings.push('}');
                }
            }
            if kind == "embed" {
                let from_block = match block.get("blockId") {
                    Some(J::Str(id)) if !id.is_empty() => block_pages.get(&**id).copied(),
                    Some(J::Str(_)) | Some(J::Null) | None => None,
                    Some(_) => return Err(Bail),
                };
                let to = match from_block {
                    Some(to) => Some(to),
                    None => match block.get("pageId") {
                        Some(J::Str(id)) => Some(&**id),
                        Some(J::Null) | None => None,
                        Some(_) => return Err(Bail),
                    },
                };
                if let Some(to) = to.filter(|to| !to.is_empty() && *to != page_id) {
                    let title = pages.iter().find(|other| id_of(other) == to).map_or("", |other| str_of(other.get("title")));
                    embeds.push(Link { to: Target::Page(to.to_owned()), block_id: block_id.to_owned(), text: title.to_owned(), item: None });
                }
                continue;
            }
            let (items, skip) = block_items(block)?;
            if matches!(kind, "board" | "diagram" | "canvas") {
                if features.len() > 1 {
                    features.push(',');
                }
                features.push_str("{\"blockId\":");
                write_str(&mut features, block_id);
                features.push_str(",\"kind\":");
                write_str(&mut features, kind);
                features.push_str(",\"title\":");
                write_str(&mut features, feature_title(block));
                features.push_str(",\"items\":");
                features.push_str(&items.len().to_string());
                features.push('}');
            }
            if items.is_empty() {
                let texts = plain_by_block.get(block_id).map_or(&[][..], |texts| &texts[..]);
                links_in(block, texts, block_id, page_id, path, &block_page, None, None, &mut links, &mut mentions)?;
            } else {
                // Each item's links, then the rest of the block's, links and mentions apart.
                let mut parts = Vec::with_capacity(items.len() + 1);
                for item in &items {
                    let texts: Vec<&str> = item.texts.iter().map(|t| &**t).collect();
                    let (mut l, mut m) = (Vec::new(), Vec::new());
                    links_in(item.value, &texts, block_id, page_id, path, &block_page, Some(item.id), None, &mut l, &mut m)?;
                    parts.push((l, m));
                }
                let rest = value_texts(block, Some(&skip))?;
                let texts: Vec<&str> = rest.iter().map(|t| &**t).collect();
                let (mut l, mut m) = (Vec::new(), Vec::new());
                links_in(block, &texts, block_id, page_id, path, &block_page, None, Some(&skip), &mut l, &mut m)?;
                parts.push((l, m));
                for (l, m) in parts {
                    links.extend(l);
                    mentions.extend(m);
                }
            }
        }
        headings.push(']');
        features.push(']');
        out.push_str(",\"headings\":");
        out.push_str(&headings);
        out.push_str(",\"blockIds\":");
        write_strs(&mut out, blocks_of(page).iter().map(id_of));
        out.push_str(",\"links\":");
        write_links(&mut out, &links);
        out.push_str(",\"mentions\":");
        write_links(&mut out, &mentions);
        out.push_str(",\"embeds\":");
        write_links(&mut out, &embeds);
        let (mut open, mut resolved) = (0, 0);
        for thread in list(page.get("threads")) {
            if !list(thread.get("comments")).is_empty() {
                if thread.get("resolved").is_some_and(J::truthy) {
                    resolved += 1;
                } else {
                    open += 1;
                }
            }
        }
        out.push_str(&format!(",\"threads\":{{\"open\":{open},\"resolved\":{resolved}}},\"features\":"));
        out.push_str(&features);
        out.push_str(",\"words\":");
        out.push_str(&words.get(page_id).copied().unwrap_or(0).to_string());
        out.push('}');
        trail.push((page_id, title));
    }
    out.push_str("]}");
    // Characters newer than the Unicode tables: lower-casing and words would not be JavaScript's.
    if crate::searchstore::has_unassigned(&out) || units.iter().any(|unit| crate::searchstore::has_unassigned(&unit.text)) {
        return Err(Bail);
    }
    Ok((out, units))
}

/// A note file's text read and indexed: `index_doc`'s JSON and units, with `each` given
/// every unit (page id, block id, kind, text) in order. Declines as the reader does, and
/// where a note reads as null (the script's to say what that is).
pub fn index_source(source: &str, path: &str, units_in_json: bool, mut each: impl FnMut(&str, Option<&str>, &str, &str)) -> R<String> {
    let text = super::doc_text(source).ok_or(Bail)?;
    let raw = super::json::parse(text)?;
    let doc = super::norm::normalize_doc(&raw)?.ok_or(Bail)?;
    let (json, units) = index_doc(&doc, path, units_in_json)?;
    let pages = list(doc.get("pages"));
    for unit in &units {
        each(id_of(&pages[unit.page]), unit.block_id, unit.kind, &unit.text);
    }
    Ok(json)
}
