//! `src/shared/xml.ts` in Rust: the same small, forgiving XML reader the
//! .docx and .xlsx readers use, so they see the very same tree. Elements,
//! attributes, text, CDATA; comments, processing instructions and
//! declarations skipped; namespace prefixes dropped from names; a stray
//! end tag ignored, an end tag closing back to its element.
//!
//! Names, attribute values and text borrow from the source wherever no
//! entity had to be decoded, so a 30 MB sheet is not copied piece by piece.

use crate::budget::too_big;
use crate::js::{self, Fallible};
use crate::limits::{XML_DEPTH, XML_PARTS};
use std::borrow::Cow;

const NONE: u32 = u32::MAX;

/// The error of a document nested past `XML_DEPTH`: its readers go down it by calling themselves.
pub const TOO_DEEP: &str = "Its parts are too deeply nested.";

/// One element, in the document's flat list (children by index, no allocation per element).
#[derive(Debug)]
struct Node<'a> {
    name: &'a str,
    /// Its attributes: `attrs[from..to]` of the document.
    attrs: (u32, u32),
    first_child: u32,
    last_child: u32,
    next: u32,
    text: Cow<'a, str>,
}

/// A parsed document: every element in one list, the root first.
#[derive(Debug)]
pub struct Doc<'a> {
    nodes: Vec<Node<'a>>,
    attrs: Vec<(&'a str, Cow<'a, str>)>,
}

/// An element of a document (`XmlElement`).
#[derive(Clone, Copy)]
pub struct Element<'d, 'a> {
    doc: &'d Doc<'a>,
    id: u32,
}

impl std::fmt::Debug for Element<'_, '_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "<{}>", self.name())
    }
}

impl<'a> Doc<'a> {
    /// The root element (the first element of the document).
    pub fn root(&self) -> Element<'_, 'a> {
        Element { doc: self, id: 1 }
    }
}

fn append<'a>(text: &mut Cow<'a, str>, piece: Cow<'a, str>) {
    if piece.is_empty() {
        return;
    }
    if text.is_empty() {
        *text = piece;
    } else {
        text.to_mut().push_str(&piece);
    }
}

impl<'d, 'a> Element<'d, 'a> {
    fn node(&self) -> &'d Node<'a> {
        &self.doc.nodes[self.id as usize]
    }

    pub fn name(&self) -> &'d str {
        self.node().name
    }

    /// The element's own text (`element.text`): every piece of text directly inside it, entities decoded.
    pub fn text(&self) -> &'d str {
        &self.node().text
    }

    /// `element.attrs[name]`.
    pub fn attr(&self, name: &str) -> Option<&'d str> {
        let (from, to) = self.node().attrs;
        self.doc.attrs[from as usize..to as usize].iter().find(|(key, _)| *key == name).map(|(_, value)| value.as_ref())
    }

    /// `element.children`, in order.
    pub fn children(&self) -> impl Iterator<Item = Element<'d, 'a>> + 'd {
        let doc = self.doc;
        let mut at = self.node().first_child;
        std::iter::from_fn(move || {
            if at == NONE {
                return None;
            }
            let here = Element { doc, id: at };
            at = doc.nodes[at as usize].next;
            Some(here)
        })
    }

    pub fn has_children(&self) -> bool {
        self.node().first_child != NONE
    }

    /// `child(element, name)`.
    pub fn child(&self, name: &str) -> Option<Element<'d, 'a>> {
        self.children().find(|entry| entry.name() == name)
    }

    /// `children(element, name)`.
    pub fn children_named<'n>(&self, name: &'n str) -> impl Iterator<Item = Element<'d, 'a>> + 'n
    where
        'd: 'n,
    {
        self.children().filter(move |entry| entry.name() == name)
    }
}

/// `child(element, name)` on an element that may be missing.
pub fn child<'d, 'a>(element: Option<Element<'d, 'a>>, name: &str) -> Option<Element<'d, 'a>> {
    element.and_then(|e| e.child(name))
}

/// `children(element, name)` on an element that may be missing.
pub fn children<'d, 'a, 'n>(element: Option<Element<'d, 'a>>, name: &'n str) -> impl Iterator<Item = Element<'d, 'a>> + 'n
where
    'd: 'n,
{
    element.into_iter().flat_map(move |e| e.children_named(name))
}

fn local_name(name: &str) -> &str {
    match name.find(':') {
        Some(colon) => &name[colon + 1..],
        None => name,
    }
}

