//! Blocks as HTML: a port of `blockMarkup` and `pageMarkup`
//! (src/shared/blocks.ts) for the kinds that are string building —
//! headings, paragraphs, lists, tables, quotes, plain code, dividers,
//! covers, contents, timelines, pictures, embeds and boards. The other
//! kinds arrive drawn (`Block::Pre`, see model.rs).

use super::js::{escape_html, num, push_escaped, round, utf16_len, utf16_slice_lossy};
use super::model::{Block, Doc, KanbanCard, ListItem, Page, Subtask};
use super::sanitize::{plain_text, sanitize_html};

/// `MarkupContext`: the note, the page the block sits on, the embed trail.
pub struct Context<'a> {
    pub doc: &'a Doc,
    pub trail: Vec<String>,
}

fn inline(out: &mut String, html: &str) {
    out.push_str(&sanitize_html(html));
}

fn list_markup(out: &mut String, id: &str, style: &str, items: &[ListItem]) {
    let tag = if style == "ordered" { "ol" } else { "ul" };
    let class_name = match style {
        "todo" => " class=\"noter-todo\"",
        "plain" => " class=\"noter-plain\"",
        _ => "",
    };
    let mut depth: f64 = 0.0;
    // The id names the outermost list only (a nested one opens while depth is still 0).
    let named = std::cell::Cell::new(false);
    let open = |out: &mut String, depth: f64| {
        out.push('<');
        out.push_str(tag);
        if depth == 0.0 {
            out.push_str(class_name);
        }
        if !named.get() {
            out.push_str(" id=\"");
            out.push_str(id);
            out.push('"');
            named.set(true);
        }
        out.push('>');
    };
    let close = |out: &mut String| {
        out.push_str("</");
        out.push_str(tag);
        out.push('>');
    };
    open(out, depth);
    for item in items {
        let indent = js_max(0.0, js_min(3.0, item.indent));
        while indent > depth {
            open(out, depth);
            depth += 1.0;
        }
        while indent < depth {
            close(out);
            depth -= 1.0;
        }
        if style != "todo" {
            out.push_str("<li>");
            inline(out, &item.html);
            out.push_str("</li>");
        } else {
            out.push_str("<li class=\"");
            out.push_str(if item.done { "done" } else { "" });
            out.push_str("\"><span class=\"noter-tick\" aria-hidden=\"true\">");
            out.push_str(if item.done { "✓" } else { "" });
            out.push_str("</span><span>");
            inline(out, &item.html);
            out.push_str("</span></li>");
        }
    }
    while depth > 0.0 {
        close(out);
        depth -= 1.0;
    }
    close(out);
}

fn walk_subtasks(tree: &[Subtask], done: &mut u32, total: &mut u32) {
    for task in tree {
        *total += 1;
        if task.done {
            *done += 1;
        }
        walk_subtasks(&task.children, done, total);
    }
}

fn board_markup(out: &mut String, id: &str, title: &str, columns: &[super::model::KanbanColumn], cards: &[KanbanCard]) {
    out.push_str("<div class=\"noter-board\" id=\"");
    push_escaped(out, id);
    out.push_str("\">");
    if !title.is_empty() {
        out.push_str("<p class=\"noter-board__title\">");
        push_escaped(out, title);
        out.push_str("</p>");
    }
    out.push_str("<div class=\"noter-board__cols\">");
    let last = if columns.len() > 1 { columns.last().map(|c| c.id.as_str()) } else { None };
    for column in columns {
        let mine: Vec<&KanbanCard> = cards.iter().filter(|card| card.column == column.id).collect();
        out.push_str("<div class=\"noter-board__col\"><p class=\"noter-board__head\">");
        push_escaped(out, &column.title);
        out.push_str(" <span>");
        out.push_str(&mine.len().to_string());
        out.push_str("</span></p>");
        if mine.is_empty() {
            out.push_str("<p class=\"noter-board__none\">No cards</p>");
        } else {
            out.push_str("<ul>");
            for card in mine {
                let (mut done, mut total) = (0, 0);
                walk_subtasks(&card.subtasks, &mut done, &mut total);
                let mut facts: Vec<String> = Vec::new();
                if let Some(deadline) = card.deadline.as_deref().filter(|d| !d.is_empty()) {
                    facts.push(format!("due {}", deadline));
                }
                if total > 0 {
                    facts.push(format!("{}/{}", done, total));
                }
                let name = escape_html(if card.title.is_empty() { "Untitled task" } else { &card.title });
                out.push_str("<li class=\"noter-board__card\">");
                if last == Some(card.column.as_str()) {
                    out.push_str("<s>");
                    out.push_str(&name);
                    out.push_str("</s>");
                } else {
                    out.push_str(&name);
                }
                if !facts.is_empty() {
                    out.push_str("<span class=\"noter-board__facts\">");
                    push_escaped(out, &facts.join(" · "));
                    out.push_str("</span>");
                }
                out.push_str("</li>");
            }
            out.push_str("</ul>");
        }
        out.push_str("</div>");
    }
    out.push_str("</div></div>");
}

