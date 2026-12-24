//! The Word reader: a Word document (.docx) as blocks.
//!
//! The same reader, step for step: styles (headings, quotes, lists and run
//! looks, with what each style inherits), numbering (bulleted or
//! numbered), relationships (links, pictures), paragraphs, runs, fields,
//! hyperlinks, content controls, tables with merged cells, and pictures
//! out of word/media. Text is built in UTF-16, as the script builds it.

use crate::budget::{too_big, Budget};
use crate::importcommon::{heading_html, picture_block, picture_type, plural, Block, Comment, InlineBuilder, Out, RunStyle, Thread};
use crate::importtable::{Cells, Table};
use crate::js::{self, Fallible};
use crate::limits::COLUMNS;
use crate::xml::{self, child, children, Element};
use crate::zip;
use rayon::prelude::*;
use rustc_hash::{FxHashMap as HashMap, FxHashSet as HashSet};
use std::borrow::Cow;

#[derive(Clone, Default)]
struct StyleInfo {
    heading: u8,
    quote: bool,
    num_id: String,
    ilvl: f64,
    run: RunStyle,
    based_on: String,
}

struct Rel {
    target: String,
    external: bool,
}

impl Rel {
    /// The part of the file it points at.
    fn part(&self) -> String {
        match self.target.strip_prefix('/') {
            Some(rest) => rest.to_string(),
            None => format!("word/{}", self.target.strip_prefix("./").unwrap_or(&self.target)),
        }
    }
}

struct Context<'p> {
    styles: HashMap<String, StyleInfo>,
    /// numId → its levels: level (a number, as a Map key) → ordered or not.
    numbering: HashMap<String, usize>,
    levels: Vec<HashMap<u64, &'static str>>,
    rels: HashMap<String, Rel>,
    /// The pictures the document may show, by their part.
    media: HashMap<String, Cow<'p, [u8]>>,
    skipped_pictures: usize,
    /// What the file may still become (a picture or a note may be shown many times), and its tables.
    budget: &'p Budget,
    room: Cells,
    told: Vec<String>,
    /// Footnotes and endnotes by id ("f2", "e1"), as rich text; and those cited, in the order the text cites them.
    notes: HashMap<String, String>,
    cited: Vec<String>,
    /// Review comments: the thread each one that starts one is (a reply's place is its thread's),
    /// the ranges being read, and the threads that have their words.
    thread_of: HashMap<String, usize>,
    ranges: Vec<(String, usize)>,
    anchored: Vec<bool>,
}

impl Context<'_> {
    /// A comment's range starts or ends here.
    fn comment_mark(&mut self, node: Element) {
        let id = node.attr("id").unwrap_or("");
        if node.name() == "commentRangeEnd" {
            self.ranges.retain(|(open, _)| open != id);
        } else if let Some(&thread) = self.thread_of.get(id) {
            if !self.anchored[thread] && !self.ranges.iter().any(|(_, open)| *open == thread) {
                self.ranges.push((id.to_string(), thread));
            }
        }
    }

    /// Text was read inside the open ranges.
    fn comments_have_words(&mut self) {
        for (_, thread) in &self.ranges {
            self.anchored[*thread] = true;
        }
    }

    /// A paragraph ends. A thread is about words of one paragraph in Noter: the first its range has any in.
    fn end_of_paragraph(&mut self) {
        let anchored = &self.anchored;
        self.ranges.retain(|(_, thread)| !anchored[*thread]);
    }
}

/// A comment's text: a line for each paragraph, its bold and italics as Noter writes them.
fn comment_text(comment: Element) -> String {
    fn runs(element: Element, out: &mut Vec<(String, &'static str)>) {
        for node in element.children() {
            if node.name() != "r" {
                if !matches!(node.name(), "del" | "pPr") {
                    runs(node, out);
                }
                continue;
            }
            let look = run_style_of(node.child("rPr"));
            let mark = if look.bold == Some(true) { "**" } else if look.italic == Some(true) { "*" } else { "" };
            let mut text = String::new();
            for part in node.children() {
                match part.name() {
                    "t" => text.push_str(part.text()),
                    "tab" => text.push(' '),
                    "br" | "cr" => text.push('\n'),
                    "noBreakHyphen" => text.push('-'),
                    _ => {}
                }
            }
            match out.last_mut() {
                Some((last, same)) if *same == mark => last.push_str(&text),
                _ => out.push((text, mark)),
            }
        }
    }
    let mut paragraphs = Vec::new();
    descendants(comment, "p", &mut paragraphs);
    let lines: Vec<String> = paragraphs
        .into_iter()
        .map(|p| {
            let mut found = Vec::new();
            runs(p, &mut found);
            found
                .iter()
                .map(|(text, mark)| {
                    let word = text.trim();
                    // The marks hold only around words of one line without a mark of their own.
                    if mark.is_empty() || word.is_empty() || word.contains(['*', '\n']) {
                        return text.clone();
                    }
                    text.replacen(word, &format!("{mark}{word}{mark}"), 1)
                })
                .collect::<String>()
        })
        .collect();
    lines.join("\n").trim().to_string()
}

/// word/comments.xml and commentsExtended.xml (who answers whom, what is done): the threads, and the
/// thread each comment that starts one is.
fn read_comments(root: Element, extended: Option<Element>) -> (Vec<Thread>, HashMap<String, usize>) {
    // A comment is named there by its last paragraph.
    let more: HashMap<&str, (&str, bool)> = children(extended, "commentEx").map(|entry| (entry.attr("paraId").unwrap_or(""), (entry.attr("paraIdParent").unwrap_or(""), matches!(entry.attr("done"), Some("1" | "true"))))).collect();
    let mut threads: Vec<Thread> = Vec::new();
    let mut thread_of: HashMap<String, usize> = HashMap::default();
    let mut by_paragraph: HashMap<&str, usize> = HashMap::default();
    let comments: Vec<(Element, &str)> = root
        .children_named("comment")
        .map(|comment| {
            let mut paragraphs = Vec::new();
            descendants(comment, "p", &mut paragraphs);
            (comment, paragraphs.last().and_then(|p| p.attr("paraId")).unwrap_or(""))
        })
        .collect();
    // Those that start a thread first: a reply may come before what it answers.
    for answers in [false, true] {
        for (comment, paragraph) in &comments {
            let (parent, done) = more.get(paragraph).copied().unwrap_or(("", false));
            let known = comments.iter().any(|(_, other)| !parent.is_empty() && *other == parent);
            if known != answers {
                continue;
            }
            let read = Comment {
                author: js::trim(comment.attr("author").unwrap_or("")).to_string(),
                at: comment.attr("date").filter(|date| date.len() >= 16 && date.as_bytes()[10] == b'T').unwrap_or("").to_string(),
                text: comment_text(*comment),
            };
            let thread = match by_paragraph.get(parent).filter(|_| answers) {
                Some(&thread) => thread,
                None => {
                    threads.push(Thread { comments: Vec::new(), resolved: done });
                    thread_of.insert(comment.attr("id").unwrap_or("").to_string(), threads.len() - 1);
                    threads.len() - 1
                }
            };
            threads[thread].comments.push(read);
            if !paragraph.is_empty() {
                by_paragraph.insert(paragraph, thread);
            }
        }
    }
    (threads, thread_of)
}

fn key(value: f64) -> u64 {
    if value.is_nan() {
        u64::MAX
    } else {
        (value + 0.0).to_bits()
    }
}

/// `Number(x) || 0`
fn number_or_zero(text: &str) -> f64 {
    let value = js::to_number(text);
    if value.is_nan() || value == 0.0 {
        0.0
    } else {
        value
    }
}

/// A part's XML, or None when it is missing, empty or not XML at all; a
/// part only the script reads exactly (see js::FALLBACK), or one past a
/// limit, is an error.
fn parse(source: Option<&str>) -> Fallible<Option<xml::Doc<'_>>> {
    let Some(source) = source.filter(|s| !s.is_empty()) else { return Ok(None) };
    match xml::parse(source) {
        Ok(doc) => Ok(Some(doc)),
        Err(e) if e == js::FALLBACK || e == xml::TOO_DEEP || e == too_big() => Err(e),
        Err(_) => Ok(None),
    }
}

