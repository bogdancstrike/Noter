//! `src/shared/mdhtml.ts`: block-level HTML in a Markdown file, as blocks.

use super::blocks::{divider, heading, image, image_source, paragraph, set};
use super::emphasis::wrapped;
use super::js::{is_ws, js_re, trim};
use super::json::V;

pub fn is_html_block(line: &str) -> bool {
    js_re!(r"^ {0,3}<(p|div|h[1-6]|img|picture|a|center|details|summary|br|hr|table|figure)(\s|>|\/>|$)", i).is_match(line)
}

/// `decodeEntities` (src/shared/htmltext.ts). Half a surrogate pair, which only JavaScript can hold, is U+FFFD.
fn decode_entities(text: &str) -> String {
    if !text.contains('&') {
        return text.to_owned();
    }
    let named = |lower: &str| match lower {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        "nbsp" => Some('\u{A0}'),
        _ => None,
    };
    js_re!(r"&(#x[0-9a-f]+|#\d+|[a-z]+\d*);", i)
        .replace_all(text, |caps: &regex::Captures| {
            let lower = caps[1].to_ascii_lowercase();
            let found = match lower.strip_prefix('#') {
                Some(number) => {
                    let code = number.strip_prefix('x').map_or_else(|| number.parse::<u32>(), |hex| u32::from_str_radix(hex, 16));
                    code.ok().filter(|code| (1..=0x10_FFFF).contains(code)).map(|code| char::from_u32(code).unwrap_or('\u{FFFD}'))
                }
                None => named(&lower),
            };
            found.map_or_else(|| caps[0].to_owned(), String::from)
        })
        .into_owned()
}