/// `blockSummary(block)` (document.ts).
pub fn block_summary(block: &Block) -> String {
    match block {
        Block::Heading { html, .. } | Block::Paragraph { html, .. } | Block::Quote { html, .. } => plain_text(html),
        Block::List { items, .. } => items.iter().map(|item| plain_text(&item.html)).filter(|t| !t.is_empty()).collect::<Vec<_>>().join(", "),
        Block::Table { rows, .. } => rows
            .iter()
            .flat_map(|row| row.cells.iter().map(|cell| plain_text(&cell.html)))
            .filter(|t| !t.is_empty())
            .take(6)
            .collect::<Vec<_>>()
            .join(" · "),
        Block::Code { text, .. } => text.split('\n').next().unwrap_or("").to_string(),
        Block::Image { caption, alt, .. } => (if caption.is_empty() { alt } else { caption }).clone(),
        Block::Cover { title, subtitle, .. } => [plain_text(title), subtitle.clone()].into_iter().filter(|t| !t.is_empty()).collect::<Vec<_>>().join(" — "),
        Block::Contents { title, .. } => title.clone(),
        Block::Timeline { rows, .. } => rows.iter().map(|row| row.label.as_str()).filter(|t| !t.is_empty()).take(6).collect::<Vec<_>>().join(", "),
        Block::Board { title, cards, .. } => {
            if !title.is_empty() {
                title.clone()
            } else {
                cards.iter().map(|card| card.title.as_str()).filter(|t| !t.is_empty()).take(6).collect::<Vec<_>>().join(", ")
            }
        }
        Block::Pre { sum, .. } => sum.clone(),
        Block::Embed { .. } | Block::Divider { .. } | Block::Unknown => String::new(),
    }
}

/// `blockLabel(block)` (embeds.ts): its text, or what kind of block it is.
fn block_label(block: &Block) -> String {
    let kind = block.kind();
    let is_base = kind == "base";
    let text = if kind == "embed" || is_base { String::new() } else { super::js::js_trim(&block_summary(block)).to_string() };
    let words = if !text.is_empty() {
        text
    } else if kind == "embed" {
        "an embed".to_string()
    } else if is_base {
        match block {
            Block::Pre { title, .. } if !title.is_empty() => title.clone(),
            _ => "a base".to_string(),
        }
    } else {
        format!("a {}", kind)
    };
    if utf16_len(&words) > 60 {
        format!("{}…", utf16_slice_lossy(&words, 59))
    } else {
        words
    }
}

fn page_by_id<'a>(doc: &'a Doc, id: &str) -> Option<&'a Page> {
    doc.pages.iter().find(|page| page.id == id)
}

fn find_block<'a>(doc: &'a Doc, id: &str) -> Option<(&'a Page, &'a Block)> {
    for page in &doc.pages {
        if let Some(block) = page.blocks.iter().find(|block| block.id() == id) {
            return Some((page, block));
        }
    }
    None
}

fn non_empty(value: &Option<String>) -> Option<&str> {
    value.as_deref().filter(|v| !v.is_empty())
}

/// `embedTitle(doc, embed)`.
fn embed_title(doc: &Doc, page_id: &Option<String>, block_id: &Option<String>) -> String {
    let Some(page_id) = non_empty(page_id) else { return "Nothing picked yet".into() };
    let Some(page) = page_by_id(doc, page_id) else { return "A page that no longer exists".into() };
    let title = if page.title.is_empty() { "Untitled page" } else { &page.title };
    let Some(block_id) = non_empty(block_id) else { return title.to_string() };
    match find_block(doc, block_id) {
        None => format!("{} › a block that no longer exists", title),
        Some((home, block)) => format!("{} › {}", if home.title.is_empty() { "Untitled page" } else { &home.title }, block_label(block)),
    }
}