/// `on(element)`: a toggle's value, None when the element is not there.
fn on(element: Option<Element>) -> Option<bool> {
    let element = element?;
    let value = element.attr("val").unwrap_or("true").to_lowercase();
    Some(!matches!(value.as_str(), "0" | "false" | "none" | "off"))
}

fn run_style_of(r_pr: Option<Element>) -> RunStyle {
    let Some(r_pr) = r_pr else { return RunStyle::default() };
    RunStyle {
        bold: on(r_pr.child("b")),
        italic: on(r_pr.child("i")),
        underline: on(r_pr.child("u")),
        strike: on(r_pr.child("strike")).or_else(|| on(r_pr.child("dstrike"))),
        href: None,
        threads: Vec::new(),
    }
}

/// "heading 2" is 2, "Title" is 1, deeper than 3 is 3, anything else 0.
fn heading_from_name(name: &str) -> u8 {
    let lower = name.to_lowercase();
    let mut collapsed = String::with_capacity(lower.len());
    let mut space = false;
    for c in lower.chars() {
        if js::is_js_space(c) {
            space = true;
            continue;
        }
        if space && !collapsed.is_empty() {
            collapsed.push(' ');
        }
        space = false;
        collapsed.push(c);
    }
    if collapsed == "title" {
        return 1;
    }
    // /^heading ?(\d)$/
    let Some(rest) = collapsed.strip_prefix("heading") else { return 0 };
    let rest = rest.strip_prefix(' ').unwrap_or(rest);
    match rest.as_bytes() {
        [d] if d.is_ascii_digit() => (d - b'0').clamp(1, 3),
        _ => 0,
    }
}

fn contains_quote(name: &str) -> bool {
    name.as_bytes().windows(5).any(|w| w.eq_ignore_ascii_case(b"quote"))
}

fn read_styles(root: Option<Element>) -> HashMap<String, StyleInfo> {
    let mut styles: HashMap<String, StyleInfo> = HashMap::default();
    for style in children(root, "style") {
        let id = style.attr("styleId").unwrap_or("");
        if id.is_empty() {
            continue;
        }
        let name = style.child("name").and_then(|n| n.attr("val")).unwrap_or(id);
        let p_pr = style.child("pPr");
        let num_pr = child(p_pr, "numPr");
        // id.replace(/(\d)$/, " $1")
        let spaced = match id.as_bytes().last() {
            Some(d) if d.is_ascii_digit() => format!("{} {}", &id[..id.len() - 1], *d as char),
            _ => id.to_string(),
        };
        let mut level = heading_from_name(name);
        if level == 0 {
            level = heading_from_name(&spaced);
        }
        if level == 0 {
            if let Some(outline) = child(p_pr, "outlineLvl").and_then(|o| o.attr("val")) {
                if outline.len() == 1 && outline.as_bytes()[0].is_ascii_digit() && outline.as_bytes()[0] < b'9' {
                    level = (outline.as_bytes()[0] - b'0' + 1).min(3);
                }
            }
        }
        styles.insert(
            id.to_string(),
            StyleInfo {
                heading: level,
                quote: contains_quote(name),
                num_id: child(num_pr, "numId").and_then(|n| n.attr("val")).unwrap_or("").to_string(),
                ilvl: number_or_zero(child(num_pr, "ilvl").and_then(|n| n.attr("val")).unwrap_or("0")),
                run: run_style_of(style.child("rPr")),
                based_on: style.child("basedOn").and_then(|b| b.attr("val")).unwrap_or("").to_string(),
            },
        );
    }
    styles
}

/// A style with what it inherits filled in.
fn resolve_style(ctx: &Context, id: &str) -> Option<StyleInfo> {
    let mut style = ctx.styles.get(id)?;
    let mut seen = vec![id];
    let mut merged = style.clone();
    while !style.based_on.is_empty() && !seen.contains(&style.based_on.as_str()) {
        seen.push(&style.based_on);
        let Some(parent) = ctx.styles.get(&style.based_on) else { break };
        merged = StyleInfo {
            heading: if merged.heading != 0 { merged.heading } else { parent.heading },
            quote: merged.quote || parent.quote,
            num_id: if merged.num_id.is_empty() { parent.num_id.clone() } else { merged.num_id.clone() },
            ilvl: if merged.num_id.is_empty() { parent.ilvl } else { merged.ilvl },
            run: parent.run.merged(&merged.run),
            based_on: String::new(),
        };
        style = parent;
    }
    Some(merged)
}

