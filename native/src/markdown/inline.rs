//! `parseInline` (src/shared/markdown.ts): Markdown inline text as
//! rich-text HTML, before sanitising.

use super::js::{char_at, char_before, decode_uri, encode_component, is_alnum_unit, is_ascii_punct, is_ws, js_re, trim};
use super::rich::escape_html;

fn find(src: &str, needle: &str, from: usize) -> Option<usize> {
    src.get(from..)?.find(needle).map(|at| at + from)
}

fn is_special(b: u8) -> bool {
    matches!(b, b'\\' | b'\n' | b'`' | b'%' | b'[' | b'!' | b'<' | b'*' | b'_' | b'~' | b'=' | b'#' | b'&')
}

const DELIMITERS: &[(&str, &str)] = &[("**", "b"), ("__", "b"), ("~~", "s"), ("==", "mark"), ("*", "i"), ("_", "i")];

/// `^…` strings of the `/^(a|b)/i` kind: ASCII case-insensitive prefixes.
fn starts_ci(s: &str, prefixes: &[&str]) -> bool {
    prefixes.iter().any(|p| s.len() >= p.len() && s.as_bytes()[..p.len()].eq_ignore_ascii_case(p.as_bytes()))
}

/// `s.replace(/[?#].*$/, "")` and the like: cut at the first of `marks`
/// from which no line terminator follows (`.` stops at them).
pub fn cut_tail(s: &str, marks: &[char]) -> String {
    for (at, c) in s.char_indices() {
        if marks.contains(&c) && !s[at + c.len_utf8()..].chars().any(super::js::is_lt) {
            return s[..at].to_owned();
        }
    }
    s.to_owned()
}

/// `s.replace(/^.*\//, "")`: drops up to the last `/` before any line terminator.
pub fn after_last_slash(s: &str) -> &str {
    let line_end = s.find(super::js::is_lt).unwrap_or(s.len());
    match s[..line_end].rfind('/') {
        Some(at) => &s[at + 1..],
        None => s,
    }
}

fn strip_suffix_ci<'a>(s: &'a str, suffix: &str) -> &'a str {
    if s.len() >= suffix.len() && s.is_char_boundary(s.len() - suffix.len()) && s[s.len() - suffix.len()..].eq_ignore_ascii_case(suffix) {
        &s[..s.len() - suffix.len()]
    } else {
        s
    }
}

pub fn is_image_file(s: &str) -> bool {
    js_re!(r"\.(png|jpe?g|gif|webp|avif|bmp|svg)$", i).is_match(s)
}

