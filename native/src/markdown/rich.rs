//! `src/shared/richtext.ts`: `escapeHtml`, `sanitizeHtml`, `plainText`.

use super::js::{is_ws, js_re, trim};

pub fn escape_html(value: &str) -> String {
    if !value.bytes().any(|b| matches!(b, b'&' | b'<' | b'>' | b'"')) {
        return value.to_owned();
    }
    let mut out = String::with_capacity(value.len() + 8);
    for c in value.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(c),
        }
    }
    out
}

const KEEP: &[&str] = &["b", "i", "u", "s", "code", "a", "br", "mark", "sub", "sup", "span"];
const DROP_CONTENT: &[&str] = &["script", "style", "head", "title", "svg", "iframe", "object"];
const VOID: &[&str] = &["br", "img", "hr", "input", "meta", "link"];
const BREAKS: &[&str] = &["p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6"];
const COLOURS: &[&str] = &["grey", "red", "orange", "amber", "green", "teal", "blue", "violet", "pink"];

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

/// The classes a tag may keep (`CLASSES`); None: the tag keeps none.
fn class_allowed(name: &str, class: &str) -> Option<bool> {
    match name {
        "span" => Some(
            matches!(class, "badge" | "badge-blue" | "badge-green" | "badge-amber" | "badge-red" | "badge-grey" | "para" | "indent" | "tag")
                || class.strip_prefix("c-").is_some_and(|id| COLOURS.contains(&id))
                || class.strip_prefix("tag-").is_some_and(|id| COLOURS.contains(&id)),
        ),
        "code" => Some(class == "full"),
        "mark" => Some(class.strip_prefix("hl-").is_some_and(|id| COLOURS.contains(&id))),
        _ => None,
    }
}

fn safe_href(value: &str) -> Option<&str> {
    let trimmed = trim(value);
    let lower = trimmed.get(..7).unwrap_or(trimmed).to_ascii_lowercase();
    let ok = lower.starts_with("http:") || lower.starts_with("https:") || lower.starts_with("mailto:") || lower.starts_with("file:") || trimmed.starts_with('#') || trimmed.starts_with('/') || trimmed.starts_with('.');
    ok.then_some(trimmed)
}

