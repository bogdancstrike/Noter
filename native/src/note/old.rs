//! What a note's file is put right in before it is read: a port of
//! `src/shared/oldnotes.ts`, which says what and why.

use super::js::{field, list, num};
use super::json::J;
use crate::encode::{decode_entities, escape_html, safe_id};
use crate::markdown::js::{decode_component, js_re};
use rustc_hash::FxHashSet as HashSet;
use std::borrow::Cow;

/// The first version whose links are escaped once.
const LINKS_ESCAPED_ONCE: f64 = 4.0;
/// The fields that hold rich text (a cover's title, a card's description).
const RICH: &[&str] = &["html", "title", "description"];
const LINK: &str = "<a href=\"";

fn escaped_once(href: &str) -> Cow<'_, str> {
    if !href.contains("&amp;") {
        return Cow::Borrowed(href);
    }
    let named = js_re!(r"&amp;(?:amp;)*(quot|lt|gt|#39);").replace_all(href, "&$1;");
    Cow::Owned(js_re!(r"&amp;(?:amp;)+").replace_all(&named, "&amp;").into_owned())
}

struct Fix<'b> {
    old: bool,
    /// The ids of pages and blocks that reading changes.
    changed: HashSet<&'b str>,
}

impl Fix<'_> {
    fn href(&self, stored: &str) -> String {
        let href = if self.old { escaped_once(stored) } else { Cow::Borrowed(stored) };
        if let Some(id) = href.strip_prefix('#').filter(|_| !self.changed.is_empty()).map(decode_entities) {
            // As it stands, or as an address writes it (`#page%20one`).
            if self.changed.contains(&*id) {
                return format!("#{}", escape_html(&safe_id(id)));
            }
            let read = decode_component(&id);
            if self.changed.contains(read.as_str()) {
                return format!("#{}", escape_html(&safe_id(Cow::Owned(read))));
            }
        }
        href.into_owned()
    }

    /// The text with its links fixed; None where there is nothing to fix.
    fn text(&self, text: &str) -> Option<String> {
        let mut out = String::new();
        let mut done = 0;
        for (at, _) in text.match_indices(LINK) {
            let start = at + LINK.len();
            if start < done {
                continue;
            }
            let Some(length) = memchr::memchr(b'"', &text.as_bytes()[start..]) else { break };
            out.push_str(&text[done..start]);
            out.push_str(&self.href(&text[start..start + length]));
            done = start + length;
        }
        out.push_str(&text[done..]);
        (out != text).then_some(out)
    }

    fn value<'a>(&self, value: &J<'a>, key: &str) -> Option<J<'a>> {
        match value {
            J::Str(text) if RICH.contains(&key) => self.text(text).map(|fixed| J::Str(Cow::Owned(fixed))),
            J::Arr(items) => {
                let mut copy: Option<Vec<J<'a>>> = None;
                for (at, item) in items.iter().enumerate() {
                    if let Some(fixed) = self.value(item, "") {
                        copy.get_or_insert_with(|| items.clone())[at] = fixed;
                    }
                }
                copy.map(J::Arr)
            }
            J::Obj(fields) => {
                let mut copy = None;
                for (at, (name, inner)) in fields.iter().enumerate() {
                    if let Some(fixed) = self.value(inner, name) {
                        copy.get_or_insert_with(|| fields.clone())[at].1 = fixed;
                    }
                }
                copy.map(J::Obj)
            }
            _ => None,
        }
    }
}

/// The document as read from its file, put right; None where it is right as it is.
pub fn repaired<'a>(input: &J<'a>) -> Option<J<'a>> {
    let Some(J::Arr(pages)) = input.get("pages") else { return None };
    let ids = pages.iter().flat_map(|page| {
        let blocks = list(field(Some(page), "blocks")).iter().map(|block| block.get("id"));
        std::iter::once(page.get("id")).chain(blocks)
    });
    let changed = ids.filter_map(|id| id.and_then(J::as_str)).filter(|id| safe_id(Cow::Borrowed(id)) != **id).collect::<HashSet<_>>();
    let fix = Fix { old: num(input.get("version"), 0.0) < LINKS_ESCAPED_ONCE, changed };
    if !fix.old && fix.changed.is_empty() {
        return None;
    }
    fix.value(input, "")
}