const MAX_EMBED_DEPTH: usize = 4;

fn embed_markup(out: &mut String, id: &str, page_id: &Option<String>, block_id: &Option<String>, orientation: &str, context: &Context) {
    let doc = context.doc;
    let title = escape_html(&embed_title(doc, page_id, block_id));
    let head = |out: &mut String, href: Option<&str>| {
        out.push_str("<p class=\"noter-embed__head\">");
        match href {
            Some(href) => {
                out.push_str("<a href=\"#");
                push_escaped(out, href);
                out.push_str("\">↪ ");
                out.push_str(&title);
                out.push_str("</a>");
            }
            None => {
                out.push_str("↪ ");
                out.push_str(&title);
            }
        }
        out.push_str("</p>");
    };
    let broken = |out: &mut String, why: &str| {
        out.push_str("<div class=\"noter-embed noter-embed--broken\" id=\"");
        out.push_str(id);
        out.push_str("\">");
        head(out, None);
        out.push_str("<p class=\"noter-embed__why\">");
        push_escaped(out, why);
        out.push_str("</p></div>");
    };
    // resolveEmbed
    let Some(pid) = non_empty(page_id) else { return broken(out, "No page picked to embed.") };
    let Some(page) = page_by_id(doc, pid) else { return broken(out, "What this embed showed has been deleted.") };
    let mut block: Option<&Block> = None;
    let mut home = page;
    if let Some(bid) = non_empty(block_id) {
        match find_block(doc, bid) {
            None => return broken(out, "What this embed showed has been deleted."),
            Some((site_page, site_block)) => {
                block = Some(site_block);
                home = site_page;
            }
        }
    }
    let own = format!("embed:{}", id);
    let trail = &context.trail;
    let loops = match block {
        Some(b) => trail.iter().any(|t| t.strip_prefix("embed:") == Some(b.id())) || b.id() == id,
        None => trail.iter().any(|t| t.strip_prefix("page:") == Some(page.id.as_str())),
    };
    if loops || trail.contains(&own) {
        return broken(out, "This embed would show itself, so it is not shown.");
    }
    let depth = trail.iter().filter(|t| t.starts_with("embed:")).count();
    if depth >= MAX_EMBED_DEPTH {
        return broken(out, "Embedded too deeply to show here.");
    }
    let mut next = trail.clone();
    next.push(own);
    if block.is_none() {
        next.push(format!("page:{}", page.id));
    }
    let blocks: Vec<&Block> = match block {
        Some(b) => vec![b],
        None => page.blocks.iter().collect(),
    };
    out.push_str("<div class=\"noter-embed\" id=\"");
    out.push_str(id);
    out.push_str("\">");
    head(out, Some(match block {
        Some(b) => b.id(),
        None => page.id.as_str(),
    }));
    out.push_str("<div class=\"noter-embed__body\">");
    // embeddedMarkup: the blocks with the inner context, ids made data-embed-of.
    let inner = Context { doc, trail: next };
    let _ = home;
    let mut body = String::new();
    for (i, entry) in blocks.iter().enumerate() {
        if i > 0 {
            body.push('\n');
        }
        block_markup(&mut body, entry, orientation, &inner);
    }
    for entry in &blocks {
        let from = format!("id=\"{}\"", entry.id());
        if body.contains(&from) {
            body = body.replace(&from, &format!("data-embed-of=\"{}\"", entry.id()));
        }
    }
    out.push_str(&body);
    out.push_str("</div></div>");
}