fn named(body: &str) -> Option<&'static str> {
    match body.to_ascii_lowercase().as_str() {
        "amp" => Some("&"),
        "lt" => Some("<"),
        "gt" => Some(">"),
        "quot" => Some("\""),
        "apos" => Some("'"),
        _ => None,
    }
}

/// `decodeEntities`: the five named entities (any case) and numeric ones.
/// A code point JavaScript's `String.fromCodePoint` would throw on, or a
/// surrogate it would keep alone, sends the caller to the script reader.
pub fn decode_entities(value: &str) -> Fallible<Cow<'_, str>> {
    let bytes = value.as_bytes();
    if memchr::memchr(b'&', bytes).is_none() {
        return Ok(Cow::Borrowed(value));
    }
    let mut out = String::with_capacity(value.len());
    let mut last = 0;
    let mut i = 0;
    while let Some(found) = memchr::memchr(b'&', &bytes[i..]) {
        let amp = i + found;
        i = amp + 1;
        // `&(#x[0-9a-f]+|#\d+|[a-z]+);` with the i flag.
        let mut j = amp + 1;
        let mut replaced: Option<String> = None;
        if j < bytes.len() && bytes[j] == b'#' {
            j += 1;
            if j < bytes.len() && (bytes[j] == b'x' || bytes[j] == b'X') {
                let start = j + 1;
                let mut k = start;
                while k < bytes.len() && bytes[k].is_ascii_hexdigit() {
                    k += 1;
                }
                if k > start && k < bytes.len() && bytes[k] == b';' {
                    let mut code = 0f64;
                    for &b in &bytes[start..k] {
                        code = code * 16.0 + (b as char).to_digit(16).unwrap() as f64;
                    }
                    replaced = Some(code_point(code, &value[amp..=k])?);
                    j = k + 1;
                }
            } else {
                let start = j;
                let mut k = start;
                while k < bytes.len() && bytes[k].is_ascii_digit() {
                    k += 1;
                }
                if k > start && k < bytes.len() && bytes[k] == b';' {
                    let code: f64 = value[start..k].parse().unwrap_or(f64::INFINITY);
                    replaced = Some(code_point(code, &value[amp..=k])?);
                    j = k + 1;
                }
            }
        } else {
            let start = j;
            let mut k = start;
            while k < bytes.len() && bytes[k].is_ascii_alphabetic() {
                k += 1;
            }
            if k > start && k < bytes.len() && bytes[k] == b';' {
                replaced = Some(named(&value[start..k]).map_or_else(|| value[amp..=k].to_string(), str::to_string));
                j = k + 1;
            }
        }
        if let Some(text) = replaced {
            out.push_str(&value[last..amp]);
            out.push_str(&text);
            last = j;
            i = j;
        }
    }
    out.push_str(&value[last..]);
    Ok(Cow::Owned(out))
}

fn code_point(code: f64, whole: &str) -> Fallible<String> {
    if !code.is_finite() {
        return Ok(whole.to_string());
    }
    if code > 0x10FFFF as f64 {
        return js::fallback(); // fromCodePoint throws
    }
    match char::from_u32(code as u32) {
        Some(c) => Ok(c.to_string()),
        None => js::fallback(), // a surrogate, kept alone by JavaScript
    }
}

fn error(source: &str, message: &str, at: usize) -> String {
    format!("{message} at {}.", js::utf16_index(source, at))
}

/// The character at byte `i` and its length, ASCII without decoding.
#[inline]
fn char_at(text: &str, i: usize) -> Option<(char, usize)> {
    let b = *text.as_bytes().get(i)?;
    if b < 0x80 {
        return Some((b as char, 1));
    }
    text[i..].chars().next().map(|c| (c, c.len_utf8()))
}

/// The end of the run from byte `i` of characters that `stop` does not stop at.
#[inline]
fn run_until(text: &str, mut i: usize, stop: impl Fn(char) -> bool) -> usize {
    while let Some((c, len)) = char_at(text, i) {
        if stop(c) {
            break;
        }
        i += len;
    }
    i
}

fn skip_space(text: &str, i: usize) -> usize {
    run_until(text, i, |c| !js::is_js_space(c))
}