/// `tagAttr`: an attribute of one HTML tag, entities decoded.
fn tag_attr(tag: &str, name: &str) -> String {
    let re = match name {
        "src" => js_re!(r#"\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#, i),
        "alt" => js_re!(r#"\salt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#, i),
        "width" => js_re!(r#"\swidth\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#, i),
        "title" => js_re!(r#"\stitle\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#, i),
        "href" => js_re!(r#"\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#, i),
        _ => unreachable!(),
    };
    let value = re.captures(tag).and_then(|caps| caps.get(1).or(caps.get(2)).or(caps.get(3)).map(|m| m.as_str().to_owned())).unwrap_or_default();
    decode_entities(&value)
}

/// `Number.parseInt(text, 10)` as a double (NaN when no digits).
fn parse_int(text: &str) -> f64 {
    let t = text.trim_start_matches(is_ws);
    let (sign, digits) = match t.as_bytes().first() {
        Some(b'-') => (-1.0, &t[1..]),
        Some(b'+') => (1.0, &t[1..]),
        _ => (1.0, t),
    };
    let run: String = digits.chars().take_while(|c| c.is_ascii_digit()).collect();
    if run.is_empty() {
        return f64::NAN;
    }
    sign * run.parse::<f64>().unwrap_or(f64::NAN)
}

/// `s.replace(/<(a|b)>([\s\S]*?)<\/\1>/gi, wrap)`: pairs of tags of one of `names`. Each closing tag
/// is found once, however many are left open.
fn replace_pairs(s: &str, names: &[&str], wrap: impl Fn(&str) -> String) -> String {
    let b = s.as_bytes();
    let is_tag = |at: usize, start: &str, name: &str| {
        let end = at + start.len() + name.len();
        end < b.len() && &b[at..at + start.len()] == start.as_bytes() && b[at + start.len()..end].eq_ignore_ascii_case(name.as_bytes()) && b[end] == b'>'
    };
    let tags: Vec<usize> = memchr::memchr_iter(b'<', b).collect();
    let mut closers: Vec<std::iter::Peekable<_>> = names.iter().map(|name| tags.iter().copied().filter(|&at| is_tag(at, "</", name)).peekable()).collect();
    let mut out = String::with_capacity(s.len());
    let mut from = 0;
    for &at in &tags {
        let Some(which) = names.iter().position(|name| at >= from && is_tag(at, "<", name)) else { continue };
        let inside = at + names[which].len() + 2;
        while closers[which].next_if(|&close| close < inside).is_some() {}
        let Some(&close) = closers[which].peek() else { continue };
        out.push_str(&s[from..at]);
        out.push_str(&wrap(&s[inside..close]));
        from = close + names[which].len() + 3;
    }
    out.push_str(&s[from..]);
    out
}

/// `htmlInline`: inline HTML as Markdown the inline reader takes.
fn html_inline(html: &str) -> String {
    let s = html.split('\n').map(trim).filter(|line| !line.is_empty()).collect::<Vec<_>>().join(" ");
    let s = js_re!(r"<a\b[^>]*>([\s\S]*?)<\/a>", i).replace_all(&s, |caps: &regex::Captures| {
        let tag = &caps[0][..caps[0].len() - caps[1].len() - "</a>".len()];
        let href = tag_attr(tag, "href");
        if href.is_empty() {
            caps[1].to_owned()
        } else {
            let label = js_re!(r"<[^>]+>").replace_all(&caps[1], "");
            format!("[{}]({href})", trim(&label))
        }
    });
    let s = replace_pairs(&s, &["b", "strong"], |inner| wrapped(inner, "**"));
    let s = replace_pairs(&s, &["i", "em"], |inner| wrapped(inner, "*"));
    let s = replace_pairs(&s, &["code"], |inner| format!("`{inner}`"));
    let s = js_re!(r"<br\s*\/?>", i).replace_all(&s, "\n");
    let s = js_re!(r"<\/?[a-z][^>]*>", i).replace_all(&s, "");
    let s = s.split('\n').map(trim).filter(|line| !line.is_empty()).collect::<Vec<_>>().join("\n");
    decode_entities(&s).trim_matches('\n').to_owned()
}

/// `htmlToBlocks`: a block of HTML in a Markdown file, as blocks.
pub fn html_to_blocks(html: &str, inline: &dyn Fn(&str) -> String) -> Vec<V> {
    let mut blocks = Vec::new();
    let source = js_re!(r"<!--[\s\S]*?-->").replace_all(html, "");
    let mut closers = js_re!(r"<\/h[1-6]>", i).find_iter(&source).peekable();
    let mut from = 0;
    for open in js_re!(r"<h[1-6][^>]*>", i).find_iter(&source) {
        if open.start() < from {
            continue;
        }
        while closers.next_if(|close| close.start() < open.end()).is_some() {}
        let Some(close) = closers.peek() else { break };
        add_plain(&source[from..open.start()], inline, &mut blocks);
        let level = open.as_str().as_bytes()[2];
        // A heading closed as another level is only text.
        if close.as_str().as_bytes()[3] == level {
            let words = inline(&html_inline(&source[open.end()..close.start()]));
            blocks.push(heading(words, i64::from(level - b'0').min(3)));
        } else {
            blocks.extend(text_block(&source[open.start()..close.end()], inline));
        }
        from = close.end();
    }
    add_plain(&source[from..], inline, &mut blocks);
    blocks
}

/// HTML without headings: text, parted by its rules.
fn add_plain(piece: &str, inline: &dyn Fn(&str) -> String, blocks: &mut Vec<V>) {
    for (index, part) in js_re!(r"<hr\s*\/?>", i).split(piece).enumerate() {
        if index > 0 {
            blocks.push(divider());
        }
        blocks.extend(text_block(part, inline));
    }
}

/// `textBlocks`: a picture on its own, a row of badges as their names, or text.
fn text_block(piece: &str, inline: &dyn Fn(&str) -> String) -> Option<V> {
    if trim(piece).is_empty() {
        return None;
    }
    let img = js_re!(r"<img\b[^>]*>", i);
    let images: Vec<&str> = img.find_iter(piece).map(|m| m.as_str()).collect();
    let without = img.replace_all(piece, "");
    let words = html_inline(&without);
    let words = js_re!(r"[·|•]").replace_all(&words, " ");
    let words = trim(&words);
    if images.len() == 1 && words.is_empty() {
        let tag = images[0];
        let url = tag_attr(tag, "src");
        let src = image_source(&url).to_owned();
        if !src.is_empty() {
            let mut picture = image(&src, &tag_attr(tag, "alt"));
            let width = parse_int(&tag_attr(tag, "width"));
            if width > 0.0 && width < 400.0 {
                set(&mut picture, "width", V::int(10f64.max((width / 900.0 * 100.0).round()) as i64));
            }
            if js_re!(r#"align\s*=\s*"?center"#, i).is_match(piece) {
                set(&mut picture, "align", V::s("center"));
            }
            return Some(picture);
        }
    }
    if images.len() > 1 && words.is_empty() {
        let mut names = Vec::new();
        for tag in &images {
            let alt = tag_attr(tag, "alt");
            let name = if alt.is_empty() { tag_attr(tag, "title") } else { alt };
            if !name.is_empty() {
                names.push(name);
            }
        }
        return (!names.is_empty()).then(|| paragraph(inline(&names.join(" · "))));
    }
    let alts = img.replace_all(piece, |caps: &regex::Captures| tag_attr(&caps[0], "alt"));
    let text = html_inline(&alts);
    let text = trim(&text);
    (!text.is_empty()).then(|| paragraph(inline(text)))
}