pub fn parse_inline(src: &str) -> String {
    let b = src.as_bytes();
    let n = b.len();
    let mut out = String::with_capacity(n + 16);
    let mut i = 0;
    while i < n {
        let c = b[i];

        if c == b'\\' && i + 1 < n {
            let next = b[i + 1];
            if next == b'\n' {
                out.push_str("<br>");
                i += 2;
                continue;
            }
            if is_ascii_punct(next) {
                out.push_str(&escape_html(&src[i + 1..i + 2]));
                i += 2;
                continue;
            }
        }

        if c == b'\n' {
            let kept = out.trim_end_matches(' ').len();
            out.truncate(kept);
            out.push_str("<br>");
            i += 1;
            continue;
        }

        if c == b'`' {
            let mut ticks = 0;
            while i + ticks < n && b[i + ticks] == b'`' {
                ticks += 1;
            }
            let fence = &src[i..i + ticks];
            let mut close = find(src, fence, i + ticks);
            while let Some(at) = close {
                if b.get(at + ticks) != Some(&b'`') {
                    break;
                }
                let mut skip = at;
                while skip < n && b[skip] == b'`' {
                    skip += 1;
                }
                close = find(src, fence, skip);
            }
            if let Some(at) = close {
                let body = src[i + ticks..at].replace('\n', " ");
                let body = if body.starts_with(' ') && body.ends_with(' ') && !trim(&body).is_empty() { &body[1..body.len() - 1] } else { &body[..] };
                out.push_str("<code>");
                out.push_str(&escape_html(body));
                out.push_str("</code>");
                i = at + ticks;
                continue;
            }
            out.push_str(fence);
            i += ticks;
            continue;
        }

        if src[i..].starts_with("%%") {
            if let Some(close) = find(src, "%%", i + 2) {
                i = close + 2;
                continue;
            }
        }

        if src[i..].starts_with("![[") || src[i..].starts_with("[[") {
            let open = if c == b'!' { 3 } else { 2 };
            if let Some(close) = find(src, "]]", i + open) {
                if !src[i + open..close].contains('\n') {
                    let inner = src[i + open..close].replace("\\|", "|");
                    let bar = inner.find('|');
                    let target = trim(bar.map_or(&inner[..], |at| &inner[..at]));
                    let alias = bar.map_or("", |at| trim(&inner[at + 1..]));
                    if !target.is_empty() {
                        out.push_str("<a href=\"#wiki:");
                        out.push_str(&encode_component(target));
                        out.push_str("\">");
                        out.push_str(&escape_html(if alias.is_empty() { target } else { alias }));
                        out.push_str("</a>");
                        i = close + 2;
                        continue;
                    }
                }
            }
        }

        if c == b'[' || (c == b'!' && b.get(i + 1) == Some(&b'[')) {
            if let Some(link) = read_link(src, if c == b'!' { i + 1 } else { i }) {
                let url = trim(&link.url);
                let pictured = if c != b'!' { js_re!(r"^\s*!\[([^\]]*)\]\([^)]*\)\s*$").captures(&link.text) } else { None };
                let label = if c == b'!' {
                    escape_html(&link.text)
                } else if let Some(p) = &pictured {
                    escape_html(&p[1])
                } else {
                    parse_inline(&link.text)
                };
                let web = starts_ci(url, &["http:", "https:", "mailto:", "data:"]);
                if !(web || url.starts_with('#'))
                    && !url.is_empty()
                    && (c == b'!'
                        || is_image_file(&cut_tail(url, &['?', '#']))
                        || (!js_re!(r"\.md(#.*)?$", i).is_match(&cut_tail(url, &['?'])) && js_re!(r"\.[a-z0-9]{1,5}$", i).is_match(url)))
                {
                    out.push_str(&label);
                    i = link.end;
                    continue;
                }
                if web {
                    if starts_ci(url, &["data:"]) {
                        out.push_str(&label);
                    } else {
                        out.push_str("<a href=\"");
                        out.push_str(&escape_html(url));
                        out.push_str("\">");
                        out.push_str(&if label.is_empty() { escape_html(url) } else { label });
                        out.push_str("</a>");
                    }
                } else if url.starts_with('#') || url.is_empty() {
                    out.push_str(&label);
                } else {
                    let decoded = decode_uri(url);
                    let no_hash = cut_tail(&decoded, &['#']);
                    let target = strip_suffix_ci(after_last_slash(&no_hash), ".md");
                    if target.is_empty() {
                        out.push_str(&label);
                    } else {
                        out.push_str("<a href=\"#wiki:");
                        out.push_str(&encode_component(target));
                        out.push_str("\">");
                        out.push_str(&if label.is_empty() { escape_html(target) } else { label });
                        out.push_str("</a>");
                    }
                }
                i = link.end;
                continue;
            }
        }

        if c == b'<' {
            let rest = &src[i..];
            if let Some(auto) = js_re!(r"^<((?:https?|mailto):[^\s<>]+)>", i).captures(rest) {
                let url = escape_html(&auto[1]);
                out.push_str(&format!("<a href=\"{url}\">{url}</a>"));
                i += auto[0].len();
                continue;
            }
            if let Some(tag) = js_re!(r"^<(\/?)(b|i|u|s|em|strong|code|mark|sub|sup|br|kbd|del|ins|strike)\s*\/?>", i).find(rest) {
                let lower: String = tag.as_str().to_lowercase().chars().filter(|c| !is_ws(*c)).collect();
                out.push_str(&lower);
                i += tag.len();
                continue;
            }
            if let Some(span) = js_re!(r#"^<span class="([\w -]+)">|^<\/span>"#, i).find(rest) {
                out.push_str(span.as_str());
                i += span.len();
                continue;
            }
        }

        let mut matched = false;
        for (delimiter, tag) in DELIMITERS {
            if !src[i..].starts_with(delimiter) {
                continue;
            }
            let Some(wrapped) = try_delimited(src, i, delimiter) else { continue };
            out.push_str(&format!("<{tag}>{}</{tag}>", parse_inline(&src[i + delimiter.len()..wrapped])));
            i = wrapped + delimiter.len();
            matched = true;
            break;
        }
        if matched {
            continue;
        }

        if c == b'#' && (i == 0 || char_before(src, i).is_some_and(is_ws)) {
            if let Some(tag) = js_re!(r"^#([\p{L}\p{N}_/-]+)").captures(&src[i..]) {
                if tag[1].bytes().any(|d| !d.is_ascii_digit()) {
                    out.push_str("<span class=\"tag\">#");
                    out.push_str(&escape_html(&tag[1]));
                    out.push_str("</span>");
                    i += tag[0].len();
                    continue;
                }
            }
        }

        if c == b'&' {
            if let Some(entity) = js_re!(r"^&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,8});", i).find(&src[i..]) {
                out.push_str(entity.as_str());
                i += entity.len();
                continue;
            }
        }

        let mut end = i + 1;
        while end < n && !is_special(b[end]) {
            end += 1;
        }
        out.push_str(&escape_html(&src[i..end]));
        i = end;
    }
    out
}

