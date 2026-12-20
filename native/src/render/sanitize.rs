//! Inline formatting kept to the document's short list of tags: a port of
//! `sanitizeHtml` and `plainText` (src/shared/richtext.ts), output for
//! output the same (the differential tests hold it to the script).

use super::js::{ci, is_js_ws, js_trim, push_escaped, JS_WS};
use regex::Regex;
use std::sync::OnceLock;

/// `TAG` in richtext.ts.
fn tag_pattern() -> &'static Regex {
    static TAG: OnceLock<Regex> = OnceLock::new();
    TAG.get_or_init(|| Regex::new(r#"<!--[\s\S]*?-->|</?([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>"#).expect("the tag pattern compiles"))
}

/// `attribute(attrs, name)`: `name\s*=\s*("…"|'…'|bare)`, ASCII case ignored, no word boundary.
fn attribute_pattern(name: &str) -> Regex {
    Regex::new(&format!(r#"{}[{ws}]*=[{ws}]*("([^"]*)"|'([^']*)'|([^{ws}>]+))"#, ci(name), ws = JS_WS)).expect("an attribute pattern compiles")
}

fn attribute<'a>(attrs: &'a str, which: &Regex) -> Option<&'a str> {
    let found = which.captures(attrs)?;
    found.get(2).or_else(|| found.get(3)).or_else(|| found.get(4)).map(|m| m.as_str())
}

fn href_pattern() -> &'static Regex {
    static P: OnceLock<Regex> = OnceLock::new();
    P.get_or_init(|| attribute_pattern("href"))
}

fn class_pattern() -> &'static Regex {
    static P: OnceLock<Regex> = OnceLock::new();
    P.get_or_init(|| attribute_pattern("class"))
}

fn thread_pattern() -> &'static Regex {
    static P: OnceLock<Regex> = OnceLock::new();
    P.get_or_init(|| attribute_pattern("data-c"))
}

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

fn split_ws(value: &str) -> impl Iterator<Item = &str> {
    value.split(is_js_ws).filter(|part| !part.is_empty())
}

