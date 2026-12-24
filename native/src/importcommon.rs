//! What the document readers share: inline formatting built into the editor's
//! rich text (`InlineBuilder`), pictures as data URIs, and the blocks a
//! reader hands back.
//!
//! A reader returns its blocks as JSON without ids ([`Out`]); the view
//! (shared/importbuild.ts) makes each one with the document's own
//! factories, so ids are made the same way. Pictures' data URIs are made
//! as the view makes them as the script does: a data URI taken out of a
//! JSON text with any non-Latin-1 letter in it is a two-byte string, which
//! every later look at the picture (the image factory's check among them)
//! reads several times slower.

use crate::js::{self, Fallible};
use serde::Serialize;

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(tag = "k")]
pub enum Block {
    #[serde(rename = "p")]
    Paragraph { html: String },
    #[serde(rename = "h")]
    Heading { html: String, level: u8 },
    #[serde(rename = "q")]
    Quote { html: String },
    #[serde(rename = "l")]
    List { style: &'static str, items: Vec<(String, f64)> },
    #[serde(rename = "t")]
    Table { rows: Vec<Vec<String>> },
    /// A picture: its bytes go beside the JSON (see [`NativeDoc`]), in the order of the blocks.
    #[serde(rename = "i")]
    Image {
        mime: &'static str,
        #[serde(skip)]
        data: Vec<u8>,
        alt: String,
    },
    #[serde(rename = "hr")]
    Divider,
}

/// A reader's answer: the blocks, and anything worth telling the reader.
#[derive(Serialize, Default, Debug)]
pub struct Out {
    pub blocks: Vec<Block>,
    pub notes: Vec<String>,
    /// Review threads: the n-th one's words are marked `<span class="cmt" data-c="w{n}">` in the blocks' text (none where it is about no text).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub threads: Vec<Thread>,
}

/// A review comment and its replies, oldest first.
#[derive(Serialize, Default, Debug, Clone, PartialEq)]
pub struct Thread {
    pub comments: Vec<Comment>,
    pub resolved: bool,
}

#[derive(Serialize, Default, Debug, Clone, PartialEq)]
pub struct Comment {
    pub author: String,
    /// As the file says it (ISO), or nothing.
    pub at: String,
    /// Plain text with **bold** and *italic*, as Noter keeps a comment.
    pub text: String,
}

impl Out {
    pub fn json(&self) -> String {
        serde_json::to_string(self).expect("blocks serialise")
    }
}

/// The look of a stretch of text.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct RunStyle {
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub underline: Option<bool>,
    pub strike: Option<bool>,
    pub href: Option<Vec<u16>>,
    /// The review threads about it, by number (`Out::threads`).
    pub threads: Vec<usize>,
}

impl RunStyle {
    fn same(&self, other: &RunStyle) -> bool {
        self.bold.unwrap_or(false) == other.bold.unwrap_or(false)
            && self.italic.unwrap_or(false) == other.italic.unwrap_or(false)
            && self.underline.unwrap_or(false) == other.underline.unwrap_or(false)
            && self.strike.unwrap_or(false) == other.strike.unwrap_or(false)
            && self.href.as_deref().unwrap_or(&[]) == other.href.as_deref().unwrap_or(&[])
            && self.threads == other.threads
    }

    /// `{ ...self, ...over }`: what `over` sets wins.
    pub fn merged(&self, over: &RunStyle) -> RunStyle {
        RunStyle {
            bold: over.bold.or(self.bold),
            italic: over.italic.or(self.italic),
            underline: over.underline.or(self.underline),
            strike: over.strike.or(self.strike),
            href: over.href.clone().or_else(|| self.href.clone()),
            threads: if over.threads.is_empty() { self.threads.clone() } else { over.threads.clone() },
        }
    }
}

/// A link the editor keeps: web, mail and in-document anchors only (`safeHref`).
pub fn safe_href(href: &[u16]) -> Option<&[u16]> {
    let value = js::trim_units(href);
    let lower: Vec<u16> = value.iter().take(7).map(|&c| if (b'A' as u16..=b'Z' as u16).contains(&c) { c + 32 } else { c }).collect();
    let starts = |p: &str| p.encode_utf16().enumerate().all(|(i, c)| lower.get(i) == Some(&c));
    if starts("http:") || starts("https:") || starts("mailto:") || starts("#") {
        Some(value)
    } else {
        None
    }
}

