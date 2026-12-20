//! Inline formatting kept to the document's short list of tags: a port of
//! `sanitizeHtml` and `plainText` (src/shared/richtext.ts), output for
//! output the same (the differential tests hold it to the script).

use super::js::{is_js_ws, js_trim, push_escaped};

/// One match of `TAG` in richtext.ts:
/// `/<!--[\s\S]*?-->|<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g`.
struct Tag {
    start: usize,
    end: usize,
    /// The name's and the attributes' byte ranges; none for a comment.
    name: Option<(usize, usize)>,
    attrs: (usize, usize),
}

/// The first match of `TAG` at or after `from`. Scanned by hand rather
/// than with the `regex` crate (whose captures are slow): the pattern
/// never needs to backtrack — a quote with no partner fails the tag at
/// that `<` whatever went before it, as every other path does too.
fn next_tag(input: &str, from: usize) -> Option<Tag> {
    let b = input.as_bytes();
    let mut at = from;
    while let Some(k) = memchr::memchr(b'<', &b[at..]) {
        let i = at + k;
        at = i + 1;
        if b[i + 1..].starts_with(b"!--") {
            if let Some(close) = memchr::memmem::find(&b[i + 4..], b"-->") {
                let end = i + 4 + close + 3;
                return Some(Tag { start: i, end, name: None, attrs: (end, end) });
            }
            continue;
        }
        let mut j = i + 1;
        if b.get(j) == Some(&b'/') {
            j += 1;
        }
        if !b.get(j).is_some_and(u8::is_ascii_alphabetic) {
            continue;
        }
        let name_start = j;
        while b.get(j).is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'-') {
            j += 1;
        }
        let name_end = j;
        let found = loop {
            match b.get(j) {
                None => break None,
                Some(b'>') => break Some(j),
                Some(&q) if q == b'"' || q == b'\'' => match memchr::memchr(q, &b[j + 1..]) {
                    Some(close) => j += close + 2,
                    None => break None,
                },
                Some(_) => j += 1,
            }
        };
        if let Some(gt) = found {
            return Some(Tag { start: i, end: gt + 1, name: Some((name_start, name_end)), attrs: (name_end, gt) });
        }
    }
    None
}

/// `attribute(attrs, name)`: the first match of
/// `name\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))`, ASCII case ignored, no
/// word boundary; scanned by hand (the pattern never backtracks into a
/// different answer: a quote with no partner is read as a bare value).
fn attribute<'a>(attrs: &'a str, name: &str) -> Option<&'a str> {
    let b = attrs.as_bytes();
    let n = name.len();
    // The byte length of the JavaScript white space at `i`, or 0.
    let ws_at = |i: usize| -> usize {
        match b[i] {
            b'\t' | b'\n' | 0x0B | 0x0C | b'\r' | b' ' => 1,
            c if c < 0x80 => 0,
            _ => attrs[i..].chars().next().filter(|c| is_js_ws(*c)).map_or(0, char::len_utf8),
        }
    };
    let mut p = 0;
    while p + n <= b.len() {
        if !b[p..p + n].eq_ignore_ascii_case(name.as_bytes()) {
            p += 1;
            continue;
        }
        let mut j = p + n;
        while j < b.len() && ws_at(j) > 0 {
            j += ws_at(j);
        }
        if b.get(j) == Some(&b'=') {
            j += 1;
            while j < b.len() && ws_at(j) > 0 {
                j += ws_at(j);
            }
            if let Some(&q) = b.get(j) {
                if q == b'"' || q == b'\'' {
                    if let Some(close) = memchr::memchr(q, &b[j + 1..]) {
                        return Some(&attrs[j + 1..j + 1 + close]);
                    }
                }
                let mut k = j;
                while k < b.len() && b[k] != b'>' && ws_at(k) == 0 {
                    k += attrs[k..].chars().next().map_or(1, char::len_utf8);
                }
                if k > j {
                    return Some(&attrs[j..k]);
                }
            }
        }
        p += 1;
    }
    None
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
    let classes = attribute(attrs, "class").unwrap_or("");
    if !split_ws(classes).any(|c| c == "cmt") {
        return None;
    }
    let id = attribute(attrs, "data-c").unwrap_or("");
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
    let mut open: Vec<&'static str> = Vec::new();
    let mut skip_depth = 0usize;
    let mut skip_tag = "";
    let mut cursor = 0;

    macro_rules! piece {
        ($s:expr) => {{
            last_piece = Some(out.len());
            out.push_str($s);
        }};
    }

    let mut scan = 0;
    while let Some(found) = next_tag(input, scan) {
        scan = found.end;
        let raw = &input[cursor..found.start];
        if skip_depth == 0 && !raw.is_empty() {
            last_piece = Some(out.len());
            push_text(&mut out, raw);
        }
        cursor = found.end;
        let Some((name_start, name_end)) = found.name else { continue };
        let text = &input[found.start..found.end];
        let closing = text.starts_with("</");
        // No tag the lists name is longer than six letters: a longer one is passed over.
        if name_end - name_start > 8 {
            continue;
        }
        let mut buffer = [0u8; 8];
        let lower_bytes = &mut buffer[..name_end - name_start];
        lower_bytes.copy_from_slice(&input.as_bytes()[name_start..name_end]);
        lower_bytes.make_ascii_lowercase();
        let lower = std::str::from_utf8(lower_bytes).expect("a tag name is ASCII");
        let attrs = &input[found.attrs.0..found.attrs.1];

        if let Some(dropped) = drop_content(lower) {
            if closing {
                if skip_tag == dropped && skip_depth > 0 {
                    skip_depth -= 1;
                }
            } else if !text.ends_with("/>") {
                skip_tag = dropped;
                skip_depth += 1;
            }
            continue;
        }
        if skip_depth > 0 {
            continue;
        }
        let Some(name) = kept_name(lower) else {
            if breaks(lower) {
                let ends_br = last_piece.is_some_and(|at| out[at..].ends_with("<br>"));
                if last_piece.is_some() && !ends_br && (closing || lower == "br") {
                    piece!("<br>");
                }
            }
            continue;
        };
        if name == "br" {
            piece!("<br>");
            continue;
        }
        if closing {
            let Some(at) = open.iter().rposition(|tag| *tag == name) else { continue };
            for i in (at..open.len()).rev() {
                last_piece = Some(out.len());
                out.push_str("</");
                out.push_str(open[i]);
                out.push('>');
            }
            open.remove(at);
            continue;
        }
        if name == "a" {
            let Some(href) = safe_href(attribute(attrs, "href").unwrap_or("")) else { continue };
            let mention = split_ws(attribute(attrs, "class").unwrap_or("")).any(|c| c == "mention");
            let mut tag = String::from("<a href=\"");
            push_escaped(&mut tag, href);
            tag.push_str(if mention { "\" class=\"mention\">" } else { "\">" });
            piece!(&tag);
        } else {
            let kept: Vec<&str> = if has_class_list(name) {
                split_ws(attribute(attrs, "class").unwrap_or("")).filter(|c| class_allowed(name, c)).collect()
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
            last_piece = Some(out.len());
            out.push('<');
            out.push_str(name);
            if !kept.is_empty() {
                out.push_str(" class=\"");
                out.push_str(&kept.join(" "));
                out.push('"');
            }
            out.push('>');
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