/// `blockMarkup(block, orientation, context)`.
pub fn block_markup(out: &mut String, block: &Block, orientation: &str, context: &Context) {
    match block {
        Block::Heading { id, level, html } => {
            let tag = format!("h{}", num(js_min(4.0, level + 1.0)));
            out.push('<');
            out.push_str(&tag);
            out.push_str(" id=\"");
            out.push_str(id);
            out.push_str("\">");
            inline(out, html);
            out.push_str("</");
            out.push_str(&tag);
            out.push('>');
        }
        Block::Paragraph { id, html } => {
            let html = sanitize_html(html);
            if !html.is_empty() {
                out.push_str("<p id=\"");
                out.push_str(id);
                out.push_str("\">");
                out.push_str(&html);
                out.push_str("</p>");
            }
        }
        Block::List { id, style, items } => list_markup(out, id, style, items),
        Block::Table { id, header, style, rows } => {
            out.push_str("<div class=\"noter-table noter-table--");
            out.push_str(style);
            out.push_str("\" id=\"");
            out.push_str(id);
            out.push_str("\"><table>");
            let body = if *header && !rows.is_empty() {
                out.push_str("<thead><tr>");
                for cell in &rows[0].cells {
                    out.push_str("<th>");
                    inline(out, &cell.html);
                    out.push_str("</th>");
                }
                out.push_str("</tr></thead>");
                &rows[1..]
            } else {
                &rows[..]
            };
            out.push_str("<tbody>");
            for row in body {
                out.push_str("<tr>");
                for cell in &row.cells {
                    out.push_str("<td>");
                    inline(out, &cell.html);
                    out.push_str("</td>");
                }
                out.push_str("</tr>");
            }
            out.push_str("</tbody></table></div>");
        }
        Block::Quote { id, html, cite } => {
            out.push_str("<blockquote id=\"");
            out.push_str(id);
            out.push_str("\">");
            inline(out, html);
            if !cite.is_empty() {
                out.push_str("<cite>");
                push_escaped(out, cite);
                out.push_str("</cite>");
            }
            out.push_str("</blockquote>");
        }
        Block::Code { id, text, language } => {
            out.push_str("<pre id=\"");
            push_escaped(out, id);
            out.push('"');
            if !language.is_empty() {
                out.push_str(" data-lang=\"");
                push_escaped(out, language);
                out.push('"');
            }
            out.push_str("><code>");
            push_escaped(out, text);
            out.push_str("</code></pre>");
        }
        Block::Divider { .. } => out.push_str("<hr />"),
        Block::Cover { id, title, subtitle, fields, stripe } => {
            out.push_str("<div class=\"noter-cover\" id=\"");
            out.push_str(id);
            out.push_str("\">");
            if !stripe.is_empty() {
                out.push_str("<div class=\"noter-cover__stripe\" style=\"background:");
                push_escaped(out, stripe);
                out.push_str("\"></div>");
            }
            out.push_str("<div class=\"noter-cover__body\"><h1>");
            inline(out, title);
            out.push_str("</h1>");
            if !subtitle.is_empty() {
                out.push_str("<p class=\"noter-cover__subtitle\">");
                push_escaped(out, subtitle);
                out.push_str("</p>");
            }
            let mut meta = String::new();
            for field in fields.iter().filter(|f| !f.label.is_empty() || !f.value.is_empty()) {
                meta.push_str("<span><strong>");
                push_escaped(&mut meta, &field.label);
                meta.push_str("</strong><br />");
                push_escaped(&mut meta, &field.value);
                meta.push_str("</span>");
            }
            if !meta.is_empty() {
                out.push_str("<div class=\"noter-cover__meta\">");
                out.push_str(&meta);
                out.push_str("</div>");
            }
            out.push_str("</div></div>");
        }
        Block::Contents { id, title, entries } => {
            out.push_str("<nav class=\"noter-toc\" id=\"");
            out.push_str(id);
            out.push_str("\">");
            if !title.is_empty() {
                out.push_str("<h1 class=\"noter-toc__heading\">");
                push_escaped(out, title);
                out.push_str("</h1>");
            }
            out.push_str("<ol>");
            for entry in entries {
                let mut inner = String::from("<span class=\"noter-toc__num\">");
                push_escaped(&mut inner, &entry.number);
                inner.push_str("</span><span class=\"noter-toc__title\">");
                push_escaped(&mut inner, &entry.text);
                inner.push_str("</span>");
                if !entry.page.is_empty() {
                    inner.push_str("<span class=\"noter-toc__page\">");
                    push_escaped(&mut inner, &entry.page);
                    inner.push_str("</span>");
                }
                let class_name = if entry.page.is_empty() { "noter-toc__entry noter-toc__entry--auto" } else { "noter-toc__entry" };
                out.push_str("<li class=\"lvl");
                out.push_str(&num(js_max(0.0, js_min(3.0, entry.level))));
                out.push_str("\">");
                if !entry.target.is_empty() {
                    out.push_str("<a class=\"");
                    out.push_str(class_name);
                    out.push_str("\" href=\"#");
                    push_escaped(out, &entry.target);
                    out.push_str("\">");
                    out.push_str(&inner);
                    out.push_str("</a>");
                } else {
                    out.push_str("<span class=\"");
                    out.push_str(class_name);
                    out.push_str("\">");
                    out.push_str(&inner);
                    out.push_str("</span>");
                }
                out.push_str("</li>");
            }
            out.push_str("</ol></nav>");
        }
        Block::Timeline { id, columns, marker, rows, label_width } => {
            let count = columns.len();
            if count == 0 {
                return;
            }
            out.push_str("<div class=\"noter-gantt\" id=\"");
            out.push_str(id);
            out.push_str("\" style=\"--gantt-cols:");
            out.push_str(&count.to_string());
            out.push_str(";--gantt-label:");
            out.push_str(&num(round(*label_width)));
            out.push_str("px\">");
            out.push_str("<div class=\"noter-gantt__row noter-gantt__row--head\"><div class=\"noter-gantt__label\"></div>");
            for column in columns {
                out.push_str("<span>");
                push_escaped(out, column);
                out.push_str("</span>");
            }
            out.push_str("</div>");
            out.push_str("<div class=\"noter-gantt__row noter-gantt__row--lines\" aria-hidden=\"true\"><span></span>");
            for index in 0..count {
                if *marker == Some(index as f64) {
                    out.push_str("<span class=\"marker\"></span>");
                } else {
                    out.push_str("<span></span>");
                }
            }
            out.push_str("</div>");
            let last = (count - 1) as f64;
            for row in rows {
                out.push_str("<div class=\"noter-gantt__row\"><div class=\"noter-gantt__label\">");
                push_escaped(out, &row.label);
                out.push_str("</div><ul class=\"noter-gantt__bars\">");
                for bar in &row.bars {
                    let from = js_max(0.0, js_min(last, bar.from));
                    let to = js_max(from, js_min(last, bar.to));
                    out.push_str("<li style=\"grid-column:");
                    out.push_str(&num(from + 1.0));
                    out.push('/');
                    out.push_str(&num(to + 2.0));
                    out.push_str(";background:");
                    push_escaped(out, &bar.color);
                    out.push_str("\">");
                    push_escaped(out, &bar.label);
                    out.push_str("</li>");
                }
                out.push_str("</ul></div>");
            }
            out.push_str("</div>");
        }
        Block::Image { id, src, alt, caption, width, align, radius, border } => {
            if src.is_empty() {
                return;
            }
            out.push_str("<figure class=\"noter-image noter-image--");
            out.push_str(align);
            if *border {
                out.push_str(" noter-image--framed");
            }
            out.push_str("\" id=\"");
            out.push_str(id);
            out.push_str("\" style=\"--pic-width:");
            out.push_str(&num(round(*width)));
            out.push_str("%\"><img src=\"");
            push_escaped(out, src);
            out.push_str("\" alt=\"");
            push_escaped(out, alt);
            out.push_str("\" style=\"border-radius:");
            out.push_str(&num(round(*radius)));
            out.push_str("px\" />");
            if !caption.is_empty() {
                out.push_str("<figcaption>");
                push_escaped(out, caption);
                out.push_str("</figcaption>");
            }
            out.push_str("</figure>");
        }
        Block::Embed { id, page_id, block_id } => embed_markup(out, id, page_id, block_id, orientation, context),
        Block::Board { id, title, columns, cards } => board_markup(out, id, title, columns, cards),
        Block::Pre { html, html_l, .. } => match html_l {
            Some(landscape) if orientation == "landscape" => out.push_str(landscape),
            _ => out.push_str(html),
        },
        Block::Unknown => {}
    }
}

/// `Math.max(a, b)` / `Math.min(a, b)`: NaN wins.
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}

fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.min(b)
    }
}

/// `pageMarkup(page, doc)` with the title not shown (a site prints its own).
pub fn page_markup(page: &Page, doc: &Doc) -> String {
    let mut out = String::with_capacity(256);
    out.push_str("<section class=\"noter-sheet noter-sheet--");
    out.push_str(&page.role);
    if page.orientation == "landscape" {
        out.push_str(" noter-sheet--landscape");
    }
    out.push_str("\" id=\"");
    out.push_str(&page.id);
    out.push_str("\"><div class=\"noter-sheet__body\">");
    let context = Context { doc, trail: vec![format!("page:{}", page.id)] };
    for (i, block) in page.blocks.iter().enumerate() {
        if i > 0 {
            out.push('\n');
        }
        block_markup(&mut out, block, &page.orientation, &context);
    }
    out.push_str("</div></section>");
    out
}
