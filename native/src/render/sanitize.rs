//! Inline formatting kept to the document's short list of tags: a port of
//! `sanitizeHtml` and `plainText` (src/shared/richtext.ts), output for
//! output the same (the differential tests hold it to the script).

use super::js::{is_js_ws, js_trim};
use super::tags::{attribute, TagScanner};
use crate::encode::escape_html;
use crate::markdown::js::js_re;

/// `safeHref`: http(s), mailto, file, `#`, `/` or `.`, case ignored.
fn safe_href(value: &str) -> Option<&str> {
    let trimmed = js_trim(value);
    let lower = |prefix: &str| trimmed.len() >= prefix.len() && trimmed.as_bytes()[..prefix.len()].eq_ignore_ascii_case(prefix.as_bytes());
    if lower("http:") || lower("https:") || lower("mailto:") || lower("file:") || trimmed.starts_with('#') || trimmed.starts_with('/') || trimmed.starts_with('.') {
        Some(trimmed)
    } else {
        None
    }
}

fn classes(attrs: &str) -> Vec<String> {
    attribute(attrs, "class").map_or_else(Vec::new, |value| value.split(is_js_ws).filter(|part| !part.is_empty()).map(str::to_owned).collect())
}

/// `commentAnchorId`: the thread id of `<span class="cmt" data-c="…">`.
fn comment_anchor_id(attrs: &str) -> Option<String> {
    if !classes(attrs).iter().any(|c| c == "cmt") {
        return None;
    }
    let id = attribute(attrs, "data-c")?;
    let ok = !id.is_empty() && id.len() <= 48 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    ok.then(|| id.into_owned())
}

const COLOURS: [&str; 9] = ["grey", "red", "orange", "amber", "green", "teal", "blue", "violet", "pink"];

fn class_allowed(tag: &str, class: &str) -> bool {
    match tag {
        "span" => {
            matches!(class, "badge" | "badge-blue" | "badge-green" | "badge-amber" | "badge-red" | "badge-grey" | "para" | "indent" | "tag")
                || class.strip_prefix("c-").is_some_and(|c| COLOURS.contains(&c))
                || class.strip_prefix("tag-").is_some_and(|c| COLOURS.contains(&c))
        }
        "code" => class == "full",
        "mark" => class.strip_prefix("hl-").is_some_and(|c| COLOURS.contains(&c)),
        _ => false,
    }
}

/// `RENAME[lower] ?? lower` when the result is in `KEEP`; None for a tag that is not kept.
fn kept_name(lower: &str) -> Option<&'static str> {
    Some(match lower {
        "strong" | "b" => "b",
        "em" | "var" | "i" => "i",
        "strike" | "del" | "s" => "s",
        "ins" | "u" => "u",
        "samp" | "kbd" | "code" => "code",
        "a" => "a",
        "br" => "br",
        "mark" => "mark",
        "sub" => "sub",
        "sup" => "sup",
        "span" => "span",
        _ => return None,
    })
}

/// `DROP_CONTENT`: the tag, when its content goes with it.
fn drop_content(lower: &str) -> Option<&'static str> {
    ["script", "style", "head", "title", "svg", "iframe", "object"].into_iter().find(|tag| *tag == lower)
}