fn read_numbering(root: Option<Element>) -> (HashMap<String, usize>, Vec<HashMap<u64, &'static str>>) {
    let mut abstracts: HashMap<String, usize> = HashMap::default();
    let mut levels: Vec<HashMap<u64, &'static str>> = Vec::new();
    for entry in children(root, "abstractNum") {
        let mut map: HashMap<u64, &'static str> = HashMap::default();
        for lvl in entry.children_named("lvl") {
            let format = lvl.child("numFmt").and_then(|f| f.attr("val")).unwrap_or("bullet");
            map.insert(key(number_or_zero(lvl.attr("ilvl").unwrap_or("0"))), if format == "bullet" || format == "none" { "bullet" } else { "ordered" });
        }
        levels.push(map);
        abstracts.insert(entry.attr("abstractNumId").unwrap_or("").to_string(), levels.len() - 1);
    }
    let mut nums: HashMap<String, usize> = HashMap::default();
    for num in children(root, "num") {
        if let Some(&at) = abstracts.get(num.child("abstractNumId").and_then(|a| a.attr("val")).unwrap_or("")) {
            nums.insert(num.attr("numId").unwrap_or("").to_string(), at);
        }
    }
    (nums, levels)
}

fn read_rels(root: Option<Element>) -> HashMap<String, Rel> {
    let mut rels: HashMap<String, Rel> = HashMap::default();
    for rel in children(root, "Relationship") {
        if let Some(id) = rel.attr("Id").filter(|id| !id.is_empty()) {
            rels.insert(id.to_string(), Rel { target: rel.attr("Target").unwrap_or("").to_string(), external: rel.attr("TargetMode") == Some("External") });
        }
    }
    rels
}

/// Every element below `element` with this name, in document order (not looking inside a match, nor
/// into a text box, whose paragraphs are read as the document's are).
fn descendants<'d, 'a>(element: Element<'d, 'a>, name: &str, out: &mut Vec<Element<'d, 'a>>) {
    for entry in element.children() {
        if entry.name() == name {
            out.push(entry);
        } else if entry.name() != "txbxContent" {
            descendants(entry, name, out);
        }
    }
}

/// The picture blocks a drawing or VML picture points at.
fn pictures(ctx: &mut Context, element: Element) -> Fallible<Vec<Block>> {
    let mut blips = Vec::new();
    descendants(element, "blip", &mut blips);
    let mut data = Vec::new();
    descendants(element, "imagedata", &mut data);
    let ids: Vec<&str> = blips.iter().map(|b| b.attr("embed").unwrap_or("")).chain(data.iter().map(|d| d.attr("id").unwrap_or(""))).filter(|id| !id.is_empty()).collect();
    let mut doc_pr = Vec::new();
    descendants(element, "docPr", &mut doc_pr);
    let alt = doc_pr.first().and_then(|d| d.attr("descr")).unwrap_or("");
    let mut blocks = Vec::new();
    for id in ids {
        let Some(rel) = ctx.rels.get(id) else { continue };
        if rel.external {
            continue;
        }
        let path = rel.part();
        let bytes: &[u8] = ctx.media.get(&path).map_or(&[], |data| data);
        ctx.budget.take(bytes.len())?;
        match picture_block(bytes, picture_type(&path), alt) {
            Some(block) => blocks.push(block),
            None => ctx.skipped_pictures += 1,
        }
    }
    Ok(blocks)
}

/// Where counting a table's columns ends: more than any program writes.
const MOST_COLUMNS: usize = 1_000_000;

/// `parseInt(text, 16)`.
fn parse_hex(text: &str) -> f64 {
    let s = js::trim(text);
    let (sign, s) = match s.as_bytes().first() {
        Some(b'-') => (-1.0, &s[1..]),
        Some(b'+') => (1.0, &s[1..]),
        _ => (1.0, s),
    };
    let s = s.strip_prefix("0x").or_else(|| s.strip_prefix("0X")).unwrap_or(s);
    let mut value = 0f64;
    let mut any = false;
    for c in s.chars() {
        match c.to_digit(16) {
            Some(d) => {
                value = value * 16.0 + d as f64;
                any = true;
            }
            None => break,
        }
    }
    if any {
        sign * value
    } else {
        f64::NAN
    }
}

/// What of an `mc:AlternateContent` is read: the first way of showing it, else the one for older programs.
fn shown<'d, 'a>(alternate: Element<'d, 'a>) -> Option<Element<'d, 'a>> {
    alternate.child("Choice").filter(|choice| choice.has_children()).or_else(|| alternate.child("Fallback"))
}

/// A drawing in a run: its pictures, then what its text boxes say.
fn read_drawing(ctx: &mut Context, drawing: Element, after: &mut Vec<Block>) -> Fallible<()> {
    after.extend(pictures(ctx, drawing)?);
    let mut boxes = Vec::new();
    descendants(drawing, "txbxContent", &mut boxes);
    for text_box in boxes {
        after.extend(read_body(ctx, text_box)?);
    }
    Ok(())
}

