//! `src/shared/mdinline.ts`: Markdown inline text as rich-text HTML,
//! before sanitising. One pass over the text gives its pieces, with the
//! emphasis marks set apart (emphasis.rs pairs them once all are known);
//! what is looked for ahead is looked for once (scan.rs, links.rs). So the
//! time follows the length of the text, whatever is in it.
//!
//! Both readers are held to the cases in native/tests/markdown/cases.json.

use super::emphasis::{pair_runs, run_at, Run, RunWriter};
use super::js::{char_before, encode_component, is_ascii_punct, is_ws, js_re, trim};
use super::links::{link_meaning, links_of, LinkMeaning, LinkSpan};
use crate::encode::escape_html;
use super::scan::{run_length, Ahead};
use rustc_hash::FxHashMap;

/// Every character that may be more than text.
fn is_special(b: u8) -> bool {
    matches!(b, b'\\' | b'\n' | b'`' | b'%' | b'[' | b'!' | b'<' | b'*' | b'_' | b'~' | b'=' | b'#' | b'&')
}

/// Links in the words of links deeper than this are left as they were typed.
const DEEPEST_LINK: usize = 100;

enum Piece {
    Html(String),
    /// An emphasis mark, by its place among the runs.
    Run(usize),
    /// A `#tag`, which underscores (`tail`) may end: they are its own unless they close emphasis.
    /// `after`: the emphasis mark just before it, which it needs to open there; None after a space.
    Tag { name: String, tail: Option<usize>, after: Option<usize> },
}

#[derive(Default)]
struct Found {
    pieces: Vec<Piece>,
    runs: Vec<Run>,
}

impl Found {
    fn html(&mut self, html: impl Into<String>) {
        self.pieces.push(Piece::Html(html.into()));
    }

    fn anchor(&mut self, href: &str, words: &str) {
        self.html(format!("<a href=\"{href}\">{words}</a>"));
    }

    /// Spaces before a line's end are dropped.
    fn trim_spaces(&mut self) {
        while let Some(Piece::Html(last)) = self.pieces.last_mut() {
            let kept = last.trim_end_matches(' ').len();
            last.truncate(kept);
            if kept > 0 {
                return;
            }
            self.pieces.pop();
        }
    }

    fn write(mut self) -> String {
        pair_runs(&mut self.runs);
        let mut writer = RunWriter::default();
        let mut out = String::new();
        for piece in &self.pieces {
            match piece {
                Piece::Html(html) => out.push_str(html),
                Piece::Run(run) => writer.write(&self.runs[*run], &mut out),
                Piece::Tag { name, tail, after } => {
                    let mut rest = String::new();
                    // Underscores that close nothing belong to the tag.
                    let own = tail.is_some_and(|tail| self.runs[tail].closes.is_empty() && self.runs[tail].opens.is_empty());
                    if let Some(tail) = tail {
                        writer.write(&self.runs[*tail], &mut rest);
                    }
                    let (own_rest, rest) = if own { (&rest[..], "") } else { ("", &rest[..]) };
                    let is_tag = name.chars().chain(own_rest.chars()).any(|c| !c.is_ascii_digit()) && after.map_or(true, |run| !self.runs[run].opens.is_empty());
                    let (start, end) = if is_tag { ("<span class=\"tag\">#", "</span>") } else { ("#", "") };
                    for part in [start, name, own_rest, end, rest] {
                        out.push_str(part);
                    }
                }
            }
        }
        out
    }
}

struct Reader<'a> {
    src: &'a str,
    ahead: Ahead<'a>,
    links: Option<FxHashMap<usize, LinkSpan>>,
}

pub fn parse_inline(src: &str) -> String {
    Reader { src, ahead: Ahead::new(src), links: None }.read(0, src.len(), 0)
}