struct Part {
    text: Vec<u16>,
    style: RunStyle,
    br: bool,
}

/// Rich text from styled runs, in UTF-16 as the script builds it (so a
/// surrogate pair split across two runs comes back together the same way).
#[derive(Default)]
pub struct InlineBuilder {
    parts: Vec<Part>,
}

impl InlineBuilder {
    pub fn add(&mut self, text: &[u16], style: &RunStyle) {
        if text.is_empty() {
            return;
        }
        if let Some(last) = self.parts.last_mut() {
            if !last.br && last.style.same(style) {
                last.text.extend_from_slice(text);
                return;
            }
        }
        self.parts.push(Part { text: text.to_vec(), style: style.clone(), br: false });
    }

    pub fn add_str(&mut self, text: &str, style: &RunStyle) {
        if text.is_empty() {
            return;
        }
        let units: Vec<u16> = text.encode_utf16().collect();
        self.add(&units, style);
    }

    pub fn line_break(&mut self) {
        self.parts.push(Part { text: Vec::new(), style: RunStyle::default(), br: true });
    }

    /// Marks the last word written as what a thread is about. False when there is none.
    pub fn mark_last_word(&mut self, thread: usize) -> bool {
        let space = |unit: &u16| js::trim_units(std::slice::from_ref(unit)).is_empty();
        let Some(at) = self.parts.iter().rposition(|part| !part.br && !part.text.iter().all(space)) else { return false };
        let part = &mut self.parts[at];
        let end = part.text.iter().rposition(|unit| !space(unit)).map_or(0, |i| i + 1);
        let start = part.text[..end].iter().rposition(space).map_or(0, |i| i + 1);
        let after = Part { text: part.text.split_off(end), style: part.style.clone(), br: false };
        let mut word = Part { text: part.text.split_off(start), style: part.style.clone(), br: false };
        word.style.threads.push(thread);
        self.parts.splice(at + 1..at + 1, [word, after]);
        self.parts.retain(|part| part.br || !part.text.is_empty());
        true
    }

    /// Whether there is any visible text.
    pub fn empty(&self) -> bool {
        !self.parts.iter().any(|part| !js::trim_units(&part.text).is_empty())
    }

    pub fn html_units(&self) -> Vec<u16> {
        let mut end = self.parts.len();
        // Trailing line breaks would leave an empty line at the end of the block.
        while end > 0 && self.parts[end - 1].br {
            end -= 1;
        }
        let mut out: Vec<u16> = Vec::new();
        let push = |out: &mut Vec<u16>, s: &str| out.extend(s.encode_utf16());
        for part in &self.parts[..end] {
            if part.br {
                push(&mut out, "<br>");
                continue;
            }
            let style = &part.style;
            let href = style.href.as_deref().and_then(safe_href);
            if let Some(href) = href {
                push(&mut out, "<a href=\"");
                crate::encode::escape_html_units(href, &mut out);
                push(&mut out, "\">");
            }
            let tags: Vec<&str> = [(style.bold, "b"), (style.italic, "i"), (style.underline, "u"), (style.strike, "s")]
                .iter()
                .filter(|(on, _)| on.unwrap_or(false))
                .map(|(_, tag)| *tag)
                .collect();
            for tag in &tags {
                push(&mut out, &format!("<{tag}>"));
            }
            for thread in &style.threads {
                push(&mut out, &format!("<span class=\"cmt\" data-c=\"w{thread}\">"));
            }
            crate::encode::escape_html_units(&part.text, &mut out);
            for _ in &style.threads {
                push(&mut out, "</span>");
            }
            for tag in tags.iter().rev() {
                push(&mut out, &format!("</{tag}>"));
            }
            if href.is_some() {
                push(&mut out, "</a>");
            }
        }
        out
    }

    pub fn html(&self) -> Fallible<String> {
        js::from_units(&self.html_units())
    }
}