fn breaks(lower: &str) -> bool {
    matches!(lower, "p" | "div" | "li" | "tr" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6")
}

/// `escapeText`, text between tags: entities stay as they are written, anything else that is markup is escaped.
fn push_text(out: &mut String, raw: &str) {
    let bytes = raw.as_bytes();
    let mut from = 0;
    for (i, &b) in bytes.iter().enumerate() {
        let written = match b {
            b'<' => "&lt;",
            b'>' => "&gt;",
            b'&' if !starts_entity(&bytes[i + 1..]) => "&amp;",
            _ => continue,
        };
        out.push_str(&raw[from..i]);
        out.push_str(written);
        from = i + 1;
    }
    out.push_str(&raw[from..]);
}

/// `#?[a-zA-Z0-9]{1,8};` right after an `&`.
fn starts_entity(after: &[u8]) -> bool {
    let name = after.strip_prefix(b"#").unwrap_or(after);
    let run = name.iter().take(9).take_while(|b| b.is_ascii_alphanumeric()).count();
    (1..=8).contains(&run) && name.get(run) == Some(&b';')
}

/// Whether a `<b>` says it is not bold (`font-weight: normal`), as the one Google Docs wraps all it copies in.
fn not_bold(attrs: &str) -> bool {
    attribute(attrs, "style").is_some_and(|style| js_re!(r"font-weight\s*:\s*(normal|400)", i).is_match(&style))
}

/// `startTag`: the start tag as the document writes it; None for one that is dropped.
fn start_tag(name: &str, attrs: &str) -> Option<String> {
    if name == "a" {
        let href = attribute(attrs, "href")?;
        let href = escape_html(safe_href(&href)?);
        let mention = if classes(attrs).iter().any(|c| c == "mention") { " class=\"mention\"" } else { "" };
        return Some(format!("<a href=\"{href}\"{mention}>"));
    }
    if name == "span" {
        if let Some(thread) = comment_anchor_id(attrs) {
            return Some(format!("<span class=\"cmt\" data-c=\"{thread}\">"));
        }
    }
    if name == "b" && not_bold(attrs) {
        return None;
    }
    let kept: Vec<String> = classes(attrs).into_iter().filter(|c| class_allowed(name, c)).collect();
    match (kept.is_empty(), name) {
        (false, _) => Some(format!("<{name} class=\"{}\">", kept.join(" "))),
        (true, "span") => None,
        (true, _) => Some(format!("<{name}>")),
    }
}

/// How many tags may be open at once (`DEEPEST`).
const DEEPEST: usize = 100;

/// `sanitizeHtml(input)`.
pub fn sanitize_html(input: &str) -> String {
    if !input.bytes().any(|b| matches!(b, b'<' | b'>' | b'&')) {
        return js_trim(input).to_string();
    }
    let mut out = String::with_capacity(input.len());
    // A tag that is open, and whether it was written.
    let mut open: Vec<(&'static str, bool)> = Vec::new();
    let mut skip = ("", 0usize);
    let mut cursor = 0;
    // Whether the line being written has words.
    let mut words = false;

    for tag in TagScanner::new(input) {
        if skip.1 == 0 {
            let raw = &input[cursor..tag.start];
            push_text(&mut out, raw);
            words |= !js_trim(raw).is_empty();
        }
        cursor = tag.end;
        // No tag the lists name is longer than six letters.
        if tag.name.is_empty() || tag.name.len() > 8 {
            continue;
        }
        let lower = tag.name.to_ascii_lowercase();
        let dropped = if skip.1 > 0 { (skip.0 == lower).then_some(skip.0) } else { drop_content(&lower) };
        if let Some(name) = dropped {
            if tag.closing {
                skip.1 = skip.1.saturating_sub(1);
            } else if !tag.self_closing {
                skip = (name, skip.1 + 1);
            }
            continue;
        }
        if skip.1 > 0 {
            continue;
        }
        let Some(name) = kept_name(&lower) else {
            // Block-level markup still starts a line and ends one, and a cell stands apart from the last.
            if breaks(&lower) {
                if if tag.closing { !out.is_empty() && !out.ends_with("<br>") } else { words } {
                    out.push_str("<br>");
                    words = false;
                }
            } else if !tag.closing && matches!(lower.as_str(), "td" | "th") && words && !out.ends_with(is_js_ws) {
                out.push(' ');
            }
            continue;
        };
        if name == "br" {
            out.push_str("<br>");
            words = false;
            continue;
        }
        if tag.closing {
            let Some(at) = open.iter().rposition(|entry| entry.0 == name) else { continue };
            // Close everything opened inside it, innermost first. A dropped tag has nothing to close.
            let end = if open[at].1 { open.len() } else { at + 1 };
            let inside: Vec<_> = open.drain(at..end).collect();
            close_all(&mut out, &inside);
            continue;
        }
        if open.len() >= DEEPEST {
            continue;
        }
        let start = start_tag(name, tag.attrs);
        out.push_str(start.as_deref().unwrap_or(""));
        open.push((name, start.is_some()));
    }

    if skip.1 == 0 {
        push_text(&mut out, &input[cursor..]);
    }
    close_all(&mut out, &open);
    // Without the line breaks and white space it ends with, and the white space it starts with.
    let mut end = out.trim_end_matches(is_js_ws);
    while let Some(rest) = end.strip_suffix("<br>") {
        end = rest.trim_end_matches(is_js_ws);
    }
    js_trim(end).to_string()
}

fn close_all(out: &mut String, open: &[(&'static str, bool)]) {
    for (name, _) in open.iter().rev().filter(|entry| entry.1) {
        out.push_str("</");
        out.push_str(name);
        out.push('>');
    }
}