/// Reads a paragraph's runs into `text`; pictures and text boxes it holds go to `after`.
fn read_inline(ctx: &mut Context, element: Element, text: &mut InlineBuilder, base: &RunStyle, after: &mut Vec<Block>) -> Fallible<()> {
    let mut in_field = false; // between a complex field's begin and separate: its code, not its text
    for node in element.children() {
        match node.name() {
            "r" => {
                let r_pr = node.child("rPr");
                let named = resolve_style(ctx, child(r_pr, "rStyle").and_then(|s| s.attr("val")).unwrap_or("")).map(|s| s.run).unwrap_or_default();
                let mut style = base.merged(&named).merged(&run_style_of(r_pr));
                style.threads = ctx.ranges.iter().map(|(_, thread)| *thread).collect();
                for part in node.children() {
                    let name = part.name();
                    if name == "fldChar" {
                        match part.attr("fldCharType") {
                            Some("begin") => in_field = true,
                            Some("separate" | "end") => in_field = false,
                            _ => {}
                        }
                    } else if in_field {
                        continue;
                    } else if name == "commentReference" {
                        // A comment on no words of its own (a point, a picture) is about the word before it.
                        if let Some(&thread) = ctx.thread_of.get(part.attr("id").unwrap_or("")) {
                            if !ctx.anchored[thread] && text.mark_last_word(thread) {
                                ctx.anchored[thread] = true;
                            }
                        }
                    } else if name == "t" {
                        text.add_str(part.text(), &style);
                        if !js::trim(part.text()).is_empty() {
                            ctx.comments_have_words();
                        }
                    } else if name == "tab" || name == "ptab" {
                        text.add_str(" ", &style);
                    } else if name == "br" || name == "cr" {
                        if !matches!(part.attr("type"), Some("page" | "column")) {
                            text.line_break();
                        }
                    } else if name == "noBreakHyphen" {
                        text.add_str("-", &style);
                    } else if name == "sym" {
                        let code = parse_hex(part.attr("char").unwrap_or(""));
                        if code.is_finite() && (32.0..61440.0).contains(&code) {
                            // One UTF-16 unit, a surrogate included, as String.fromCodePoint gives it.
                            text.add(&[code as u16], &style);
                        }
                    } else if name == "footnoteReference" || name == "endnoteReference" {
                        // A note's mark: its number in the text, the note itself at the end of the document.
                        let key = format!("{}{}", &name[..1], part.attr("id").unwrap_or(""));
                        if let Some(note) = ctx.notes.get(&key).cloned() {
                            ctx.budget.take(note.len())?;
                            ctx.cited.push(note);
                            text.add_str(&format!("[{}]", ctx.cited.len()), &style);
                        }
                    } else if name == "drawing" || name == "pict" || name == "object" {
                        read_drawing(ctx, part, after)?;
                    } else if name == "AlternateContent" {
                        if let Some(part) = shown(part) {
                            read_drawing(ctx, part, after)?;
                        }
                    }
                }
            }
            "hyperlink" => {
                let rel = ctx.rels.get(node.attr("id").unwrap_or(""));
                let href = match rel {
                    Some(rel) if rel.external => Some(rel.target.clone()),
                    _ if node.attr("anchor").is_some_and(|a| !a.is_empty()) => None,
                    Some(rel) => Some(rel.target.clone()),
                    None => None,
                };
                match href.filter(|h| !h.is_empty()) {
                    Some(href) => {
                        let linked = RunStyle { href: Some(href.encode_utf16().collect()), ..base.clone() };
                        read_inline(ctx, node, text, &linked, after)?;
                    }
                    None => read_inline(ctx, node, text, base, after)?,
                }
            }
            "commentRangeStart" | "commentRangeEnd" => ctx.comment_mark(node),
            "del" | "moveFrom" | "pPr" | "proofErr" | "bookmarkStart" | "bookmarkEnd" => {}
            "sdt" => read_inline(ctx, node.child("sdtContent").unwrap_or(node), text, base, after)?,
            "AlternateContent" => {
                if let Some(node) = shown(node) {
                    read_inline(ctx, node, text, base, after)?;
                }
            }
            // ins, smartTag, fldSimple, customXml, moveTo …: what they hold.
            _ => {
                if node.has_children() {
                    read_inline(ctx, node, text, base, after)?;
                }
            }
        }
    }
    Ok(())
}