fn is_ws_at(src: &str, at: usize) -> bool {
    char_at(src, at).is_some_and(is_ws)
}

/// Where the closing delimiter is, or None when this one opens nothing.
fn try_delimited(src: &str, at: usize, delimiter: &str) -> Option<usize> {
    let b = src.as_bytes();
    let n = b.len();
    let d = delimiter.as_bytes();
    let from = at + d.len();
    if from >= n || is_ws_at(src, from) {
        return None;
    }
    if d[0] == b'_' && at > 0 && is_alnum_unit(char_before(src, at)) {
        return None;
    }
    let mut j = from;
    while j < n {
        let c = b[j];
        if c == b'\\' {
            j += 2;
            continue;
        }
        if c == b'`' {
            let mut ticks = 0;
            while j + ticks < n && b[j + ticks] == b'`' {
                ticks += 1;
            }
            j = match find(src, &src[j..j + ticks], j + ticks) {
                Some(close) => close + ticks,
                None => j + ticks,
            };
            continue;
        }
        if b[j..].starts_with(b"[[") {
            if let Some(close) = find(src, "]]", j) {
                j = close + 2;
                continue;
            }
        }
        if b[j..].starts_with(d) && j > from && !char_before(src, j).is_some_and(is_ws) {
            if d.len() == 1 && b.get(j + 1) == Some(&d[0]) {
                let double = format!("{delimiter}{delimiter}");
                if let Some(inner) = try_delimited(src, j, &double) {
                    j = inner + 2;
                    continue;
                }
                j += 2;
                continue;
            }
            if d[0] == b'_' && j + d.len() < n && is_alnum_unit(char_at(src, j + d.len())) {
                j += 1;
                continue;
            }
            return Some(j);
        }
        j += 1;
    }
    None
}

struct Link {
    text: String,
    url: String,
    end: usize,
}

/// `[text](url)` starting at `at` (the `[`), with nested brackets in the text.
fn read_link(src: &str, at: usize) -> Option<Link> {
    let b = src.as_bytes();
    let n = b.len();
    let mut depth: i64 = 0;
    let mut j = at;
    while j < n {
        let c = b[j];
        if c == b'\\' {
            j += 2;
            continue;
        }
        if c == b'[' {
            depth += 1;
        } else if c == b']' {
            depth -= 1;
            if depth == 0 {
                break;
            }
        }
        j += 1;
    }
    if depth != 0 || b.get(j + 1) != Some(&b'(') {
        return None;
    }
    let text = src[at + 1..j].to_owned();
    let mut k = j + 2;
    if b.get(k) == Some(&b'<') {
        let close = find(src, ">", k)?;
        let url = src[k + 1..close].to_owned();
        k = close + 1;
        let paren = find(src, ")", k)?;
        return Some(Link { text, url, end: paren + 1 });
    }
    let start = k;
    let mut parens = 0;
    while k < n {
        let c = b[k];
        if c == b'(' {
            parens += 1;
        } else if c == b')' {
            if parens == 0 {
                break;
            }
            parens -= 1;
        } else if c == b' ' && parens == 0 {
            let close = find(src, ")", k)?;
            return Some(Link { text, url: src[start..k].to_owned(), end: close + 1 });
        }
        k += 1;
    }
    if k >= n {
        return None;
    }
    Some(Link { text, url: src[start..k].to_owned(), end: k + 1 })
}