/// The MIME type of a picture the view can show, from its file name (`pictureType`).
pub fn picture_type(name: &str) -> Option<&'static str> {
    let dot = name.rfind('.')?;
    let ext = &name[dot + 1..];
    if ext.is_empty() || !ext.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return None;
    }
    match ext.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" | "jpe" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "bmp" => Some("image/bmp"),
        "webp" => Some("image/webp"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    }
}

/// An image block from a picture's bytes (`pictureBlock`), or None when the view cannot show its kind.
pub fn picture_block(bytes: &[u8], mime: Option<&'static str>, alt: &str) -> Option<Block> {
    let mime = mime?;
    if bytes.is_empty() {
        return None;
    }
    Some(Block::Image { mime, data: bytes.to_vec(), alt: alt.to_string() })
}

/// A heading's rich text without a bold that covers all of it (`headingHtml`).
pub fn heading_html(html: String) -> String {
    if let Some(inner) = html.strip_prefix("<b>").and_then(|rest| rest.strip_suffix("</b>")) {
        if !inner.contains("</b>") {
            return inner.to_string();
        }
    }
    html
}

/// "2 pictures" / "1 picture".
pub fn plural(count: usize, word: &str) -> String {
    format!("{count} {word}{}", if count == 1 { "" } else { "s" })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Vec<u16> {
        s.encode_utf16().collect()
    }

    #[test]
    fn neighbouring_runs_share_their_tags() {
        let mut b = InlineBuilder::default();
        let bold = RunStyle { bold: Some(true), ..Default::default() };
        b.add(&u("a"), &bold);
        b.add(&u("b"), &bold);
        b.add(&u(" & c"), &RunStyle::default());
        b.line_break();
        b.line_break();
        assert_eq!(b.html().unwrap(), "<b>ab</b> &amp; c");
    }

    #[test]
    fn every_look_nests_as_the_script_nests_it() {
        let mut b = InlineBuilder::default();
        let all = RunStyle { bold: Some(true), italic: Some(true), underline: Some(true), strike: Some(true), threads: vec![], href: Some(u(" https://x.y/?a=\"1\" ")) };
        b.add(&u("t"), &all);
        assert_eq!(b.html().unwrap(), "<a href=\"https://x.y/?a=&quot;1&quot;\"><b><i><u><s>t</s></u></i></b></a>");
        let mut unsafe_link = InlineBuilder::default();
        unsafe_link.add(&u("x"), &RunStyle { href: Some(u("javascript:alert(1)")), ..Default::default() });
        assert_eq!(unsafe_link.html().unwrap(), "x");
    }

    #[test]
    fn a_split_surrogate_pair_comes_back_together_and_a_lone_one_falls_back() {
        let mut b = InlineBuilder::default();
        b.add(&[0xD83D], &RunStyle::default());
        b.add(&[0xDE00], &RunStyle::default());
        assert_eq!(b.html().unwrap(), "😀");
        let mut lone = InlineBuilder::default();
        lone.add(&[0xD83D, 0x41], &RunStyle::default());
        assert_eq!(lone.html().unwrap_err(), js::FALLBACK);
    }

    #[test]
    fn empty_means_no_visible_text() {
        let mut b = InlineBuilder::default();
        b.add(&u(" \u{a0}"), &RunStyle::default());
        b.line_break();
        assert!(b.empty());
        b.add(&u("x"), &RunStyle::default());
        assert!(!b.empty());
    }

    #[test]
    fn pictures_and_headings() {
        assert_eq!(picture_type("word/media/a.JPEG"), Some("image/jpeg"));
        assert_eq!(picture_type("a.emf"), None);
        assert_eq!(picture_type("noext"), None);
        assert_eq!(picture_block(b"abc", Some("image/png"), "alt"), Some(Block::Image { mime: "image/png", data: b"abc".to_vec(), alt: "alt".into() }));
        assert_eq!(picture_block(b"", Some("image/png"), ""), None);
        assert_eq!(heading_html("<b>Title</b>".into()), "Title");
        assert_eq!(heading_html("<b>a</b> <b>b</b>".into()), "<b>a</b> <b>b</b>");
        assert_eq!(plural(1, "picture"), "1 picture");
        assert_eq!(plural(3, "picture"), "3 pictures");
    }
}
