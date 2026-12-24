//! `markdownToPages` (src/shared/markdown.ts): one Markdown file as the
//! page of a note, with the review exported in it.

use super::blocks;
use super::entry::Unit;
use super::frontmatter::{parse_front_matter, properties_of, Property};
use super::js::{js_re, trim};
use super::json::V;
use crate::render::plain::plain_text;

pub struct Page {
    pub title: String,
    pub properties: Vec<Property>,
    pub blocks: Vec<V>,
    /// What its reviewers said, in the order of the file.
    pub remarks: Vec<Remark>,
}

/// One comment of a review: `threadsMarkdown` (src/shared/comments.ts) writes them.
pub struct Remark {
    /// The words of the page it is about.
    pub quote: String,
    pub text: String,
}

pub fn read_page(source: &str, title: &str) -> Page {
    let (data, text) = parse_front_matter(source);
    let (text, remarks) = without_review(text);
    let lines: Vec<&str> = text.split('\n').collect();
    let mut blocks = blocks::parse_blocks(&lines);
    // A first heading that only repeats the title: the page prints its title.
    let repeats = blocks.first().is_some_and(|first| {
        first.get("kind").and_then(V::as_str) == Some("heading")
            && first.get("level") == Some(&V::int(1))
            && plain_text(first.get("html").and_then(V::as_str).unwrap_or("")).to_lowercase() == trim(title).to_lowercase()
    });
    if repeats {
        blocks.remove(0);
    }
    if blocks.is_empty() {
        blocks.push(blocks::paragraph(String::new()));
    }
    let title = if title.is_empty() { "Untitled page" } else { title };
    Page { title: title.to_owned(), properties: properties_of(data), blocks, remarks }
}

/// `THREADS_MARKDOWN`: the first `<!-- comments … -->` block taken off the text.
fn without_review(text: String) -> (String, Vec<Remark>) {
    if !text.contains("<!-- comments\n") {
        return (text, Vec::new());
    }
    let Some(found) = js_re!(r"(?:^|\n)<!-- comments\n([\s\S]*?)\n-->[ \t]*(?:\n|$)").captures(&text) else { return (text, Vec::new()) };
    let (whole, body) = (found.get(0).unwrap(), found.get(1).unwrap());
    // The line end after it is not the block's own.
    let end = whole.end() - usize::from(whole.as_str().ends_with('\n'));
    let remarks = remarks_of(body.as_str());
    (format!("{}{}", &text[..whole.start()], &text[end..]), remarks)
}

/// `parseThreadsMarkdown`, as far as its words go.
fn remarks_of(body: &str) -> Vec<Remark> {
    let mut out = Vec::new();
    let mut quote: Option<String> = None;
    for line in body.split('\n') {
        if let Some(head) = js_re!(r#"^\d+\. "(.*)"(?: \((?:resolved by (.*)|(resolved)|text removed)\))?\s*$"#).captures(line) {
            quote = Some(head[1].to_owned());
        } else if let Some(said) = js_re!(r"^\s+- (.+?), (\d{4}-\d\d-\d\d \d\d:\d\d): (.*)$").captures(line) {
            let text = trim(&said[3]);
            if let Some(quote) = quote.as_ref().filter(|_| !text.is_empty()) {
                out.push(Remark { quote: quote.clone(), text: text.to_owned() });
            }
        }
    }
    out
}

/// The remarks as units, each on the first block with the words it is about, or on the page when they are gone.
pub fn remark_units(remarks: &[Remark], units: &[Unit]) -> Vec<Unit> {
    let mut last: Option<(&str, Option<String>)> = None;
    remarks
        .iter()
        .map(|Remark { quote, text }| {
            // The remarks of one thread follow each other: its words are looked for once.
            if last.as_ref().map_or(true, |(before, _)| before != quote) {
                let holds = |unit: &&Unit| unit.block_id.is_some() && unit.text.contains(quote.as_str());
                last = Some((quote, units.iter().filter(|_| !trim(quote).is_empty()).find(holds).and_then(|unit| unit.block_id.clone())));
            }
            let block_id = last.as_ref().and_then(|(_, block)| block.clone());
            Unit { block_id, kind: "comment".into(), text: text.clone() }
        })
        .collect()
}