/// The attributes after a tag's name, as `/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g` finds them.
fn read_attrs<'a>(rest: &'a str, attrs: &mut Vec<(&'a str, Cow<'a, str>)>, from: usize) -> Fallible<()> {
    let mut p = 0;
    while p < rest.len() {
        // The longest run of characters that are neither space nor '='.
        let end = run_until(rest, p, |c| c == '=' || js::is_js_space(c));
        if end == p {
            p += rest[p..].chars().next().map_or(1, char::len_utf8);
            continue;
        }
        let mut k = skip_space(rest, end);
        let ok = (|| {
            if rest.as_bytes().get(k) != Some(&b'=') {
                return None;
            }
            k = skip_space(rest, k + 1);
            let quote = *rest.as_bytes().get(k)?;
            if quote != b'"' && quote != b'\'' {
                return None;
            }
            let close = memchr::memchr(quote, &rest.as_bytes()[k + 1..])? + k + 1;
            Some((k + 1, close))
        })();
        match ok {
            Some((start, close)) => {
                let value = decode_entities(&rest[start..close])?;
                let name = local_name(&rest[p..end]);
                // A later attribute of the same name wins, in the first one's place.
                match attrs[from..].iter_mut().find(|(key, _)| *key == name) {
                    Some(entry) => entry.1 = value,
                    None => attrs.push((name, value)),
                }
                p = close + 1;
            }
            // Every later start inside the same run fails the same way.
            None => p = end,
        }
    }
    Ok(())
}

/// `parseXml`: the document's root element, or an error saying where it went wrong.
pub fn parse(source: &str) -> Fallible<Doc<'_>> {
    let bytes = source.as_bytes();
    let n = bytes.len();
    let mut doc = Doc { nodes: Vec::with_capacity(n / 32 + 2), attrs: Vec::with_capacity(n / 32) };
    doc.nodes.push(Node { name: "#document", attrs: (0, 0), first_child: NONE, last_child: NONE, next: NONE, text: Cow::Borrowed("") });
    // The open elements, by index; the document is the first.
    let mut stack: Vec<u32> = vec![0];
    let mut i = 0;
    while i < n {
        let lt = match memchr::memchr(b'<', &bytes[i..]) {
            Some(found) => i + found,
            None => {
                append(&mut doc.nodes[*stack.last().unwrap() as usize].text, decode_entities(&source[i..])?);
                break;
            }
        };
        if lt > i {
            append(&mut doc.nodes[*stack.last().unwrap() as usize].text, decode_entities(&source[i..lt])?);
        }
        let rest = &source[lt..];
        if rest.starts_with("<!--") {
            i = find(source, "-->", lt + 4).map_or(n, |end| end + 3);
        } else if rest.starts_with("<![CDATA[") {
            let end = find(source, "]]>", lt + 9);
            append(&mut doc.nodes[*stack.last().unwrap() as usize].text, Cow::Borrowed(&source[lt + 9..end.unwrap_or(n)]));
            i = end.map_or(n, |end| end + 3);
        } else if rest.starts_with("<?") {
            i = find(source, "?>", lt + 2).map_or(n, |end| end + 2);
        } else if rest.starts_with("<!") {
            i = memchr::memchr(b'>', bytes.get(lt + 2..).unwrap_or(&[])).map_or(n, |end| lt + 2 + end + 1);
        } else if bytes.get(lt + 1) == Some(&b'/') {
            let end = match memchr::memchr(b'>', bytes.get(lt + 2..).unwrap_or(&[])) {
                Some(end) => lt + 2 + end,
                None => return Err(error(source, "Unclosed end tag", lt)),
            };
            let name = local_name(js::trim(&source[lt + 2..end]));
            // Close back to the matching element; a stray end tag is ignored.
            if let Some(k) = (1..stack.len()).rev().find(|&k| doc.nodes[stack[k] as usize].name == name) {
                stack.truncate(k);
            }
            i = end + 1;
        } else {
            // A start tag. Quoted attribute values may hold '>'.
            let mut j = lt + 1;
            let mut quote = 0u8;
            while j < n {
                let ch = bytes[j];
                if quote != 0 {
                    if ch == quote {
                        quote = 0;
                    }
                } else if ch == b'"' || ch == b'\'' {
                    quote = ch;
                } else if ch == b'>' {
                    break;
                }
                j += 1;
            }
            if j >= n {
                return Err(error(source, "Unclosed tag", lt));
            }
            let mut body = &source[lt + 1..j];
            let self_closing = body.ends_with('/');
            if self_closing {
                body = &body[..body.len() - 1];
            }
            // /^\s*([^\s/>]+)/
            let name_start = skip_space(body, 0);
            let name_end = run_until(body, name_start, |c| c == '/' || c == '>' || js::is_js_space(c));
            if name_end == name_start {
                return Err(error(source, "A tag with no name", lt));
            }
            let from = doc.attrs.len();
            read_attrs(&body[name_end..], &mut doc.attrs, from)?;
            let id = doc.nodes.len() as u32;
            doc.nodes.push(Node { name: local_name(&body[name_start..name_end]), attrs: (from as u32, doc.attrs.len() as u32), first_child: NONE, last_child: NONE, next: NONE, text: Cow::Borrowed("") });
            let parent = *stack.last().unwrap() as usize;
            match doc.nodes[parent].last_child {
                NONE => doc.nodes[parent].first_child = id,
                last => doc.nodes[last as usize].next = id,
            }
            doc.nodes[parent].last_child = id;
            if doc.nodes.len() + doc.attrs.len() > XML_PARTS {
                return Err(too_big());
            }
            if !self_closing {
                if stack.len() > XML_DEPTH {
                    return Err(TOO_DEEP.into());
                }
                stack.push(id);
            }
            i = j + 1;
        }
    }
    // The root is the document's first element, node 1.
    if doc.nodes[0].first_child == NONE {
        return Err("There is no XML in this file.".into());
    }
    Ok(doc)
}