/// `commentAnchorId`: the thread id of `<span class="cmt" data-c="…">`.
fn comment_anchor_id(attrs: &str) -> Option<&str> {
    let classes = attribute(attrs, class_pattern()).unwrap_or("");
    if !split_ws(classes).any(|c| c == "cmt") {
        return None;
    }
    let id = attribute(attrs, thread_pattern()).unwrap_or("");
    let ok = !id.is_empty() && id.len() <= 48 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    ok.then_some(id)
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

fn has_class_list(tag: &str) -> bool {
    matches!(tag, "span" | "code" | "mark")
}

fn rename(lower: &str) -> &str {
    match lower {
        "strong" => "b",
        "em" => "i",
        "strike" => "s",
        "del" => "s",
        "ins" => "u",
        "var" => "i",
        "samp" => "code",
        "kbd" => "code",
        other => other,
    }
}

fn keep(name: &str) -> bool {
    matches!(name, "b" | "i" | "u" | "s" | "code" | "a" | "br" | "mark" | "sub" | "sup" | "span")
}

fn drop_content(lower: &str) -> bool {
    matches!(lower, "script" | "style" | "head" | "title" | "svg" | "iframe" | "object")
}

fn breaks(lower: &str) -> bool {
    matches!(lower, "p" | "div" | "br" | "li" | "tr" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6")
}

/// Text between tags: a bare `&` (not starting an entity) becomes `&amp;`.
fn push_text(out: &mut String, raw: &str) {
    let bytes = raw.as_bytes();
    let mut from = 0;
    for (i, &b) in bytes.iter().enumerate() {
        if b != b'&' {
            continue;
        }
        // &(?!#?[a-zA-Z0-9]{1,8};)
        let mut j = i + 1;
        if bytes.get(j) == Some(&b'#') {
            j += 1;
        }
        let start = j;
        while j < bytes.len() && bytes[j].is_ascii_alphanumeric() {
            j += 1;
        }
        let run = j - start;
        let entity = (1..=8).contains(&run) && bytes.get(j) == Some(&b';');
        if !entity {
            out.push_str(&raw[from..i]);
            out.push_str("&amp;");
            from = i + 1;
        }
    }
    out.push_str(&raw[from..]);
}

/// `sanitizeHtml(input)`.
pub fn sanitize_html(input: &str) -> String {
    if input.is_empty() {
        return String::new();
    }
    let mut out = String::with_capacity(input.len());
    // Where the last piece pushed begins, for "does the last piece end with <br>".
    let mut last_piece: Option<usize> = None;
    let mut open: Vec<String> = Vec::new();
    let mut skip_depth = 0usize;
    let mut skip_tag = String::new();
    let mut cursor = 0;

    macro_rules! piece {
        ($s:expr) => {{
            last_piece = Some(out.len());
            out.push_str($s);
        }};
    }

    for found in tag_pattern().captures_iter(input) {
        let whole = found.get(0).expect("a match");
        let raw = &input[cursor..whole.start()];
        if skip_depth == 0 && !raw.is_empty() {
            last_piece = Some(out.len());
            push_text(&mut out, raw);
        }
        cursor = whole.end();
        let Some(raw_name) = found.get(1) else { continue };
        let text = whole.as_str();
        let closing = text.starts_with("</");
        let lower = raw_name.as_str().to_ascii_lowercase();
        let attrs = found.get(2).map(|m| m.as_str()).unwrap_or("");

        if drop_content(&lower) {
            if closing {
                if skip_tag == lower && skip_depth > 0 {
                    skip_depth -= 1;
                }
            } else if !text.ends_with("/>") {
                skip_tag = lower;
                skip_depth += 1;
            }
            continue;
        }
        if skip_depth > 0 {
            continue;
        }
        let name = rename(&lower).to_string();
        if !keep(&name) {
            if breaks(&lower) {
                let ends_br = last_piece.is_some_and(|at| out[at..].ends_with("<br>"));
                if last_piece.is_some() && !ends_br && (closing || lower == "br") {
                    piece!("<br>");
                }
            }
            continue;
        }
        if name == "br" {
            piece!("<br>");
            continue;
        }
        if closing {
            let Some(at) = open.iter().rposition(|tag| *tag == name) else { continue };
            for i in (at..open.len()).rev() {
                let tag = format!("</{}>", open[i]);
                piece!(&tag);
            }
            open.remove(at);
            continue;
        }
        if name == "a" {
            let Some(href) = safe_href(attribute(attrs, href_pattern()).unwrap_or("")) else { continue };
            let mention = split_ws(attribute(attrs, class_pattern()).unwrap_or("")).any(|c| c == "mention");
            let mut tag = String::from("<a href=\"");
            push_escaped(&mut tag, href);
            tag.push_str(if mention { "\" class=\"mention\">" } else { "\">" });
            piece!(&tag);
        } else {
            let kept: Vec<&str> = if has_class_list(&name) {
                split_ws(attribute(attrs, class_pattern()).unwrap_or("")).filter(|c| class_allowed(&name, c)).collect()
            } else {
                Vec::new()
            };
            if name == "span" {
                if let Some(thread) = comment_anchor_id(attrs) {
                    let tag = format!("<span class=\"cmt\" data-c=\"{}\">", thread);
                    piece!(&tag);
                    open.push(name);
                    continue;
                }
                if kept.is_empty() {
                    continue;
                }
            }
            let tag = if kept.is_empty() { format!("<{}>", name) } else { format!("<{} class=\"{}\">", name, kept.join(" ")) };
            piece!(&tag);
        }
        open.push(name);
    }

    let rest = &input[cursor..];
    if skip_depth == 0 && !rest.is_empty() {
        push_text(&mut out, rest);
    }
    for tag in open.iter().rev() {
        out.push_str("</");
        out.push_str(tag);
        out.push('>');
    }
    // .replace(/(<br>)+$/, "").trim()
    while out.ends_with("<br>") {
        out.truncate(out.len() - 4);
    }
    let trimmed = js_trim(&out);
    if trimmed.len() == out.len() {
        out
    } else {
        trimmed.to_string()
    }
}

fn starts_ci(bytes: &[u8], at: usize, word: &[u8]) -> bool {
    bytes.len() >= at + word.len() && bytes[at..at + word.len()].eq_ignore_ascii_case(word)
}

/// `plainText(html)`: the words, markup off, entities read, spaces collapsed.
pub fn plain_text(html: &str) -> String {
    if !html.contains(['<', '&']) && !html.contains(|c: char| is_js_ws(c) && c != ' ') && !html.contains("  ") {
        return js_trim(html).to_string();
    }
    // 1. <(br|/p|/div|/li)[^>]*>  ->  " "
    let bytes = html.as_bytes();
    let mut step1 = String::with_capacity(html.len());
    let mut from = 0;
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' && (starts_ci(bytes, i + 1, b"br") || starts_ci(bytes, i + 1, b"/p") || starts_ci(bytes, i + 1, b"/div") || starts_ci(bytes, i + 1, b"/li")) {
            if let Some(end) = html[i..].find('>') {
                step1.push_str(&html[from..i]);
                step1.push(' ');
                i += end + 1;
                from = i;
                continue;
            }
            break;
        }
        i += 1;
    }
    step1.push_str(&html[from..]);
    // 2. <[^>]*>  ->  ""
    let mut step2 = String::with_capacity(step1.len());
    let mut rest = step1.as_str();
    while let Some(at) = rest.find('<') {
        match rest[at..].find('>') {
            Some(end) => {
                step2.push_str(&rest[..at]);
                rest = &rest[at + end + 1..];
            }
            None => break,
        }
    }
    step2.push_str(rest);
    // 3. &(#?[a-zA-Z0-9]+);  ->  the character, for the few it knows
    let b = step2.as_bytes();
    let mut step3 = String::with_capacity(step2.len());
    let mut from = 0;
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'&' {
            i += 1;
            continue;
        }
        let mut j = i + 1;
        if b.get(j) == Some(&b'#') {
            j += 1;
        }
        let start = j;
        while j < b.len() && b[j].is_ascii_alphanumeric() {
            j += 1;
        }
        if j > start && b.get(j) == Some(&b';') {
            let code = step2[i + 1..j].to_ascii_lowercase();
            let rep = match code.as_str() {
                "amp" => Some("&"),
                "lt" => Some("<"),
                "gt" => Some(">"),
                "quot" => Some("\""),
                "apos" | "#39" => Some("'"),
                "nbsp" => Some(" "),
                _ => None,
            };
            if let Some(rep) = rep {
                step3.push_str(&step2[from..i]);
                step3.push_str(rep);
                from = j + 1;
            }
            i = j + 1;
            continue;
        }
        i += 1;
    }
    step3.push_str(&step2[from..]);
    js_trim(&super::js::collapse_ws(&step3)).to_string()
}