enum Kind {
    Heading(u8),
    Quote,
    Paragraph,
    Item { style: &'static str, indent: f64, num_id: String },
}

struct ParaRead {
    kind: Kind,
    text: InlineBuilder,
    after: Vec<Block>,
}

fn read_paragraph(ctx: &mut Context, p: Element) -> Fallible<ParaRead> {
    let p_pr = p.child("pPr");
    let style = resolve_style(ctx, child(p_pr, "pStyle").and_then(|s| s.attr("val")).unwrap_or(""));
    let num_pr = child(p_pr, "numPr");
    let num_id = child(num_pr, "numId").and_then(|n| n.attr("val")).map(str::to_string).or_else(|| style.as_ref().map(|s| s.num_id.clone())).unwrap_or_default();
    let ilvl = match child(num_pr, "ilvl").and_then(|n| n.attr("val")) {
        Some(val) => number_or_zero(val),
        None => style.as_ref().map_or(0.0, |s| s.ilvl),
    };
    let mut text = InlineBuilder::default();
    let mut after = Vec::new();
    let base = style.as_ref().map(|s| s.run.clone()).unwrap_or_default();
    read_inline(ctx, p, &mut text, &base, &mut after)?;
    ctx.end_of_paragraph();
    let kind = match &style {
        Some(s) if s.heading != 0 => Kind::Heading(s.heading),
        _ if !num_id.is_empty() && num_id != "0" => {
            let list_style = ctx.numbering.get(&num_id).and_then(|&at| ctx.levels[at].get(&key(ilvl)).copied()).unwrap_or("bullet");
            Kind::Item { style: list_style, indent: ilvl.clamp(0.0, 3.0), num_id }
        }
        Some(s) if s.quote => Kind::Quote,
        _ => Kind::Paragraph,
    };
    Ok(ParaRead { kind, text, after })
}

/// A table cell's paragraphs as one piece of rich text, line by line.
fn cell_html(ctx: &mut Context, cell: Element, after: &mut Vec<Block>) -> Fallible<String> {
    let mut lines: Vec<String> = Vec::new();
    fn walk(ctx: &mut Context, element: Element, after: &mut Vec<Block>, lines: &mut Vec<String>) -> Fallible<()> {
        for node in element.children() {
            match node.name() {
                "p" => {
                    let read = read_paragraph(ctx, node)?;
                    after.extend(read.after);
                    if !read.text.empty() {
                        lines.push(read.text.html()?);
                    }
                }
                "tbl" | "tr" | "tc" | "sdt" | "sdtContent" | "customXml" | "ins" => walk(ctx, node, after, lines)?,
                "AlternateContent" => {
                    if let Some(node) = shown(node) {
                        walk(ctx, node, after, lines)?;
                    }
                }
                "commentRangeStart" | "commentRangeEnd" => ctx.comment_mark(node),
                _ => {}
            }
        }
        Ok(())
    }
    walk(ctx, cell, after, &mut lines)?;
    Ok(lines.join("<br>"))
}

/// The rows of a table, or the cells of a row: also those inside a content control, or written with changes tracked.
fn grid_parts<'d, 'a>(element: Element<'d, 'a>, name: &str, out: &mut Vec<Element<'d, 'a>>) {
    for node in element.children() {
        if node.name() == name {
            out.push(node);
        } else if matches!(node.name(), "sdt" | "sdtContent" | "customXml" | "ins") {
            grid_parts(node, name, out);
        }
    }
}

fn read_table(ctx: &mut Context, tbl: Element, out: &mut Vec<Block>) -> Fallible<()> {
    let mut after = Vec::new();
    let mut table = Table::default();
    let mut rows = Vec::new();
    grid_parts(tbl, "tr", &mut rows);
    for tr in rows {
        let (mut cells, mut width) = (Vec::new(), 0);
        let mut found = Vec::new();
        grid_parts(tr, "tc", &mut found);
        for tc in found {
            cells.push(cell_html(ctx, tc, &mut after)?);
            // A merged cell spans columns: keep the grid square, as far as it is kept.
            let span = number_or_zero(child(tc.child("tcPr"), "gridSpan").and_then(|g| g.attr("val")).unwrap_or("1"));
            width = (width + (span.ceil() as usize).max(1)).min(MOST_COLUMNS);
            if cells.len() < COLUMNS {
                cells.resize(width.clamp(cells.len(), COLUMNS), String::new());
            }
        }
        if !cells.is_empty() {
            table.push(cells, width);
        }
    }
    if !table.is_empty() {
        out.extend(ctx.room.fit(table, "A table", &mut ctx.told));
    }
    out.extend(after);
    Ok(())
}

fn read_body(ctx: &mut Context, body: Element) -> Fallible<Vec<Block>> {
    let mut out = Vec::new();
    // The list being added to: its place in `out` and its numId.
    let mut open: Option<(usize, String)> = None;
    fn walk(ctx: &mut Context, element: Element, out: &mut Vec<Block>, open: &mut Option<(usize, String)>) -> Fallible<()> {
        for node in element.children() {
            match node.name() {
                "p" => {
                    let read = read_paragraph(ctx, node)?;
                    if let Kind::Item { style, indent, num_id } = &read.kind {
                        let fresh = match open {
                            Some((at, open_id)) => {
                                let open_style = match &out[*at] {
                                    Block::List { style, .. } => *style,
                                    _ => unreachable!(),
                                };
                                open_style != *style || (open_id != num_id && *indent == 0.0)
                            }
                            None => true,
                        };
                        if fresh {
                            out.push(Block::List { style, items: Vec::new() });
                            *open = Some((out.len() - 1, num_id.clone()));
                        }
                        let at = open.as_ref().unwrap().0;
                        let html = read.text.html()?;
                        if let Block::List { items, .. } = &mut out[at] {
                            items.push((html, *indent));
                        }
                        out.extend(read.after);
                        continue;
                    }
                    *open = None;
                    if !read.text.empty() {
                        let html = read.text.html()?;
                        out.push(match read.kind {
                            Kind::Heading(level) => Block::Heading { html: heading_html(html), level },
                            Kind::Quote => Block::Quote { html },
                            _ => Block::Paragraph { html },
                        });
                    }
                    out.extend(read.after);
                }
                "tbl" => {
                    *open = None;
                    read_table(ctx, node, out)?;
                }
                "sdt" => walk(ctx, node.child("sdtContent").unwrap_or(node), out, open)?,
                "customXml" | "ins" | "smartTag" => walk(ctx, node, out, open)?,
                "AlternateContent" => {
                    if let Some(node) = shown(node) {
                        walk(ctx, node, out, open)?;
                    }
                }
                "commentRangeStart" | "commentRangeEnd" => ctx.comment_mark(node),
                _ => {}
            }
        }
        Ok(())
    }
    walk(ctx, body, &mut out, &mut open)?;
    Ok(out)
}

/// `readDocx`: a .docx as blocks; throws only when it is not a zip with a word/document.xml.
pub fn read_docx(bytes: &[u8], name: &str) -> Fallible<Out> {
    let archive = zip::Archive::open(bytes).map_err(|_| format!("{name} is not a Word document (.docx)."))?;
    if !archive.has("word/document.xml") {
        return Err(format!("{name} has no word/document.xml; it is not a Word document."));
    }
    let text = |path: &str| archive.text(path);
    let styles_xml = text("word/styles.xml")?;
    let numbering_xml = text("word/numbering.xml")?;
    let rels_xml = text("word/_rels/document.xml.rels")?;
    let document_xml = text("word/document.xml")?;
    let styles_doc = parse(styles_xml.as_deref())?;
    let numbering_doc = parse(numbering_xml.as_deref())?;
    let rels_doc = parse(rels_xml.as_deref())?;
    let (numbering, levels) = read_numbering(numbering_doc.as_ref().map(|d| d.root()));
    let comments_xml = text("word/comments.xml")?;
    let extended_xml = text("word/commentsExtended.xml")?;
    // Comments that do not read leave the document as it is without them, and it is said.
    let comments_doc = parse(comments_xml.as_deref()).unwrap_or(None);
    let extended_doc = parse(extended_xml.as_deref()).unwrap_or(None);
    let lost_comments = comments_xml.is_some() && comments_doc.is_none();
    let (threads, thread_of) = comments_doc.as_ref().map(|d| read_comments(d.root(), extended_doc.as_ref().map(|e| e.root()))).unwrap_or_default();
    let rels = read_rels(rels_doc.as_ref().map(|d| d.root()));
    let pictures: HashSet<String> = rels.values().filter(|rel| !rel.external).map(Rel::part).filter(|path| picture_type(path).is_some()).collect();
    let media: HashMap<String, Cow<[u8]>> = pictures.into_par_iter().filter_map(|path| Some(archive.read(&path).transpose()?.map(|data| (path, data)))).collect::<Fallible<Vec<_>>>()?.into_iter().collect();
    let mut ctx = Context {
        thread_of,
        ranges: Vec::new(),
        anchored: vec![false; threads.len()],
        styles: read_styles(styles_doc.as_ref().map(|d| d.root())),
        numbering,
        levels,
        rels,
        media,
        skipped_pictures: 0,
        budget: archive.budget(),
        room: Cells::default(),
        told: Vec::new(),
        notes: HashMap::default(),
        cited: Vec::new(),
    };
    // Footnotes and endnotes: each one's paragraphs as one line of rich text.
    for (path, prefix, tag) in [("word/footnotes.xml", "f", "footnote"), ("word/endnotes.xml", "e", "endnote")] {
        let source = text(path)?;
        let Ok(Some(doc)) = parse(source.as_deref()) else { continue };
        for note in doc.root().children_named(tag) {
            // The separators Word keeps there are not notes.
            if note.attr("type").is_some_and(|t| t != "normal") {
                continue;
            }
            let mut lines = Vec::new();
            for p in note.children_named("p") {
                let read = read_paragraph(&mut ctx, p)?;
                if !read.text.empty() {
                    lines.push(read.text.html()?);
                }
            }
            if !lines.is_empty() {
                ctx.notes.insert(format!("{prefix}{}", note.attr("id").unwrap_or("")), lines.join(" "));
            }
        }
    }
    let root = parse(document_xml.as_deref())?;
    let body = child(root.as_ref().map(|d| d.root()), "body");
    let mut blocks = match body {
        Some(body) => read_body(&mut ctx, body)?,
        None => Vec::new(),
    };
    if !ctx.cited.is_empty() {
        blocks.push(Block::Divider);
        blocks.push(Block::List { style: "ordered", items: ctx.cited.drain(..).map(|note| (note, 0.0)).collect() });
    }
    let mut out = Out { blocks, notes: ctx.told, threads };
    if lost_comments {
        out.notes.push("its review comments could not be read and are left out".into());
    }
    if ctx.skipped_pictures > 0 {
        out.notes.push(format!("{} in a format Noter cannot show (EMF, WMF, TIFF) left out", plural(ctx.skipped_pictures, "picture")));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::zip::zip_entries;

    const W: &str = r#"xmlns:w="w" xmlns:r="r""#;

    fn docx(body: &str, styles: &str, numbering: &str, rels: &str, media: &[(&str, &[u8])]) -> Vec<u8> {
        let document = format!(r#"<?xml version="1.0"?><w:document {W}><w:body>{body}</w:body></w:document>"#);
        let styles = format!("<w:styles {W}>{styles}</w:styles>");
        let numbering = format!("<w:numbering {W}>{numbering}</w:numbering>");
        let rels = format!("<Relationships>{rels}</Relationships>");
        let mut names: Vec<&[u8]> = vec![b"word/document.xml", b"word/styles.xml", b"word/numbering.xml", b"word/_rels/document.xml.rels"];
        let mut datas: Vec<&[u8]> = vec![document.as_bytes(), styles.as_bytes(), numbering.as_bytes(), rels.as_bytes()];
        for (name, data) in media {
            names.push(name.as_bytes());
            datas.push(data);
        }
        zip_entries(&names, &datas)
    }

    fn p(html: &str) -> Block {
        Block::Paragraph { html: html.into() }
    }

    #[test]
    fn footnotes_and_endnotes_are_numbered_and_listed_at_the_end() {
        let body = r#"<w:p><w:r><w:t>Claim</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r><w:r><w:t> and more</w:t></w:r><w:r><w:endnoteReference w:id="1"/></w:r><w:r><w:footnoteReference w:id="9"/></w:r></w:p>"#;
        let footnotes = format!(r#"<w:footnotes {W}><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:id="2"><w:p><w:r><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> See </w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>the paper</w:t></w:r></w:p></w:footnote></w:footnotes>"#);
        let endnotes = format!(r#"<w:endnotes {W}><w:endnote w:id="1"><w:p><w:r><w:t>Last word.</w:t></w:r></w:p></w:endnote></w:endnotes>"#);
        let file = docx(body, "", "", "", &[("word/footnotes.xml", footnotes.as_bytes()), ("word/endnotes.xml", endnotes.as_bytes())]);
        let out = read_docx(&file, "n.docx").unwrap();
        assert_eq!(out.blocks.len(), 3);
        assert_eq!(out.blocks[0], p("Claim[1] and more[2]"));
        assert_eq!(out.blocks[1], Block::Divider);
        match &out.blocks[2] {
            Block::List { style, items } => {
                assert_eq!(*style, "ordered");
                assert_eq!(items.len(), 2);
                assert!(items[0].0.contains("See") && items[0].0.contains("<i>the paper</i>"), "{}", items[0].0);
                assert_eq!(items[1].0, "Last word.");
            }
            other => panic!("{other:?}"),
        }
    }

    fn said(author: &str, at: &str, text: &str) -> Comment {
        Comment { author: author.into(), at: at.into(), text: text.into() }
    }

    fn with_comments(body: &str, comments: &str, extended: &str) -> Out {
        let comments = format!("<w:comments {W}>{comments}</w:comments>");
        let extended = format!("<w15:commentsEx>{extended}</w15:commentsEx>");
        read_docx(&docx(body, "", "", "", &[("word/comments.xml", comments.as_bytes()), ("word/commentsExtended.xml", extended.as_bytes())]), "c.docx").unwrap()
    }

    const ONE: &str = r#"<w:comment w:id="4" w:author="Ada Lovelace" w:date="2026-12-01T10:00:00Z" w:initials="AL"><w:p w14:paraId="0A"><w:r><w:annotationRef/></w:r><w:r><w:t xml:space="preserve">Why not </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>MySQL</w:t></w:r><w:r><w:t>?</w:t></w:r></w:p></w:comment>"#;
    const REF: &str = r#"<w:r><w:commentReference w:id="4"/></w:r>"#;

    #[test]
    fn a_comment_is_on_the_words_it_is_about_whatever_they_look_like() {
        let body = format!(r#"<w:p><w:r><w:t xml:space="preserve">Use </w:t></w:r><w:commentRangeStart w:id="4"/><w:r><w:rPr><w:b/></w:rPr><w:t>Postgres</w:t></w:r><w:r><w:t xml:space="preserve"> for all</w:t></w:r><w:commentRangeEnd w:id="4"/>{REF}<w:r><w:t xml:space="preserve"> of it</w:t></w:r></w:p>"#);
        let out = with_comments(&body, ONE, "");
        assert_eq!(out.blocks, vec![p(r#"Use <b><span class="cmt" data-c="w0">Postgres</span></b><span class="cmt" data-c="w0"> for all</span> of it"#)]);
        assert_eq!(out.threads, vec![Thread { comments: vec![said("Ada Lovelace", "2026-12-01T10:00:00Z", "Why not **MySQL**?")], resolved: false }]);
    }

    #[test]
    fn replies_join_their_thread_and_done_is_resolved() {
        let comments = format!(r#"<w:comment w:id="5" w:author="Bo" w:date="2026-12-01T11:00:00Z"><w:p w14:paraId="0B1"><w:r><w:t>Licensing.</w:t></w:r></w:p><w:p w14:paraId="0B"><w:r><w:t>And habit.</w:t></w:r></w:p></w:comment>{ONE}<w:comment w:id="6" w:author="Cy"><w:p w14:paraId="0C"><w:r><w:t>Agreed</w:t></w:r></w:p></w:comment>"#);
        let extended = r#"<w15:commentEx w15:paraId="0A" w15:done="1"/><w15:commentEx w15:paraId="0B" w15:paraIdParent="0A" w15:done="1"/><w15:commentEx w15:paraId="0C" w15:paraIdParent="0A" w15:done="1"/>"#;
        let ranges = |edge: &str| ["4", "5", "6"].map(|id| format!(r#"<w:commentRange{edge} w:id="{id}"/>"#)).join("");
        let body = format!(r#"<w:p>{}<w:r><w:t>Postgres</w:t></w:r>{}{REF}</w:p>"#, ranges("Start"), ranges("End"));
        let out = with_comments(&body, &comments, extended);
        assert_eq!(out.blocks, vec![p(r#"<span class="cmt" data-c="w0">Postgres</span>"#)]);
        assert_eq!(out.threads, vec![Thread { comments: vec![said("Ada Lovelace", "2026-12-01T10:00:00Z", "Why not **MySQL**?"), said("Bo", "2026-12-01T11:00:00Z", "Licensing.\nAnd habit."), said("Cy", "", "Agreed")], resolved: true }]);
    }

    #[test]
    fn a_comment_over_paragraphs_is_on_the_first_with_words() {
        let body = format!(r#"<w:commentRangeStart w:id="4"/><w:p/><w:p><w:r><w:t>one</w:t></w:r></w:p><w:p><w:r><w:t>two</w:t></w:r><w:commentRangeEnd w:id="4"/>{REF}</w:p>"#);
        assert_eq!(with_comments(&body, ONE, "").blocks, vec![p(r#"<span class="cmt" data-c="w0">one</span>"#), p("two")]);
    }

    #[test]
    fn a_comment_on_a_point_is_on_the_word_before_it_and_one_on_no_text_stays() {
        let body = format!(r#"<w:p><w:r><w:t xml:space="preserve">Pick one now. </w:t></w:r>{REF}<w:r><w:t>Then go</w:t></w:r></w:p>"#);
        assert_eq!(with_comments(&body, ONE, "").blocks, vec![p(r#"Pick one <span class="cmt" data-c="w0">now.</span> Then go"#)]);
        let out = with_comments(&format!("<w:p>{REF}</w:p>"), ONE, "");
        assert!(out.blocks.is_empty());
        assert_eq!(out.threads.len(), 1);
    }

    #[test]
    fn comments_in_a_cell_a_list_item_and_over_each_other() {
        let two = format!(r#"{ONE}<w:comment w:id="7" w:author="Bo"><w:p><w:r><w:t>And?</w:t></w:r></w:p></w:comment>"#);
        let body = format!(r#"<w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc><w:tc><w:p><w:commentRangeStart w:id="4"/><w:r><w:t>b </w:t></w:r><w:commentRangeStart w:id="7"/><w:r><w:t>c</w:t></w:r><w:commentRangeEnd w:id="4"/><w:commentRangeEnd w:id="7"/></w:p></w:tc></w:tr></w:tbl>"#);
        assert_eq!(
            with_comments(&body, &two, "").blocks,
            vec![Block::Table { rows: vec![vec!["a".into(), r#"<span class="cmt" data-c="w0">b </span><span class="cmt" data-c="w0"><span class="cmt" data-c="w1">c</span></span>"#.into()]] }]
        );
        let item = r#"<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="5"/></w:numPr></w:pPr><w:commentRangeStart w:id="4"/><w:r><w:t>one</w:t></w:r><w:commentRangeEnd w:id="4"/></w:p>"#;
        assert_eq!(with_comments(item, ONE, "").blocks, vec![Block::List { style: "bullet", items: vec![(r#"<span class="cmt" data-c="w0">one</span>"#.into(), 0.0)] }]);
    }

    #[test]
    fn damaged_comments_leave_the_document_and_say_so() {
        let body = format!(r#"<w:p><w:commentRangeStart w:id="4"/><w:r><w:t>words</w:t></w:r><w:commentRangeEnd w:id="4"/>{REF}</w:p>"#);
        let out = read_docx(&docx(&body, "", "", "", &[("word/comments.xml", b"<w:comments><w:comment w:id=")]), "c.docx").unwrap();
        assert_eq!(out.blocks, vec![p("words")]);
        assert_eq!(out.notes, vec!["its review comments could not be read and are left out"]);
    }

    #[test]
    fn paragraphs_runs_and_headings() {
        let styles = r#"<w:style w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:styleId="Strong"><w:rPr><w:b/></w:rPr></w:style><w:style w:styleId="Q"><w:name w:val="Intense Quote"/></w:style><w:style w:styleId="Sub"><w:basedOn w:val="Heading1"/></w:style>"#;
        let body = r#"<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>Title</w:t></w:r></w:p><w:p><w:r><w:rPr><w:rStyle w:val="Strong"/></w:rPr><w:t>bold</w:t></w:r><w:r><w:t xml:space="preserve"> &amp; </w:t></w:r><w:r><w:rPr><w:i/><w:u w:val="none"/></w:rPr><w:t>it</w:t><w:tab/><w:br/><w:t>x</w:t><w:br w:type="page"/></w:r></w:p><w:p><w:pPr><w:pStyle w:val="Q"/></w:pPr><w:r><w:t>said</w:t></w:r></w:p><w:p><w:pPr><w:pStyle w:val="Sub"/></w:pPr><w:r><w:t>inherits</w:t></w:r></w:p><w:p/>"#;
        let out = read_docx(&docx(body, styles, "", "", &[]), "a.docx").unwrap();
        assert_eq!(
            out.blocks,
            vec![
                Block::Heading { html: "Title".into(), level: 1 },
                p("<b>bold</b> &amp; <i>it </i><br><i>x</i>"),
                Block::Quote { html: "said".into() },
                Block::Heading { html: "inherits".into(), level: 1 },
            ]
        );
    }

    #[test]
    fn lists_links_fields_and_tables() {
        let numbering = r#"<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum><w:num w:numId="5"><w:abstractNumId w:val="1"/></w:num>"#;
        let rels = r#"<Relationship Id="rId1" Target="https://x.y" TargetMode="External"/><Relationship Id="rId2" Target="media/a.png"/><Relationship Id="rId3" Target="media/b.emf"/>"#;
        let body = r#"<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="5"/></w:numPr></w:pPr><w:r><w:t>one</w:t></w:r></w:p><w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="5"/></w:numPr></w:pPr><w:r><w:t>sub</w:t></w:r></w:p><w:p><w:hyperlink r:id="rId1"><w:r><w:t>link</w:t></w:r></w:hyperlink><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>PAGE</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>3</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:sym w:char="F0A7"/><w:sym w:char="0041"/></w:r></w:p><w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>wide</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p><w:p><w:r><w:t>b</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:drawing><wp:docPr descr="pic"/><a:blip r:embed="rId2"/></w:drawing><w:pict><v:imagedata r:id="rId3"/></w:pict></w:r></w:p></w:tc><w:tc/></w:tr></w:tbl>"#;
        let out = read_docx(&docx(body, "", numbering, rels, &[("word/media/a.png", b"PNG")]), "a.docx").unwrap();
        assert_eq!(
            out.blocks,
            vec![
                Block::List { style: "ordered", items: vec![("one".into(), 0.0)] },
                Block::List { style: "bullet", items: vec![("sub".into(), 1.0)] },
                p("<a href=\"https://x.y\">link</a>3A"),
                Block::Table { rows: vec![vec!["wide".into(), "".into(), "".into()], vec!["a<br>b".into(), "".into(), "".into()]] },
                Block::Image { mime: "image/png", data: b"PNG".to_vec(), alt: "pic".into() },
            ]
        );
        assert_eq!(out.notes, vec!["1 picture in a format Noter cannot show (EMF, WMF, TIFF) left out"]);
    }

    fn read(body: &str) -> Fallible<Out> {
        read_docx(&docx(body, "", "", "", &[]), "a.docx")
    }

    fn run(text: &str) -> String {
        format!("<w:p><w:r><w:t>{text}</w:t></w:r></w:p>")
    }

    #[test]
    fn a_document_nested_past_the_limit_says_so() {
        let body = format!("<w:p>{}{}{}</w:p>", "<w:ins>".repeat(5000), "<w:r><w:t>x</w:t></w:r>", "</w:ins>".repeat(5000));
        assert_eq!(read(&body).unwrap_err(), xml::TOO_DEEP);
        // Text boxes in text boxes, as deep as is read, on a thread's small stack.
        let deep = (0..36).fold(run("in"), |inner, _| format!("<w:p><w:r><w:pict><v:textbox><w:txbxContent>{inner}</w:txbxContent></v:textbox></w:pict></w:r></w:p>"));
        let read = std::thread::Builder::new().stack_size(2 << 20).spawn(move || read(&deep).unwrap()).unwrap().join().unwrap();
        assert_eq!(read.blocks, vec![p("in")]);
    }

    #[test]
    fn a_table_wider_than_the_limits_is_cut_and_told() {
        let row = r#"<w:tr><w:tc><w:tcPr><w:gridSpan w:val="100000"/></w:tcPr><w:p/></w:tc></w:tr>"#;
        let out = read(&format!("<w:tbl>{}</w:tbl>{}", row.repeat(20_000), run("after"))).unwrap();
        let Block::Table { rows } = &out.blocks[0] else { panic!() };
        assert_eq!((rows.len(), rows[0].len()), (2000, 100));
        assert_eq!(out.blocks[1], p("after"));
        assert_eq!(out.notes, vec!["A table has 20,000 rows; the first 2,000 were kept", "A table has 100,000 columns; the first 100 were kept"]);
    }

    #[test]
    fn a_picture_shown_again_and_again_is_counted() {
        let rels = r#"<Relationship Id="r" Target="media/a.png"/>"#;
        let picture = r#"<w:p><w:r><w:drawing><a:blip r:embed="r"/></w:drawing></w:r></w:p>"#;
        let file = docx(&picture.repeat(300), "", "", rels, &[("word/media/a.png", &vec![0u8; 1 << 20])]);
        assert_eq!(read_docx(&file, "a.docx").unwrap_err(), too_big());
    }

    #[test]
    fn cells_and_rows_in_content_controls_are_read() {
        let cell = |text: &str| format!("<w:tc>{}</w:tc>", run(text));
        let control = |inner: &str| format!("<w:sdt><w:sdtPr/><w:sdtContent>{inner}</w:sdtContent></w:sdt>");
        let body = format!("<w:tbl><w:tr>{}{}</w:tr>{}</w:tbl>", cell("a"), control(&cell("b")), control(&format!("<w:tr>{}{}</w:tr>", cell("c"), cell("d"))));
        assert_eq!(read(&body).unwrap().blocks, vec![Block::Table { rows: vec![vec!["a".into(), "b".into()], vec!["c".into(), "d".into()]] }]);
    }

    #[test]
    fn a_text_box_is_read_once_after_its_paragraph() {
        let text_box = format!("<w:txbxContent>{}{}</w:txbxContent>", run("one"), run("two"));
        let body = format!("<w:p><w:r><w:t>Before</w:t></w:r><w:r><mc:AlternateContent><mc:Choice><w:drawing><wps:txbx>{text_box}</wps:txbx></w:drawing></mc:Choice><mc:Fallback><w:pict><v:textbox>{text_box}</v:textbox></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>{}", run("after"));
        assert_eq!(read(&body).unwrap().blocks, vec![p("Before"), p("one"), p("two"), p("after")]);
    }

    #[test]
    fn not_a_docx() {
        assert_eq!(read_docx(b"nope", "x.docx").unwrap_err(), "x.docx is not a Word document (.docx).");
        let other = zip_entries(&[b"a.xml"], &[b"<a/>"]);
        assert_eq!(read_docx(&other, "x.docx").unwrap_err(), "x.docx has no word/document.xml; it is not a Word document.");
        let broken = zip_entries(&[b"word/document.xml"], &[b"<w:document><w:body><w:p"]);
        assert!(read_docx(&broken, "x.docx").unwrap().blocks.is_empty());
    }

    #[test]
    fn names_of_headings() {
        assert_eq!(heading_from_name("Heading  2"), 2);
        assert_eq!(heading_from_name("heading9"), 3);
        assert_eq!(heading_from_name(" TITLE "), 1);
        assert_eq!(heading_from_name("heading"), 0);
        assert!(contains_quote("Intense QUOTE"));
    }
}

#[cfg(test)]
mod timing {
    use super::*;

    /// `cargo test --release a_big_docx -- --ignored --nocapture`, with the bench inputs made.
    #[test]
    #[ignore]
    fn a_big_docx() {
        let path = format!("{}/.cache/noter/bench-formats/big.docx", std::env::var("HOME").unwrap());
        let Ok(bytes) = std::fs::read(path) else { return };
        for _ in 0..3 {
            let t = std::time::Instant::now();
            let out = read_docx(&bytes, "big.docx").unwrap();
            let read = t.elapsed();
            let t = std::time::Instant::now();
            let json = out.json();
            eprintln!("docx read {:?}, json {:?} ({} bytes, {} blocks)", read, t.elapsed(), json.len(), out.blocks.len());
        }
    }
}