impl Reader<'_> {
    /// The text from `from` to `to`, inside `depth` links.
    fn read(&mut self, from: usize, to: usize, depth: usize) -> String {
        let src = self.src;
        let mut found = Found::default();
        let mut at = from;
        while at < to {
            at = match self.piece(at, from, to, depth, &mut found) {
                Some(end) => end,
                None => {
                    // Text, up to the next character that may be more: escaped as one piece.
                    let end = (at + 1..to).find(|&end| is_special(src.as_bytes()[end])).unwrap_or(to);
                    found.html(escape_html(&src[at..end]));
                    end
                }
            };
        }
        found.write()
    }

    /// Reads what starts at `at` into the pieces, and says where it ends; None when it is text.
    fn piece(&mut self, at: usize, from: usize, to: usize, depth: usize, found: &mut Found) -> Option<usize> {
        let src = self.src;
        let b = src.as_bytes();
        match b[at] {
            b'\\' => {
                let next = *b[..to].get(at + 1)?;
                if next == b'\n' {
                    found.html("<br>");
                } else if is_ascii_punct(next) {
                    found.html(escape_html(&src[at + 1..at + 2]));
                } else {
                    return None;
                }
                Some(at + 2)
            }
            b'\n' => {
                found.trim_spaces();
                found.html("<br>");
                Some(at + 1)
            }
            b'`' => {
                let length = run_length(b, at);
                match self.ahead.closing_ticks(length, at + length).filter(|&close| close < to) {
                    Some(close) => {
                        found.html(code_span(&src[at + length..close]));
                        Some(close + length)
                    }
                    None => {
                        found.html(&src[at..at + length]);
                        Some(at + length)
                    }
                }
            }
            b'%' if b.get(at + 1) == Some(&b'%') => self.ahead.next("%%", at + 2).map(|close| close + 2).filter(|&end| end <= to),
            b'!' | b'[' => self.wiki_link(at, to, found).or_else(|| self.link(at, to, depth, found)),
            b'<' => {
                let rest = &src[at..to];
                if let Some(auto) = js_re!(r"^<((?:https?|mailto):[^\s<>]+)>", i).captures(rest) {
                    let url = escape_html(&auto[1]);
                    found.anchor(&url, &url);
                    return Some(at + auto[0].len());
                }
                if let Some(tag) = js_re!(r"^<(\/?)(b|i|u|s|em|strong|code|mark|sub|sup|br|kbd|del|ins|strike)\s*\/?>", i).find(rest) {
                    found.html(tag.as_str().chars().filter(|c| !is_ws(*c)).map(|c| c.to_ascii_lowercase()).collect::<String>());
                    return Some(at + tag.len());
                }
                let span = js_re!(r#"^<span class="([\w -]+)">|^<\/span>"#, i).find(rest)?;
                found.html(span.as_str());
                Some(at + span.len())
            }
            c @ (b'*' | b'_' | b'~' | b'=') => {
                let length = run_length(&b[..to], at);
                if length == 1 && matches!(c, b'~' | b'=') {
                    return None;
                }
                found.pieces.push(Piece::Run(found.runs.len()));
                found.runs.push(run_at(&src[from..to], at - from, length));
                Some(at + length)
            }
            b'#' => self.tag(at, from, to, found),
            b'&' => {
                let entity = js_re!(r"^&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,8});", i).find(&src[at..to])?;
                found.html(entity.as_str());
                Some(at + entity.len())
            }
            _ => None,
        }
    }

    /// `[[target]]`, `[[target|words]]` or `![[target]]`.
    fn wiki_link(&mut self, at: usize, to: usize, found: &mut Found) -> Option<usize> {
        let src = self.src;
        let start = at + if src.as_bytes()[at] == b'!' { 3 } else { 2 };
        if start > to || &src.as_bytes()[start - 2..start] != b"[[" {
            return None;
        }
        let close = self.ahead.next("]]", start).filter(|close| close + 2 <= to)?;
        if self.ahead.next("\n", start).is_some_and(|newline| newline < close) {
            return None;
        }
        let bar = self.ahead.next("|", start).filter(|&bar| bar < close);
        let named = &src[start..bar.unwrap_or(close)];
        // In a table the bar is written `\|`.
        let target = trim(if bar.is_some() { named.strip_suffix('\\').unwrap_or(named) } else { named });
        if target.is_empty() {
            return None;
        }
        let words = bar.map_or(String::new(), |bar| src[bar + 1..close].replace("\\|", "|"));
        let words = if trim(&words).is_empty() { target } else { trim(&words) };
        found.anchor(&format!("#wiki:{}", encode_component(target)), &escape_html(words));
        Some(close + 2)
    }

    /// `[words](url)`, or `![words](url)`, of which only the words are kept.
    fn link(&mut self, at: usize, to: usize, depth: usize, found: &mut Found) -> Option<usize> {
        let src = self.src;
        let picture = src.as_bytes()[at] == b'!';
        let open = if picture { at + 1 } else { at };
        let link = *self.links.get_or_insert_with(|| links_of(src)).get(&open).filter(|link| link.end <= to)?;
        let words = &src[open + 1..link.text_end];
        // A linked picture (`[![alt](x.png)](x.png)`): its alt text is the label.
        let pictured = if picture { None } else { js_re!(r"^\s*!\[([^\]]*)\]\([^)]*\)\s*$").captures(words) };
        let label = match pictured {
            _ if picture || depth >= DEEPEST_LINK => escape_html(words),
            Some(alt) => escape_html(&alt[1]),
            None => self.read(open + 1, link.text_end, depth + 1),
        };
        let or_label = |other: &str| if label.is_empty() { escape_html(other) } else { label.clone() };
        let url = trim(&src[link.url.0..link.url.1]);
        match link_meaning(url) {
            LinkMeaning::Web => found.anchor(&escape_html(url), &or_label(url)),
            LinkMeaning::Note(target) if !picture => found.anchor(&format!("#wiki:{}", encode_component(&target)), &or_label(&target)),
            _ => found.html(label),
        }
        Some(link.end)
    }

    fn tag(&mut self, at: usize, from: usize, to: usize, found: &mut Found) -> Option<usize> {
        let src = self.src;
        let after = match found.pieces.last() {
            _ if at == from || char_before(src, at).is_some_and(is_ws) => None,
            Some(&Piece::Run(run)) if found.runs[run].can_open => Some(run),
            _ => return None,
        };
        let whole = js_re!(r"^#([\p{L}\p{N}_/-]+)").find(&src[at..to])?.as_str();
        let end = at + whole.len();
        let name = whole[1..].trim_end_matches('_');
        let size = whole.len() - 1 - name.len();
        let tail = (size > 0).then(|| {
            found.runs.push(run_at(&src[from..to], end - size - from, size));
            found.runs.len() - 1
        });
        found.pieces.push(Piece::Tag { name: name.to_owned(), tail, after });
        Some(end)
    }
}

fn code_span(source: &str) -> String {
    let body = source.replace('\n', " ");
    let padded = body.starts_with(' ') && body.ends_with(' ') && !trim(&body).is_empty();
    format!("<code>{}</code>", escape_html(if padded { &body[1..body.len() - 1] } else { &body }))
}