/// `attribute(attrs, name)` for the three names asked for.
fn attribute<'a>(attrs: &'a str, name: &str) -> Option<&'a str> {
    let re = match name {
        "href" => js_re!(r#"href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))"#, i),
        "class" => js_re!(r#"class\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))"#, i),
        "data-c" => js_re!(r#"data-c\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))"#, i),
        _ => unreachable!(),
    };
    let caps = re.captures(attrs)?;
    caps.get(2).or(caps.get(3)).or(caps.get(4)).map(|m| m.as_str())
}

fn split_ws(s: &str) -> impl Iterator<Item = &str> {
    // `split(/\s+/)`: the empty pieces only ever fail the class tests.
    s.split(is_ws)
}

fn comment_anchor_id(attrs: &str) -> Option<&str> {
    if !split_ws(attribute(attrs, "class").unwrap_or("")).any(|c| c == "cmt") {
        return None;
    }
    let id = attribute(attrs, "data-c").unwrap_or("");
    let ok = !id.is_empty() && id.len() <= 48 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    ok.then_some(id)
}

/// `text()` in sanitizeHtml: a bare `&` escaped, entities left alone.
fn escape_bare_amp(raw: &str, out: &mut String) {
    let b = raw.as_bytes();
    let mut start = 0;
    for (i, &c) in b.iter().enumerate() {
        if c != b'&' {
            continue;
        }
        let entity = |from: usize| {
            let run = b[from..].iter().take(9).take_while(|x| x.is_ascii_alphanumeric()).count();
            (1..=8).contains(&run) && b.get(from + run) == Some(&b';')
        };
        let ok = (b.get(i + 1) == Some(&b'#') && entity(i + 2)) || entity(i + 1);
        if !ok {
            out.push_str(&raw[start..i]);
            out.push_str("&amp;");
            start = i + 1;
        }
    }
    out.push_str(&raw[start..]);
}

struct Out {
    text: String,
    last: usize,
    count: usize,
}

impl Out {
    fn push(&mut self, piece: &str) {
        self.last = self.text.len();
        self.text.push_str(piece);
        self.count += 1;
    }
}

pub fn sanitize_html(input: &str) -> String {
    if input.is_empty() {
        return String::new();
    }
    let tag = js_re!(r#"<!--[\s\S]*?-->|<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>"#);
    let mut out = Out { text: String::with_capacity(input.len()), last: 0, count: 0 };
    let mut open: Vec<String> = Vec::new();
    let mut skip_depth = 0usize;
    let mut skip_tag = String::new();
    let mut cursor = 0;
    let text = |raw: &str, out: &mut Out, skip_depth: usize| {
        if skip_depth > 0 || raw.is_empty() {
            return;
        }
        let mut piece = String::with_capacity(raw.len());
        escape_bare_amp(raw, &mut piece);
        out.push(&piece);
    };
    for caps in tag.captures_iter(input) {
        let whole = caps.get(0).unwrap();
        text(&input[cursor..whole.start()], &mut out, skip_depth);
        cursor = whole.end();
        let Some(raw_name) = caps.get(1) else { continue };
        let whole = whole.as_str();
        let attrs = caps.get(2).map_or("", |m| m.as_str());
        let closing = whole.starts_with("</");
        let lower = raw_name.as_str().to_ascii_lowercase();
        if DROP_CONTENT.contains(&lower.as_str()) {
            if closing {
                if skip_tag == lower && skip_depth > 0 {
                    skip_depth -= 1;
                }
            } else if !whole.ends_with("/>") {
                skip_tag = lower;
                skip_depth += 1;
            }
            continue;
        }
        if skip_depth > 0 {
            continue;
        }
        let name = rename(&lower).to_owned();
        if !KEEP.contains(&name.as_str()) {
            if BREAKS.contains(&lower.as_str()) && out.count > 0 && !out.text[out.last..].ends_with("<br>") && (closing || lower == "br") {
                out.push("<br>");
            }
            continue;
        }
        if VOID.contains(&name.as_str()) {
            out.push("<br>");
            continue;
        }
        if closing {
            let Some(at) = open.iter().rposition(|entry| *entry == name) else { continue };
            for i in (at..open.len()).rev() {
                let piece = format!("</{}>", open[i]);
                out.push(&piece);
            }
            open.remove(at);
            continue;
        }
        if name == "a" {
            let Some(href) = safe_href(attribute(attrs, "href").unwrap_or("")) else { continue };
            let mention = split_ws(attribute(attrs, "class").unwrap_or("")).any(|c| c == "mention");
            let piece = if mention { format!("<a href=\"{}\" class=\"mention\">", escape_html(href)) } else { format!("<a href=\"{}\">", escape_html(href)) };
            out.push(&piece);
        } else {
            let kept: Vec<&str> = match class_allowed(&name, "") {
                Some(_) => split_ws(attribute(attrs, "class").unwrap_or("")).filter(|c| class_allowed(&name, c) == Some(true)).collect(),
                None => Vec::new(),
            };
            if name == "span" {
                if let Some(thread) = comment_anchor_id(attrs) {
                    let piece = format!("<span class=\"cmt\" data-c=\"{thread}\">");
                    out.push(&piece);
                    open.push(name);
                    continue;
                }
            }
            if name == "span" && kept.is_empty() {
                continue;
            }
            let piece = if kept.is_empty() { format!("<{name}>") } else { format!("<{name} class=\"{}\">", kept.join(" ")) };
            out.push(&piece);
        }
        open.push(name);
    }
    text(&input[cursor..], &mut out, skip_depth);
    for i in (0..open.len()).rev() {
        let piece = format!("</{}>", open[i]);
        out.push(&piece);
    }
    let mut joined = out.text.as_str();
    while let Some(rest) = joined.strip_suffix("<br>") {
        joined = rest;
    }
    trim(joined).to_owned()
}

fn starts_with_ci(s: &[u8], prefix: &[u8]) -> bool {
    s.len() >= prefix.len() && s[..prefix.len()].eq_ignore_ascii_case(prefix)
}

/// `plainText`: the words, with the markup taken off.
pub fn plain_text(html: &str) -> String {
    let mut s: std::borrow::Cow<str> = html.into();
    if s.contains('<') {
        // `<(br|\/p|\/div|\/li)[^>]*>` → " ", then `<[^>]*>` → "".
        let mut first = String::with_capacity(s.len());
        let b = s.as_bytes();
        let mut i = 0;
        let mut start = 0;
        while let Some(at) = memchr(b'<', b, i) {
            let rest = &b[at + 1..];
            let len = [&b"br"[..], b"/p", b"/div", b"/li"].iter().find(|p| starts_with_ci(rest, p)).map(|p| p.len());
            if let Some(len) = len {
                if let Some(close) = memchr(b'>', b, at + 1 + len) {
                    first.push_str(&s[start..at]);
                    first.push(' ');
                    start = close + 1;
                    i = close + 1;
                    continue;
                }
                break;
            }
            i = at + 1;
        }
        first.push_str(&s[start..]);
        let mut second = String::with_capacity(first.len());
        let b = first.as_bytes();
        let mut start = 0;
        let mut i = 0;
        while let Some(at) = memchr(b'<', b, i) {
            match memchr(b'>', b, at + 1) {
                Some(close) => {
                    second.push_str(&first[start..at]);
                    start = close + 1;
                    i = close + 1;
                }
                None => break,
            }
        }
        second.push_str(&first[start..]);
        s = second.into();
    }
    if s.contains('&') {
        let re = js_re!(r"&(#?[a-zA-Z0-9]+);");
        let decoded = re.replace_all(&s, |caps: &regex::Captures| {
            match caps[1].to_ascii_lowercase().as_str() {
                "amp" => "&",
                "lt" => "<",
                "gt" => ">",
                "quot" => "\"",
                "apos" | "#39" => "'",
                "nbsp" => " ",
                _ => return caps[0].to_owned(),
            }
            .to_owned()
        });
        s = decoded.into_owned().into();
    }
    // `\s+` → " ", then trim.
    let mut out = String::with_capacity(s.len());
    let mut in_space = false;
    for c in trim(&s).chars() {
        if is_ws(c) {
            if !in_space {
                out.push(' ');
            }
            in_space = true;
        } else {
            out.push(c);
            in_space = false;
        }
    }
    out
}

pub fn memchr(needle: u8, hay: &[u8], from: usize) -> Option<usize> {
    if from >= hay.len() {
        return None;
    }
    hay[from..].iter().position(|&b| b == needle).map(|p| p + from)
}
