//! `src/shared/mdlinks.ts`: the `[text](url)` links of a Markdown text,
//! all found in two passes over it, and what an address in one means.

use super::js::{decode_uri, is_lt, js_re};
use rustc_hash::FxHashMap;

/// A link, by its places in the text. Its words start after the `[` it is listed under.
#[derive(Clone, Copy)]
pub struct LinkSpan {
    /// Where the words end (their `]`).
    pub text_end: usize,
    pub url: (usize, usize),
    /// Just past the link.
    pub end: usize,
}

/// Where an address is, and where its link ends.
type Target = ((usize, usize), usize);

/// Every link in the text, by the place of its `[`. Brackets in the words nest; `\[` and `\]` are text.
pub fn links_of(src: &str) -> FxHashMap<usize, LinkSpan> {
    let mut links = FxHashMap::default();
    if !src.contains("](") {
        return links;
    }
    let b = src.as_bytes();
    let targets = paren_targets(b);
    let angles = angle_targets(src);
    let mut open: Vec<usize> = Vec::new();
    let mut at = 0;
    while at < b.len() {
        match b[at] {
            b'\\' => at += 1,
            b'[' => open.push(at),
            b']' => {
                if let Some(start) = open.pop() {
                    let found = if b.get(at + 2) == Some(&b'<') { angles.get(&(at + 1)) } else { targets.get(&(at + 1)) };
                    if let Some(&(url, end)) = found {
                        links.insert(start, LinkSpan { text_end: at, url, end });
                    }
                }
            }
            _ => {}
        }
        at += 1;
    }
    links
}

/// `(url)` and `(url "title")` after a `]`, by the place of the `(`. Parentheses in the address nest.
fn paren_targets(b: &[u8]) -> FxHashMap<usize, Target> {
    let mut out = FxHashMap::default();
    // Each open parenthesis with the first space right inside it.
    let mut open: Vec<(usize, Option<usize>)> = Vec::new();
    // Addresses ended by a space: their link goes on to the next `)`.
    let mut titled: Vec<(usize, usize)> = Vec::new();
    let mut keep = |at: usize, url_end: usize, end: usize| {
        if at > 0 && b[at - 1] == b']' {
            out.insert(at, ((at + 1, url_end), end));
        }
    };
    for (at, c) in b.iter().enumerate() {
        match c {
            b'(' => open.push((at, None)),
            b' ' => {
                if let Some((paren, space @ None)) = open.last_mut() {
                    *space = Some(at);
                    titled.push((*paren, at));
                }
            }
            b')' => {
                for (paren, space) in titled.drain(..) {
                    keep(paren, space, at + 1);
                }
                if let Some((paren, None)) = open.pop() {
                    keep(paren, at, at + 1);
                }
            }
            _ => {}
        }
    }
    out
}

/// `(<url>)` after a `]`, by the place of the `(`.
fn angle_targets(src: &str) -> FxHashMap<usize, Target> {
    let mut out = FxHashMap::default();
    let next = |needle: &str, from: usize| src[from..].find(needle).map(|at| at + from);
    let (mut angle, mut paren) = (0, 0);
    let mut from = 0;
    while let Some(at) = next("](<", from) {
        from = at + 3;
        if angle < from {
            let Some(found) = next(">", from) else { break };
            angle = found;
        }
        if paren <= angle {
            let Some(found) = next(")", angle + 1) else { break };
            paren = found;
        }
        out.insert(at + 1, ((from, angle), paren + 1));
    }
    out
}

/// What a link's address is to a note.
pub enum LinkMeaning {
    Web,
    Note(String),
    Words,
}

/// `linkMeaning`: the web, another note of the vault, or neither: only its words.
pub fn link_meaning(url: &str) -> LinkMeaning {
    if starts_ci(url, &["data:"]) {
        return LinkMeaning::Words;
    }
    if starts_ci(url, &["http:", "https:", "mailto:"]) {
        return LinkMeaning::Web;
    }
    if url.is_empty() || url.starts_with('#') {
        return LinkMeaning::Words;
    }
    let is_note = js_re!(r"\.md(#|$)", i).is_match(last_line(cut_tail(url, &['?'])));
    let is_image = js_re!(r"\.(png|jpe?g|gif|webp|avif|bmp|svg)$", i).is_match(cut_tail(url, &['?', '#']));
    if is_image || (!is_note && js_re!(r"\.[a-z0-9]{1,5}$", i).is_match(url)) {
        return LinkMeaning::Words;
    }
    let decoded = decode_uri(url);
    let target = after_last_slash(cut_tail(&decoded, &['#']));
    let target = match target.len().checked_sub(3) {
        Some(at) if target.is_char_boundary(at) && target[at..].eq_ignore_ascii_case(".md") => &target[..at],
        _ => target,
    };
    if target.is_empty() {
        LinkMeaning::Words
    } else {
        LinkMeaning::Note(target.to_owned())
    }
}

/// `^…` strings of the `/^(a|b)/i` kind: ASCII case-insensitive prefixes.
fn starts_ci(s: &str, prefixes: &[&str]) -> bool {
    prefixes.iter().any(|p| s.len() >= p.len() && s.as_bytes()[..p.len()].eq_ignore_ascii_case(p.as_bytes()))
}

fn last_line(text: &str) -> &str {
    text.rsplit(is_lt).next().unwrap_or(text)
}

/// The text up to the first of `marks` in its last line.
fn cut_tail<'a>(text: &'a str, marks: &[char]) -> &'a str {
    let start = text.len() - last_line(text).len();
    text[start..].find(marks).map_or(text, |at| &text[..start + at])
}

/// `s.replace(/^.*\//, "")`: drops up to the last `/` before any line terminator.
pub fn after_last_slash(s: &str) -> &str {
    let line_end = s.find(is_lt).unwrap_or(s.len());
    match s[..line_end].rfind('/') {
        Some(at) => &s[at + 1..],
        None => s,
    }
}