fn find(source: &str, needle: &str, from: usize) -> Option<usize> {
    if from > source.len() {
        return None;
    }
    memchr::memmem::find(&source.as_bytes()[from..], needle.as_bytes()).map(|at| at + from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_elements_attributes_and_text() {
        let doc = parse(r#"<?xml version="1.0"?><w:doc a="1" b='x>y'><w:p>Hi &amp; &#x41;&#66;&bogus;</w:p><br/><!-- c --><![CDATA[<raw>]]></w:doc>"#).unwrap();
        let root = doc.root();
        assert_eq!(root.name(), "doc");
        assert_eq!(root.attr("a"), Some("1"));
        assert_eq!(root.attr("b"), Some("x>y"));
        assert_eq!(root.children().count(), 2);
        assert_eq!(root.child("p").unwrap().text(), "Hi & AB&bogus;");
        assert_eq!(root.text(), "<raw>");
    }

    #[test]
    fn nesting_ends_at_its_limit() {
        let nested = |depth: usize| format!("{}x{}", "<a>".repeat(depth), "</a>".repeat(depth));
        assert!(parse(&nested(XML_DEPTH)).is_ok());
        assert_eq!(parse(&nested(XML_DEPTH + 1)).unwrap_err(), TOO_DEEP);
        assert_eq!(parse(&"<a>".repeat(1_000_000)).unwrap_err(), TOO_DEEP);
    }

    #[test]
    fn stray_and_unclosed_tags_are_forgiven() {
        let doc = parse("<a><b>x</c></a><d/>").unwrap();
        assert_eq!(doc.root().name(), "a");
        assert_eq!(doc.root().child("b").unwrap().text(), "x");
        let open = parse("<a><b>text").unwrap();
        assert_eq!(open.root().child("b").unwrap().text(), "text");
        let mixed = parse("<a>1<b>2</b>3<c/>4</a>").unwrap();
        assert_eq!(mixed.root().text(), "134");
        assert_eq!(mixed.root().children().map(|e| e.name()).collect::<Vec<_>>(), vec!["b", "c"]);
    }

    #[test]
    fn errors_name_the_utf16_position() {
        assert_eq!(parse("é<a").unwrap_err(), "Unclosed tag at 1.");
        assert_eq!(parse("<a></a").unwrap_err(), "Unclosed end tag at 3.");
        assert_eq!(parse("< >").unwrap_err(), "A tag with no name at 0.");
        assert_eq!(parse("just text").unwrap_err(), "There is no XML in this file.");
    }

    #[test]
    fn entities_javascript_would_throw_on_fall_back() {
        assert_eq!(parse("<a>&#x110000;</a>").unwrap_err(), js::FALLBACK);
        assert_eq!(parse("<a>&#xD800;</a>").unwrap_err(), js::FALLBACK);
        let big = format!("<a>&#{};</a>", "9".repeat(400));
        assert!(parse(&big).unwrap().root().text().starts_with("&#9"));
    }

    #[test]
    fn attributes_skip_junk_and_later_ones_win() {
        let doc = parse(r#"<a junk x = "1" x="2" y=z k='v'/>"#).unwrap();
        let root = doc.root();
        assert_eq!(root.attr("x"), Some("2"));
        assert_eq!(root.attr("y"), None);
        assert_eq!(root.attr("k"), Some("v"));
    }
}
